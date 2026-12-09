import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, type E2eEnv } from './server';

// The whole app once, start to finish, as a person uses it (spec 0.9.0, 3.5). The steps build on each other,
// so they share one browser tab and run in order. AI answers are scripted (--fake-llm), mail goes to files
// (--fake-mail) and the update check reads a local version.json that announces 99.0.0.

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const env = JSON.parse(process.env.BP_E2E ?? '{}') as E2eEnv;
const mailDir = () => path.join(env.dataDir, 'tmp', 'fake-mail');

interface CloudRequest { method: string; url: string; body: string }

/** What the fake cloud service received, oldest first. */
function cloudRequests(): CloudRequest[] {
  if (!fs.existsSync(env.cloudLog)) return [];
  return fs.readFileSync(env.cloudLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as CloudRequest);
}

interface FakeMail { to: string; subject: string; attachments: { filename: string; size: number }[] }

/** Mails written by the fake mailer, oldest first (file names start with the time). */
function sentMails(): FakeMail[] {
  if (!fs.existsSync(mailDir())) return [];
  return fs.readdirSync(mailDir()).sort().map((f) => JSON.parse(fs.readFileSync(path.join(mailDir(), f), 'utf8')) as FakeMail);
}

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
/** Text of every answer the app gave the page: none may contain the install number. */
const seenResponses: string[] = [];

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: 'en-US' });
  // No native "Save as" window in the tests (it would wait for a person): files go to the downloads, as in Firefox.
  // One test below puts a fake window in its place to check the "Save as" way (0.13.1).
  await context.addInitScript(() => { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true }); });
  page = await context.newPage();
  page.on('response', (res) => {
    if (!res.url().startsWith(`${env.url}/api/`)) return;
    void res.text().then((t) => { seenResponses.push(t); }, () => undefined);
  });
});

test.afterAll(async () => {
  await context.close();
});

const next = () => page.getByRole('button', { name: 'Next', exact: true }).first();

async function openPersonalDetails(): Promise<void> {
  await page.getByRole('link', { name: 'Profile' }).first().click();
  const section = page.getByRole('heading', { name: 'Personal details' });
  await expect(section).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Full name' })).toBeVisible();
}

test('welcome steps: AI helper, profile from a CV, stories, a document and the mailbox', async () => {
  await page.goto(`${env.url}/open?key=${encodeURIComponent(env.key)}`);
  await page.getByRole('button', { name: 'Next' }).click();

  // AI helper: the scripted Claude is ready at once.
  await page.getByRole('button', { name: 'Choose' }).first().click();
  await next().click();

  // The full profile steps (0.16.0: the short ones are the default; this person takes the long way).
  await page.getByRole('button', { name: 'I have no CV' }).click();
  // Wait for the long steps' first screen: right after the click the short screen and its file field are still there,
  // and a file put into that field is lost when it goes. That, not a slow first read, made CI #132–#155 fail here
  // (the trace of #155 showed the old field `_r_2_` taking the file 3 ms after the click).
  await expect(page.getByRole('button', { name: 'Fill in without a CV' })).toBeVisible();

  // Profile from the CV, every section confirmed.
  await page.locator('input[type=file]').first().setInputFiles(fixture('cv.pdf'));
  // The first CV read is the cold start of the whole run (PDF text, first AI call), so this one step gets more time.
  await expect(page.getByRole('heading', { name: 'Check your details' })).toBeVisible({ timeout: 60_000 });
  const confirm = page.getByRole('button', { name: 'All correct' });
  await expect(confirm.first()).toBeVisible();
  const sections = await confirm.count();
  const checked = page.getByText('✓ Checked', { exact: true });
  for (let i = 0; i < sections; i++) {
    await confirm.nth(i).click();
    await expect(checked).toHaveCount(i + 1);
  }
  await next().click();

  // Stories for the cover letter.
  await page.getByRole('button', { name: 'Ask me questions' }).click();
  await page.getByRole('textbox', { name: 'Which project are you most proud of' })
    .fill('A website for a dental practice, built from a professional design template.');
  await page.getByRole('textbox', { name: 'How did you come to this profession?' })
    .fill('I taught myself with video courses and a lot of practice.');
  await page.getByRole('button', { name: 'Turn my answers into stories' }).click();
  const right = page.getByRole('button', { name: 'This is right' });
  await expect(right).toHaveCount(2);
  await right.first().click();
  await expect(right).toHaveCount(1);
  await right.first().click();
  await expect(right).toHaveCount(0);
  await next().click();

  // A document attached to every application: with the letter and the CV that makes three attachments.
  await page.getByRole('textbox', { name: 'Name of the new document' }).fill('Zeugnis Ausbildung');
  await page.getByRole('checkbox', { name: 'Attach to every application' }).check();
  await page.locator('input[type=file][accept=".pdf,application/pdf"]').setInputFiles(fixture('cv.pdf'));
  await expect(page.getByText('1 of 20 documents')).toBeVisible();
  await page.getByRole('button', { name: 'Finish' }).click();

  // Mailbox over SMTP; the test mail goes to a file.
  await page.getByRole('textbox', { name: 'Your email address' }).fill('max.mustermann@example.com');
  await page.getByRole('textbox', { name: 'Outgoing mail server (SMTP)' }).fill('smtp.example.com');
  await next().click();
  await page.getByRole('textbox', { name: /^Password/ }).fill('fake-app-password');
  await next().click();
  await page.getByRole('button', { name: 'Send a test email and save' }).click();
  await expect(page.getByText('Done! Check your inbox for the test email.')).toBeVisible();
  await expect.poll(() => sentMails().length).toBe(1);
  await next().click();
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('link', { name: 'Job offers' }).first()).toBeVisible();
});

