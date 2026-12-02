import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from '../server';
import de from '../../web/src/locales/de.json' with { type: 'json' };

// Screenshots of the app for the German guide (docs/de/anleitung.html, 0.18.0): `npm run screenshots:guide`.
// The newcomer's path on a temporary copy (scripted AI and mail, the sample CV of Max Mustermann), German interface,
// light theme, 1280×800. Never the installed app, never real data. Re-run when these screens change.

const OUT = fileURLToPath(new URL('../../docs/de/img/', import.meta.url));
const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
/** A German UI text by its key, so the guide and the app never disagree. */
const t = (key: string, vars: Record<string, string | number> = {}) => {
  const raw = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], de);
  if (typeof raw !== 'string') throw new Error(`no German text for ${key}`);
  return raw.replace(/\{\{(\w+)\}\}/g, (_m, v: string) => String(vars[v] ?? ''));
};

/** Red frame around what to click, then the shot; the frame goes away again (set on the element: the app's CSP blocks
 * injected style tags, not CSSOM). */
async function shot(page: Page, name: string, mark?: Locator): Promise<void> {
  await tidy(page);
  const el = mark ? mark.first() : null;
  const frame = (on: boolean) => el?.evaluate((node, on) => {
    const st = (node as HTMLElement).style;
    if (on) { node.scrollIntoView({ block: 'center' }); st.outline = '4px solid #d0021b'; st.outlineOffset = '3px'; } else { st.outline = ''; st.outlineOffset = ''; }
  }, on);
  await frame(true);
  await page.waitForTimeout(200); // let the frame paint and the scroll settle
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  await frame(false);
}

/**
 * The scripted test AI writes English test notes ("… (fake AI answer)") and the empty test search says "nothing found":
 * in a guide for newcomers both would only confuse, so they are replaced by what a real answer looks like / hidden.
 */
async function tidy(page: Page): Promise<void> {
  await page.evaluate(({ nothing }) => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeValue?.includes('(fake AI answer)')) n.nodeValue = 'Passt zu Ihrem Wunschberuf; Erfahrung mit WordPress und Webseiten.';
      const box = (n.parentElement?.closest('.card') ?? n.parentElement) as HTMLElement | null;
      if (n.nodeValue?.includes(nothing.slice(0, 20)) && box) box.style.display = 'none';
    }
  }, { nothing: t('vacancies.progress.doneNothingFound') });
}