test('a pasted job offer becomes an approved application package', async () => {
  await page.getByRole('link', { name: 'Job offers' }).first().click();
  await page.getByRole('button', { name: '+ Add' }).click();
  await page.getByRole('textbox', { name: 'Text of the offer' }).fill(fs.readFileSync(fixture('vacancy.txt'), 'utf8'));
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  const card = page.getByRole('article').filter({ hasText: 'Frontend-Entwickler' });
  await card.getByRole('button', { name: 'Save' }).click();
  await card.getByRole('button', { name: '★ Interesting' }).click();
  await page.getByRole('tab', { name: /Favourites/ }).click();
  await card.getByRole('button', { name: 'Create package' }).click();
  await card.getByRole('radio', { name: 'English' }).check();
  await card.getByRole('button', { name: 'Create' }).click();

  const approve = page.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeEnabled({ timeout: 60_000 });
  await approve.click();
  await expect(page.getByRole('region', { name: 'History' }).getByRole('listitem').filter({ hasText: 'Approved' })).toBeVisible();
  await page.getByRole('button', { name: /^Download/ }).click();
  const downloads = page.getByRole('group', { name: 'Download' });
  for (const name of ['Cover letter (PDF)', 'CV (PDF)', 'Zeugnis Ausbildung (PDF)', /^Everything as one PDF/]) {
    await expect(downloads.getByRole('button', { name })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(downloads).toBeHidden();

  // "Save as" (0.13.1): the window gets the server's name, and the whole PDF is written to the chosen file.
  await page.evaluate(() => {
    const w = window as unknown as { showSaveFilePicker: unknown; savedAs: { name: string; bytes: number[] } | null };
    w.savedAs = null;
    w.showSaveFilePicker = async (o: { suggestedName: string }) => ({
      createWritable: async () => {
        const parts: Blob[] = [];
        return {
          write: async (b: Blob) => { parts.push(b); },
          close: async () => { w.savedAs = { name: o.suggestedName, bytes: [...new Uint8Array(await new Blob(parts).arrayBuffer())].slice(0, 5) }; },
          abort: async () => {},
        };
      },
      remove: async () => {},
    });
  });
  await page.getByRole('button', { name: /^Download/ }).click();
  await downloads.getByRole('button', { name: 'CV (PDF)' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { savedAs: unknown }).savedAs), { timeout: 30_000 }).not.toBeNull();
  const savedAs = await page.evaluate(() => (window as unknown as { savedAs: { name: string; bytes: number[] } }).savedAs);
  expect(savedAs.name).toMatch(/^CV_.+\.pdf$/);
  expect(String.fromCharCode(...savedAs.bytes)).toBe('%PDF-');
  await page.evaluate(() => { (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = undefined; });
});

test('the package is sent by mail and marked as sent', async () => {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Send application' });
  const send = dialog.getByRole('button', { name: 'Send', exact: true });
  // The dialog prints the PDFs before it can show them.
  await expect(send).toBeEnabled({ timeout: 60_000 });
  await expect(dialog.getByRole('textbox', { name: "To (the employer's email address)" })).toHaveValue('hr@example.com');
  await send.click();

  await expect(page.getByText('Sent to hr@example.com — a copy is in your mailbox.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('region', { name: 'History' }).getByRole('listitem').filter({ hasText: /Sent\s*to hr@example\.com/ })).toBeVisible();

  await expect.poll(() => sentMails().length).toBe(2);
  const mail = sentMails()[1];
  expect(mail.to).toBe('hr@example.com');
  expect(mail.subject).toContain('Frontend-Entwickler');
  expect(mail.attachments.length).toBeGreaterThanOrEqual(3);
  for (const a of mail.attachments) {
    expect(a.filename).toMatch(/\.pdf$/);
    expect(a.size).toBeGreaterThan(0);
  }
});

test('a backup brings the profile back', async () => {
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Save backup' }).click();
  await expect(page.getByText(/^Saved: /)).toBeVisible({ timeout: 30_000 });

  await openPersonalDetails();
  const fullName = page.getByRole('textbox', { name: 'Full name' });
  await fullName.fill('Erika Musterfrau');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await page.getByRole('link', { name: 'Settings' }).first().click();
  const manual = page.getByRole('listitem').filter({ hasText: 'manual' });
  await expect(manual).toHaveCount(1);
  await manual.getByRole('button', { name: 'Restore' }).click();
  await page.getByRole('dialog', { name: 'Restore this backup?' }).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText(/^Backup restored\./)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('listitem').filter({ hasText: 'before restore' })).toHaveCount(1);

  await openPersonalDetails();
  await expect(page.getByRole('textbox', { name: 'Full name' })).toHaveValue('Max Mustermann');
});

/** One file's text from a zip (a .docx is a zip). */
async function zipEntryText(file: string, entry: string): Promise<string> {
  const yauzl = (await import('yauzl')).default;
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      zip.on('entry', (e: { fileName: string }) => {
        if (e.fileName !== entry) return zip.readEntry();
        zip.openReadStream(e as never, (err2, stream) => {
          if (err2 || !stream) return reject(err2);
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('end', () => { zip.close(); resolve(Buffer.concat(chunks).toString('utf8')); });
        });
      });
      zip.on('end', () => reject(new Error(`${entry} not in ${file}`)));
      zip.readEntry();
    });
  });
}

test('bewerbungsnachweis: setup → export standard → marked', async () => {
  // Set up once in the profile: for the Jobcenter, the app's standard form.
  await page.getByRole('link', { name: 'Profile' }).first().click();
  const section = page.locator('#profile-nachweis');
  await expect(section.getByText('Not set up')).toBeVisible();
  await section.getByRole('button', { name: 'Set up', exact: true }).click();
  await section.getByRole('radio', { name: 'Jobcenter' }).check();
  await expect(section.getByRole('textbox', { name: 'Name on the form' })).toHaveValue('Max Mustermann');
  await section.getByRole('textbox', { name: 'Office' }).fill('Jobcenter Dresden');
  await section.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(section.getByText('Ready')).toBeVisible();
  await expect(section.getByText('Jobcenter Dresden')).toBeVisible();

  // Export the one sent application; it is marked only after the file was handed over.
  await page.getByRole('link', { name: 'Applications' }).first().click();
  await page.getByRole('button', { name: 'Bewerbungsnachweis (1 new)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bewerbungsnachweis' });
  await expect(dialog.getByRole('checkbox', { name: /Musterfirma Digital GmbH/ })).toBeChecked();
  await expect(dialog.getByText('Applications: 1 · Pages: 1')).toBeVisible();
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save as…' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^Bewerbungsnachweis_(\d\d\.\d\d\.\d{4})_\1\.docx$/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-e2e-nachweis-'));
  try {
    const file = path.join(tmp, download.suggestedFilename());
    await download.saveAs(file);
    const xml = await zipEntryText(file, 'word/document.xml');
    expect(xml).toContain('Musterfirma Digital GmbH');
    expect(xml).toContain('Jobcenter Dresden');
    expect(xml).toContain('Max Mustermann');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  await expect(dialog.getByRole('status')).toHaveText('Saved. These applications are now marked as in the Nachweis.');
  await expect(page.getByRole('button', { name: 'Bewerbungsnachweis (0 new)' })).toBeVisible();

  // Opened again: nothing new; the exported one is listed only on request, with its date.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Bewerbungsnachweis (0 new)' }).click();
  await expect(dialog.getByText('Nothing new since the last Bewerbungsnachweis.')).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'Show already exported' }).check();
  await expect(dialog.getByText(/^in Nachweis on \d\d\.\d\d\.\d{4}$/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
});

/** The folder of the only application that has a saved preparation, found by the file the preparation leaves there. */
function preparedApplicationFolder(): string | null {
  const walk = (dir: string): string | null => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tmp') continue;
        const found = walk(full);
        if (found) return found;
      } else if (entry.name === 'interview-prep.json') return dir;
    }
    return null;
  };
  return walk(env.dataDir);
}