test('screenshots for the German guide', async ({ browser }: { browser: Browser }) => {
  test.setTimeout(600_000);
  fs.mkdirSync(OUT, { recursive: true });
  const app = await startApp();
  const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: 'light', viewport: { width: 1280, height: 800 } });
  try {
    const p = await ctx.newPage();
    const next = () => p.getByRole('button', { name: t('common.next'), exact: true }).first();

    // 5 — the app opens in the browser.
    await p.goto(`${app.url}/open?key=${encodeURIComponent(app.key)}`);
    await expect(p.getByRole('heading', { name: t('onboarding.welcome.title') })).toBeVisible();
    await shot(p, '05-oeffnen', next());
    await next().click();

    // 6 — ChatGPT: as a newcomer sees it (not installed, then not signed in); the scripted helper answers afterwards.
    let state: 'not-installed' | 'not-logged-in' = 'not-installed';
    await p.route('**/api/llm/check**', async (route) => {
      const res = await route.fetch();
      const body = await res.json() as { availability: unknown };
      if (new URL(route.request().url()).searchParams.get('provider') === 'chatgpt') body.availability = { ok: false, reason: state };
      await route.fulfill({ response: res, json: body });
    });
    const gpt = p.locator('.ai-card').filter({ hasText: t('onboarding.ai.chatgpt.name') });
    await p.reload();
    await expect(gpt).toBeVisible();
    await shot(p, '06-chatgpt-waehlen', gpt.getByRole('button', { name: t('onboarding.ai.choose') }));
    await gpt.getByRole('button', { name: t('onboarding.ai.choose') }).click();
    const install = p.getByRole('button', { name: t('onboarding.ai.install') });
    if (await install.count()) await shot(p, '06-chatgpt-installieren', install);
    state = 'not-logged-in';
    const again = p.getByRole('button', { name: t('onboarding.ai.checkAgain') });
    if (await again.count()) await again.first().click();
    const login = p.getByRole('button', { name: t('onboarding.ai.openLogin') });
    await expect(login.first()).toBeVisible({ timeout: 15_000 });
    await shot(p, '06-chatgpt-anmelden', login);
    await p.unroute('**/api/llm/check**');
    if (await again.count()) await again.first().click();
    await expect(next()).toBeEnabled({ timeout: 15_000 });
    await next().click();

    // 7 — CV, then one screen "Is this right?".
    const upload = p.locator('input[type=file]').first();
    await shot(p, '07-lebenslauf', p.locator('label, button').filter({ hasText: /Lebenslauf/ }));
    await upload.setInputFiles(fixture('cv.pdf'));
    await expect(p.getByRole('heading', { name: t('onboarding.read.title') })).toBeVisible({ timeout: 60_000 });
    const allCorrect = p.getByRole('button', { name: t('onboarding.read.allCorrect') });
    await expect(allCorrect).toBeEnabled({ timeout: 30_000 });
    await shot(p, '07-alles-richtig', allCorrect);
    await allCorrect.click();
    await p.getByRole('textbox', { name: t('onboarding.story.answer') }).fill('Eine Website für eine Zahnarztpraxis, gebaut mit einer professionellen Designvorlage.', { timeout: 60_000 });
    await shot(p, '07-geschichte', p.getByRole('button', { name: t('onboarding.story.turn') }));
    await p.getByRole('button', { name: t('onboarding.story.turn') }).click();
    await p.getByRole('button', { name: t('onboarding.story.yes') }).click({ timeout: 60_000 });
    await p.getByRole('button', { name: t('onboarding.story.skip') }).click();
    await next().click();
    await p.getByRole('button', { name: t('onboarding.done.showOffers') }).click();
    await expect(p.getByRole('heading', { name: t('vacancies.title'), level: 1 })).toBeVisible();

    // 9 — offers (added through the API, like the e2e run: the job agency is never asked in test mode).
    const add = (body: Record<string, string>) => p.evaluate(async (b) => {
      const res = await fetch('/api/vacancies/manual', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify(b) });
      if (!res.ok) throw new Error(`add: ${res.status}`);
    }, body);
    const offer = (title: string, company: string, email: string) => `${title}\n${company}\n01067 Dresden\n${'Wir suchen Verstärkung für unser Web-Team und bauen Online-Shops für den Handel. '.repeat(4)}\nBewerbung an ${email}`;
    await add({ text: offer('Frontend-Entwickler (m/w/d)', 'Alpha Web GmbH', 'jobs@alpha.example') });
    await add({ text: offer('Webentwickler WordPress (m/w/d)', 'Beta Medien GmbH', 'karriere@beta.example') });
    await p.reload();
    await expect(p.locator('input.vacancy__select')).toHaveCount(2);
    await shot(p, '09-suche', p.getByRole('button', { name: t('vacancies.strip.search') }));
    for (const box of await p.locator('input.vacancy__select').all()) await box.check();
    const prepare = p.getByRole('button', { name: /Bewerbungen vorbereiten/ });
    await shot(p, '09-vorbereiten', prepare);
    await prepare.click();
    await p.getByRole('button', { name: t('batch.attachments.notNow') }).click();
    await expect(p.getByText(t('batch.readyToReview', { count: 2 }))).toBeVisible({ timeout: 120_000 });
    await p.getByRole('link', { name: t('batch.reviewNow') }).click();

    // 8 + 9 — the first "Send" asks for the mailbox first.
    const send = p.getByRole('button', { name: t('applications.send.button'), exact: true }).first();
    await expect(send).toBeVisible();
    await shot(p, '09-senden', send);
    await send.click();
    await expect(p.getByRole('textbox', { name: t('mail.address') })).toBeVisible();
    await shot(p, '08-email', p.getByRole('textbox', { name: t('mail.address') }));
  } finally {
    await ctx.close();
    await app.stop();
  }
});

test('screenshot: Problem melden', async ({ browser }: { browser: Browser }) => {
  const app = await startApp();
  const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: 'light', viewport: { width: 1280, height: 800 } });
  try {
    const p = await ctx.newPage();
    // The ChatGPT limit as the error a newcomer most likely meets (the answer is faked; nothing is sent anywhere).
    await p.route('**/api/llm/check**', (route) => route.fulfill({ status: 429, json: { error: { code: 'LLM_LIMIT', detailsForLog: 'limit' } } }));
    await p.goto(`${app.url}/open?key=${encodeURIComponent(app.key)}`);
    await p.getByRole('button', { name: t('common.next'), exact: true }).first().click();
    const report = p.getByRole('button', { name: t('feedback.reportProblem') });
    await expect(report.first()).toBeVisible({ timeout: 15_000 });
    await shot(p, '10-problem-melden', report);
    await report.first().click();
    await expect(p.getByRole('dialog')).toBeVisible();
    await shot(p, '10-problem-fenster', p.getByRole('checkbox'));
  } finally {
    await ctx.close();
    await app.stop();
  }
});

// The public download page (a fresh browser, nobody signed in). Re-run after a release so it shows that version.
// ChatGPT's sign-up page answers an automated browser with a bot check, which we never try to get around: that one shot
// is taken by hand.
test('screenshots: public pages', async ({ browser }: { browser: Browser }) => {
  const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: 'light', viewport: { width: 1280, height: 800 } });
  try {
    const p = await ctx.newPage();
    await p.goto('https://github.com/RobiKovach/bewerbungs-pilot/releases/latest');
    const zip = p.getByRole('link', { name: /^BewerbungsPilot-v[\d.]+\.zip$/ });
    await expect(zip.first()).toBeVisible({ timeout: 30_000 });
    await shot(p, '02-download', zip);
  } finally {
    await ctx.close();
  }
});