test('interview preparation: questions, feedback, summary, repeat', async () => {
  const longAnswer = (n: number) => `Answer number ${n}: in my last project I built a concrete feature together with the team and measured the result.`;
  const shortAnswer = 'Not sure.';

  await page.getByRole('link', { name: 'Applications' }).first().click();
  await page.getByRole('link', { name: 'Interview preparation' }).click();
  await page.getByRole('button', { name: 'Create the questions' }).click();
  await expect(page.getByTestId('question-card')).toHaveCount(9, { timeout: 60_000 });

  // The package itself must stay untouched by everything below: the preparation lives in its own file.
  const folder = preparedApplicationFolder();
  expect(folder).not.toBeNull();
  const packageFile = path.join(folder as string, 'package.json');
  const before = (JSON.parse(fs.readFileSync(packageFile, 'utf8')) as { updatedAt: string }).updatedAt;
  expect(typeof before).toBe('string');

  // Nine answers; the third and the sixth are short, which the scripted helper rates as weak.
  for (let i = 1; i <= 9; i++) {
    if (i === 1) await page.getByRole('button', { name: 'Continue' }).click();
    const field = page.getByRole('textbox', { name: 'Your answer' });
    await expect(field).toBeVisible();
    await field.fill(i === 3 || i === 6 ? shortAnswer : longAnswer(i));
    await page.getByRole('button', { name: 'Get feedback' }).click();
    // The content heading differs for weak and good answers; the language-tips block is always there.
    await expect(page.getByRole('region', { name: 'How to say it better' })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  }

  // After the last feedback, "Next" leads to the summary, which asks for the figure once.
  await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible();
  await expect(page.getByText('≈ 70%', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/this is no promise and no forecast of the result/)).toBeVisible();
  const weakBlock = page.getByRole('region', { name: 'Still weak' });
  await expect(weakBlock.getByRole('listitem')).toHaveCount(2);

  // Repeat one weak question with a long answer: the old figure is stale, a new call gives a higher one, and the old one stays visible.
  await weakBlock.getByRole('button', { name: 'Repeat', exact: true }).first().click();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('textbox', { name: 'Your answer' }).fill(longAnswer(0));
  await page.getByRole('button', { name: 'Get feedback' }).click();
  await expect(page.getByText('The answer is concrete')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('≈ 80%', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Before: ≈ 70%')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Still weak' }).getByRole('listitem')).toHaveCount(1);

  const after = (JSON.parse(fs.readFileSync(packageFile, 'utf8')) as { updatedAt: string }).updatedAt;
  expect(after).toBe(before);
});

test('transfer: a password-protected file opens on an empty install from the first step', async ({ browser }: { browser: Browser }) => {
  const password = 'перенос-пароль-1';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-e2e-transfer-'));
  let second: Awaited<ReturnType<typeof startApp>> | null = null;
  let stranger: BrowserContext | null = null;
  try {
    // Export must only read: these two files of the first copy are compared after the second copy opened the file.
    const folder = preparedApplicationFolder();
    expect(folder).not.toBeNull();
    const watched = [path.join(folder as string, 'package.json'), path.join(env.dataDir, 'profile', 'profile.json')];
    const readWatched = () => watched.map((f) => fs.readFileSync(f, 'utf8'));
    const before = readWatched();
    const copy2 = (second = await startApp());
    const visitor = (stranger = await browser.newContext({ locale: 'en-US' }));
    // Save the file on the first copy: with a password, in the way a person does it.
    await page.getByRole('link', { name: 'Settings' }).first().click();
    await page.getByRole('textbox', { name: 'Password for the file (optional)' }).fill(password);
    await page.getByRole('textbox', { name: 'Repeat the password' }).fill(password);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save file' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^BewerbungsPilot-transfer-\d{4}-\d{2}-\d{2}-\d{4}-encrypted\.zip$/);
    const file = path.join(tmp, download.suggestedFilename());
    await download.saveAs(file);
    expect(fs.readFileSync(file).subarray(0, 5).toString('latin1')).toBe('BPENC');
    await expect(page.getByText(/^The browser received the file/)).toBeVisible();

    // A second copy of the app on empty folders: the first welcome step offers the file.
    const other = await visitor.newPage();
    await other.goto(`${copy2.url}/open?key=${encodeURIComponent(copy2.key)}`);
    await other.getByRole('button', { name: 'I already have a file' }).click();
    await other.locator('input[type=file]').setInputFiles(file);
    const field = other.getByLabel('Password for this file');
    const open = other.getByRole('button', { name: 'Open file' });
    await expect(field).toBeVisible();
    await expect(open).toBeDisabled();

    // The wrong password: told, nothing opened, the file stays chosen.
    await field.fill('falsches-passwort-1');
    await open.click();
    await expect(other.getByRole('alert')).toContainText('the password is wrong or the file is damaged');
    await expect(other.getByText(path.basename(file))).toBeVisible();
    await expect(other.getByRole('link', { name: 'Profile' })).toHaveCount(0);

    // The right one: no welcome steps, the three things left to do, and the data is there.
    await field.fill(password);
    await open.click();
    await expect(other.getByRole('link', { name: 'Profile' }).first()).toBeVisible({ timeout: 60_000 });
    const notice = other.locator('.import-notice');
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('listitem')).toHaveCount(3);
    await notice.getByRole('button', { name: 'Hide this message' }).click();
    await expect(notice).toBeHidden();

    await other.getByRole('link', { name: 'Profile' }).first().click();
    await other.getByRole('button', { name: 'Edit' }).first().click();
    await expect(other.getByRole('textbox', { name: 'Full name' })).toHaveValue('Max Mustermann');
    await other.getByRole('link', { name: 'Applications' }).first().click();
    await expect(other.getByText('Frontend-Entwickler').first()).toBeVisible();

    // The first copy was only read: its application and profile files are byte for byte what they were.
    expect(readWatched()).toEqual(before);
  } finally {
    try { await stranger?.close(); } catch { /* the context is gone anyway */ }
    try { await second?.stop(); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
});

test('feedback goes to the cloud service with exactly the announced fields, and the install number stays on the server', async () => {
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page.getByRole('button', { name: 'Save backup' })).toBeVisible();
  await page.getByRole('button', { name: 'Feedback' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await dialog.getByRole('radio', { name: 'Idea' }).check();
  await dialog.getByRole('textbox', { name: 'Your message' }).fill('Please add a dark theme switch.');
  await dialog.getByRole('textbox', { name: 'Your email (for our reply)' }).fill('max.mustermann@example.com');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Thank you! Your message was sent.')).toBeVisible();

  const feedback = cloudRequests().filter((r) => r.url === '/v1/feedback');
  expect(feedback).toHaveLength(1);
  expect(feedback[0].method).toBe('POST');
  const body = JSON.parse(feedback[0].body) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['email', 'installId', 'kind', 'language', 'text', 'version']);
  expect(body).toMatchObject({ email: 'max.mustermann@example.com', kind: 'idea', language: 'en', text: 'Please add a dark theme switch.' });
  expect(typeof body.version).toBe('string');
  expect(typeof body.installId).toBe('string');
  expect((body.installId as string).length).toBeGreaterThan(8);

  // Reload so that settings and every other answer have been fetched at least once with the dialog behind us.
  await page.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Save backup' })).toBeVisible();
  expect(seenResponses.length).toBeGreaterThan(0);
  expect(seenResponses.filter((t) => t.includes(body.installId as string))).toHaveLength(0);
});

test('0.18.0: a report with technical data carries a 7th field and nothing personal', async () => {
  await page.getByRole('button', { name: 'Feedback' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await dialog.getByRole('textbox', { name: 'Your message' }).fill('The CV step hangs.');
  await dialog.getByRole('textbox', { name: 'Your email (for our reply)' }).fill('max.mustermann@example.com');
  await dialog.getByRole('checkbox', { name: /Include technical data/ }).check();
  await dialog.getByText('What is sent?').click();
  const preview = dialog.getByTestId('diagnostics-preview');
  await expect(preview).toContainText('--- log ---');
  // Log lines wrap inside the window, also on a phone: no sideways scrolling of the preview or of the page.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (size) await page.setViewportSize(size);
  const shown = await preview.textContent();
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Thank you! Your message was sent.')).toBeVisible();

  const sent = cloudRequests().filter((r) => r.url === '/v1/feedback');
  const body = JSON.parse(sent[sent.length - 1].body) as Record<string, string>;
  expect(Object.keys(body).sort()).toEqual(['diagnostics', 'email', 'installId', 'kind', 'language', 'text', 'version']);
  expect(body.diagnostics).toBe(shown);
  // The profile of this run (Max Mustermann, his CV, the job offers) must not show up in the technical data.
  for (const personal of ['Mustermann', 'max.mustermann', 'Frontend-Entwickler', body.installId, '\\Users\\']) {
    expect(body.diagnostics).not.toContain(personal);
  }
  await page.getByRole('button', { name: 'Close' }).click();
});

test('the update banner shows a newer version and stays hidden once dismissed', async () => {
  const banner = page.getByText('Version 99.0.0 is available');
  // The server's first check runs a minute after the start, and the page asks only when it loads.
  await expect(async () => {
    await page.reload();
    await expect(banner).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 120_000, intervals: [2_000, 5_000] });

  // "Update now" against a download that cannot match the announced checksum: told, nothing installed, app works.
  await page.getByRole('button', { name: 'Update now' }).click();
  await expect(page.getByText(/does not match the published checksum/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('status').getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Settings' }).first()).toBeVisible();
  await expect(banner).toBeVisible({ timeout: 20_000 });
  // The usage ping is off in test mode: after the first update check (a minute in) the cloud has seen no ping.
  expect(cloudRequests().filter((r) => r.url.includes('ping'))).toHaveLength(0);

  await page.getByRole('button', { name: 'Hide until the next version' }).click();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Settings' }).first()).toBeVisible();
  await expect(banner).toBeHidden();
});

/** The package of the vacancy from `company`, read from the data folder (the letter as stored, not as rendered). */
function packageOf(company: string): { letter: { paragraphs: string[] }; vacancy: { facts?: string[] } } | null {
  const walk = (dir: string): string | null => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tmp') continue;
        const found = walk(full);
        if (found) return found;
      } else if (entry.name === 'package.json' && fs.readFileSync(full, 'utf8').includes(company)) return full;
    }
    return null;
  };
  const file = walk(env.dataDir);
  return file ? JSON.parse(fs.readFileSync(file, 'utf8')) as ReturnType<typeof packageOf> : null;
}

test('a pasted link to a vacancy on the company site: the page and its Impressum give the contact, the card shows facts, the letter uses a fact, a red flag never reaches the letter', async () => {
  // The scripted research answer (Ruling R4): one fact and one red flag, both from the first page read.
  const fact = 'Develops its own web platform for customers in Saxony';
  const flag = 'Announced job cuts in its sales department';

  await page.getByRole('link', { name: 'Job offers' }).first().click();
  await page.getByRole('button', { name: '+ Add' }).click();
  await page.getByRole('textbox', { name: 'Link (optional)' }).fill(`${env.testPages}/jobs/webentwickler`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  const card = page.getByRole('article').filter({ hasText: 'Beispielwerk Software GmbH' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.getByRole('button', { name: 'Save' }).click();
  // Adding never waits for the research; it runs in the background. The Impressum gives the e-mail, the vacancy page
  // the person to write to; nobody confirmed them yet.
  await expect(card.getByText(/bewerbung@beispielwerk\.example.*found automatically/)).toBeVisible({ timeout: 90_000 });
  await expect(card.getByText(/Frau Lena Beispiel/)).toBeVisible();

  await card.getByText('About the company', { exact: true }).click();
  await expect(card.getByText(/^Researched /)).toBeVisible();
  // News are off (Robert 2026-11-23): no news section, not even 'could not be loaded'.
  await expect(card.getByText(/What's new|news could not be loaded/)).toHaveCount(0);
  await expect(card.getByText(fact)).toBeVisible();
  await expect(card.getByText(flag)).toBeVisible();
  await expect(card.getByText('only for you, not used in the letter')).toBeVisible();
  // 0.19.0: the vacancy page links the company's Workable board → "Follow it?" on the card; following adds the company.
  await expect(card.getByText('This company posts its job offers on Workable. Follow it?')).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect(card.getByText(/Follow it?/)).toHaveCount(0, { timeout: 30_000 });
  const followed = await page.evaluate(async () => (await (await fetch('/api/companies')).json()) as { companies: Array<{ name: string; service: string }> });
  expect(followed.companies).toEqual([expect.objectContaining({ name: 'Beispielwerk Software GmbH', service: 'workable' })]);
  const kununu = card.getByRole('link', { name: 'Reviews on Kununu ↗' });
  await expect(kununu).toHaveAttribute('href', /^https:\/\/www\.kununu\.com\/de\/search\?q=Beispielwerk/);
  await expect(kununu).toHaveAttribute('rel', 'noopener noreferrer');

  // The package: the letter weaves in the fact, never the red flag.
  await card.getByRole('button', { name: '★ Interesting' }).click();
  await page.getByRole('tab', { name: /Favourites/ }).click();
  await card.getByRole('button', { name: 'Create package' }).click();
  await card.getByRole('radio', { name: 'English' }).check();
  await card.getByRole('button', { name: 'Create' }).click();
  const approve = page.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeEnabled({ timeout: 60_000 });
  // The editor's read-only copy: the facts of this package, never the red flag.
  const facts = page.locator('details.package-facts');
  await facts.getByText('About the company', { exact: true }).click();
  await expect(facts.getByText('Company facts this letter was written with')).toBeVisible();
  await expect(facts.getByText(fact)).toBeVisible();
  await expect(facts.getByText(flag)).toHaveCount(0);

  const stored = packageOf('Beispielwerk Software GmbH');
  expect(stored).not.toBeNull();
  const letterText = (stored?.letter.paragraphs ?? []).join('\n');
  expect(letterText).toContain(fact);
  expect(letterText).not.toContain(flag);
  expect(JSON.stringify(stored)).not.toContain(flag);

  // Sending to the address found automatically is allowed, with the yellow warning naming its domain.
  await approve.click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Send application' });
  await expect(dialog.getByRole('textbox', { name: "To (the employer's email address)" })).toHaveValue('bewerbung@beispielwerk.example');
  await expect(dialog.getByText(/found automatically on beispielwerk\.example/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeEnabled({ timeout: 60_000 });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('similar titles are added only when ticked; a followed company brings its fitting offer to the search', async () => {
  // Wishes: Dresden, any work place. Written the way the profile page saves them (only the city and remote change).
  await page.evaluate(async () => {
    const view = await (await fetch('/api/profile')).json() as { profile: { sections: { wishes: { data: Record<string, unknown> } } } };
    const data = { ...view.profile.sections.wishes.data, locations: ['Dresden'], remote: 'any', jobTitles: ['Frontend-Entwickler'] };
    const res = await fetch('/api/profile/sections/wishes', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify({ data }) });
    if (!res.ok) throw new Error(`wishes: ${res.status} ${await res.text()}`);
  });
  await page.getByRole('link', { name: 'Job offers' }).first().click();
  await page.reload();

  // The AI helper proposes; nothing is added until a title is ticked.
  await page.getByRole('button', { name: 'Suggest similar titles' }).click();
  await expect(page.getByRole('checkbox', { name: /Web Developer/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.chip').filter({ hasText: 'Web Developer' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /Web Developer/ }).check();
  await page.getByRole('button', { name: 'Add chosen (1)' }).click();
  await expect(page.locator('.chip').filter({ hasText: 'Web Developer' })).toBeVisible();
  await expect(page.locator('.chip').filter({ hasText: 'TYPO3-Entwickler' })).toHaveCount(0);

  // Follow a company: its board is read once when it is added.
  const companies = page.locator('details.companies');
  await companies.locator('summary').click();
  await companies.getByRole('textbox', { name: 'Link to the careers page' }).fill('https://jobs.lever.co/beispielwerk');
  await companies.getByRole('textbox', { name: 'Company name (for the letter)' }).fill('Beispielwerk Digital GmbH');
  await companies.getByRole('button', { name: 'Follow company' }).click();
  await expect(companies.getByText('Beispielwerk Digital GmbH')).toBeVisible({ timeout: 30_000 });
  await expect(companies.getByText(/Offers: 2/)).toBeVisible();

  // The search: the Arbeitsagentur is not asked in test mode; only the offer that fits a wished title comes in.
  await page.getByRole('button', { name: 'Search now' }).click();
  const card = page.getByRole('article').filter({ hasText: 'Web Developer (m/w/d)' });
  await expect(card).toBeVisible({ timeout: 90_000 });
  await expect(card.getByText("from the company's careers page")).toBeVisible();
  await expect(card.getByText('Beispielwerk Digital GmbH')).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Buchhalter' })).toHaveCount(0);
  // 0.19.0: the remote search across Germany brings the fully remote offer; the hybrid one is dropped by its text.
  const remote = page.getByRole('article').filter({ hasText: 'Fernwerk GmbH' });
  await expect(remote.getByText(/Hamburg · Remote · Germany/)).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Pendel AG' })).toHaveCount(0);
  await expect(page.getByRole('article').filter({ hasText: 'Projektmanager' })).toHaveCount(0);
});

test('0.16.0: short welcome steps, then three offers prepared as a batch and reviewed one by one', async ({ browser }: { browser: Browser }) => {
  let second: Awaited<ReturnType<typeof startApp>> | null = null;
  let visitor: BrowserContext | null = null;
  try {
    const app = (second = await startApp());
    const ctx = (visitor = await browser.newContext({ locale: 'en-US' }));
    const p = await ctx.newPage();
    await p.goto(`${app.url}/open?key=${encodeURIComponent(app.key)}`);
    await p.getByRole('button', { name: 'Next' }).click();
    await p.getByRole('button', { name: 'Choose' }).first().click();
    await p.getByRole('button', { name: 'Next', exact: true }).first().click();

    // CV → one summary screen → "All correct".
    await p.locator('input[type=file]').first().setInputFiles(fixture('cv.pdf'));
    await expect(p.getByRole('heading', { name: 'Is this right?' })).toBeVisible({ timeout: 60_000 });
    const allCorrect = p.getByRole('button', { name: 'All correct' });
    await expect(allCorrect).toBeEnabled({ timeout: 30_000 });
    await allCorrect.click();

    // One story: the first question has no Skip; the second one is skipped.
    await expect(p.getByText('Which project are you most proud of, and for whom was it?')).toBeVisible({ timeout: 60_000 });
    await expect(p.getByRole('button', { name: 'Skip' })).toHaveCount(0);
    await p.getByRole('textbox', { name: 'Your answer' }).fill('A website for a dental practice, built from a professional design template.');
    await p.getByRole('button', { name: 'Turn into a story' }).click();
    await p.getByRole('button', { name: 'Yes, this is true' }).click({ timeout: 60_000 });
    await p.getByRole('button', { name: 'Skip' }).click();
    await p.getByRole('button', { name: 'Next', exact: true }).first().click();
    await p.getByRole('button', { name: 'Show me the offers' }).click();
    await expect(p.getByRole('heading', { name: 'Job offers', level: 1 })).toBeVisible();
    // 0.19.0: the first search after the welcome steps finds the test remote offer (Fernwerk GmbH); wait for it to end.
    await expect.poll(() => p.evaluate(async () => ((await (await fetch('/api/vacancies/search')).json()) as { state: string }).state), { timeout: 120_000 }).toBe('done');

    // Three offers: two pasted texts with an employer email, one link that is taken down right after adding.
    const add = (body: Record<string, string>) => p.evaluate(async (b) => {
      const res = await fetch('/api/vacancies/manual', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify(b) });
      if (!res.ok) throw new Error(`add: ${res.status} ${await res.text()}`);
    }, body);
    const offer = (title: string, company: string, email: string) => `${title}\n${company}\n10115 Berlin\n${'Wir suchen Verstärkung für unser Web-Team und bauen Online-Shops für den Handel. '.repeat(4)}\nBewerbung an ${email}`;
    await add({ text: offer('Frontend-Entwickler (m/w/d)', 'Alpha Web GmbH', 'jobs@alpha.example') });
    await add({ text: offer('Webentwickler WordPress (m/w/d)', 'Beta Medien GmbH', 'karriere@beta.example') });
    await add({ url: `${app.testPages}/jobs/bald-weg` });
    await p.reload();
    const boxes = p.locator('input.vacancy__select');
    // The remote offer from the first search is not chosen.
    await expect(boxes).toHaveCount(4);
    for (const title of ['Frontend-Entwickler (m/w/d)', 'Webentwickler WordPress (m/w/d)', 'Webentwickler (m/w/d)']) {
      await p.getByRole('checkbox', { name: `Select ${title}`, exact: true }).check();
    }
    await p.getByRole('button', { name: 'Prepare applications (3)' }).click();
    await expect(p.getByText('Attach documents to every application?')).toBeVisible();
    await p.getByRole('button', { name: 'Not now' }).click();

    // The progress line, then the queue.
    const batchStates = () => p.evaluate(async () => JSON.stringify((await (await fetch('/api/batch')).json() as { batch: { running: boolean; paused: unknown; items: { state: string; error: unknown }[] } | null }).batch));
    await expect.poll(batchStates, { timeout: 120_000 }).toMatch(/"running":false/);
    await expect(p.getByText('Applications ready to review: 2')).toBeVisible({ timeout: 10_000 });
    await p.getByRole('link', { name: 'Review now' }).click();
    await expect(p.getByRole('heading', { name: /Application 1 of 2 · Alpha Web GmbH/ })).toBeVisible();
    await expect(p.getByText('No longer online (1)')).toBeVisible();

    // Send the first: no mailbox yet → the mail setup comes first, then the send window.
    await p.getByRole('button', { name: 'Send', exact: true }).click();
    await p.getByRole('textbox', { name: 'Your email address' }).fill('max.mustermann@example.com');
    await p.getByRole('textbox', { name: 'Outgoing mail server (SMTP)' }).fill('smtp.example.com');
    await p.getByRole('button', { name: 'Next', exact: true }).first().click();
    await p.getByRole('textbox', { name: /^Password/ }).fill('fake-app-password');
    await p.getByRole('button', { name: 'Next', exact: true }).first().click();
    await p.getByRole('button', { name: 'Send a test email and save' }).click();
    const dialog = p.getByRole('dialog');
    await expect(dialog.getByRole('textbox', { name: /^To/ })).toHaveValue('jobs@alpha.example', { timeout: 30_000 });
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();

    // The next one opens by itself; skip it.
    await expect(p.getByRole('heading', { name: /Application 2 of 2 · Beta Medien GmbH/ })).toBeVisible({ timeout: 30_000 });
    await p.getByRole('button', { name: 'Skip', exact: true }).first().click();
    await expect(p.getByText('All done: 1 sent, 1 skipped.')).toBeVisible();

    const statuses = await p.evaluate(async () => ((await (await fetch('/api/applications')).json()) as { applications: { status: string }[] }).applications.map((a) => a.status).sort());
    expect(statuses).toEqual(['draft', 'sent']);
    const offline = await p.evaluate(async () => ((await (await fetch('/api/vacancies')).json()) as { vacancies: { offline?: boolean }[] }).vacancies.filter((v) => v.offline).length);
    expect(offline).toBe(1);
    await p.getByRole('button', { name: 'Done' }).click();
    await expect(p.getByRole('heading', { name: 'Job offers', level: 1 })).toBeVisible();

    // 0.17.0: the removed favourite shows the yellow block. Our own page check is only a guess: no "Hide all" for it,
    // the card's line hides it after the person looked.
    await p.getByRole('tab', { name: /^Favourites/ }).click();
    const block = p.getByRole('region', { name: 'Favourites removed from the job site: 1' });
    await expect(block).toBeVisible();
    await expect(block.getByText('(probably)')).toBeVisible();
    await expect(block.getByRole('button', { name: /^Hide all/ })).toHaveCount(0);
    await p.locator('.removed-line').getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(p.getByRole('region', { name: /removed from the job site/ })).toHaveCount(0);
    const hidden = await p.evaluate(async () => ((await (await fetch('/api/vacancies')).json()) as { vacancies: { offline?: boolean; status: string }[] }).vacancies.filter((v) => v.offline).map((v) => v.status));
    expect(hidden).toEqual(['hidden']);
  } finally {
    try { await visitor?.close(); } catch { /* the context is gone anyway */ }
    await second?.stop();
  }
});

test('without the launch key the app shows only the shortcut page', async ({ browser }: { browser: Browser }) => {
  const stranger = await browser.newContext({ locale: 'en-US' });
  try {
    const other = await (stranger as BrowserContext).newPage();
    await other.goto(`${env.url}/`);
    await expect(other.getByRole('heading', { name: 'Open BewerbungsPilot with its shortcut' })).toBeVisible();
    await expect(other.getByRole('link', { name: 'Profile' })).toHaveCount(0);
  } finally {
    await stranger.close();
  }
});
