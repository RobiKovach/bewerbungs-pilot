import { test, expect, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startApp, type Running } from '../server';
import { addLink, addOffers } from './data';
import { backstage, glide, pause, point, press, probe, scene, still, t, type } from './kit';

// S02–S07: the newcomer's path from the CV to the first sent application, on one app run (state carries over between
// scenes). Real ChatGPT on Max Mustermann's invented data; BP_MEDIA_FAKE_AI=1 uses the scripted helper instead.

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const AI_WAIT = 300_000;
const realAi = process.env.BP_MEDIA_FAKE_AI !== '1';

const next = (p: Page) => p.getByRole('button', { name: t('common.next'), exact: true }).first();

/** The app's own data, read through its API from inside the page. */
async function vacancies(p: Page): Promise<{ id: string; title: string; company: string; score: unknown; research?: { state: string } | null }[]> {
  return p.evaluate(async () => ((await (await fetch('/api/vacancies')).json()) as { vacancies: never[] }).vacancies);
}

function check(mp4: string): void {
  expect(fs.existsSync(mp4)).toBe(true);
  expect(probe(mp4)).toMatchObject({ width: 1920, height: 1080, codec: 'h264' });
}

/** Ticks the first `n` offer cards of the list, calmly. */
async function tick(p: Page, n: number): Promise<void> {
  const boxes = p.locator('input.vacancy__select');
  for (let i = 0; i < n; i++) await press(p, boxes.nth(i));
}

test('path: S02–S07', async ({ browser }: { browser: Browser }) => {
  const app: Running = await startApp({ realAi, updateFeed: false });
  try {
    // Welcome and the AI helper: not filmed (S01 shows the start; choosing ChatGPT is in the guide).
    await backstage(app, browser, async (p) => {
      await next(p).click();
      const gpt = p.locator('.ai-card').filter({ hasText: t('onboarding.ai.chatgpt.name') });
      await gpt.getByRole('button', { name: t('onboarding.ai.choose') }).click();
      await expect(next(p)).toBeEnabled({ timeout: 60_000 });
      await next(p).click();
      await expect(p.locator('input[type=file]').first()).toBeAttached();
    });

    check(await scene(app, browser, 'S02-Lebenslauf', async (p) => {
      await pause(p, 1500);
      await point(p, p.locator('label, button').filter({ hasText: /Lebenslauf/ }));
      await pause(p, 600);
      await p.locator('input[type=file]').first().setInputFiles(fixture('cv.pdf'));
      await expect(p.getByRole('heading', { name: t('onboarding.read.title') })).toBeVisible({ timeout: AI_WAIT });
      const allCorrect = p.getByRole('button', { name: t('onboarding.read.allCorrect') });
      await expect(allCorrect).toBeEnabled({ timeout: 60_000 });
      await pause(p, 1500);
      await still(p, 'S02-stimmt-das');
      await glide(p, 500, 2500);
      await pause(p, 1200);
      await glide(p, 500, 2500);
      await pause(p, 1200);
      await press(p, allCorrect);
      await expect(p.getByRole('textbox', { name: t('onboarding.story.answer') })).toBeVisible({ timeout: AI_WAIT });
      await pause(p, 1500);
    }));

    check(await scene(app, browser, 'S03-Geschichte', async (p) => {
      const answer = p.getByRole('textbox', { name: t('onboarding.story.answer') });
      await expect(answer).toBeVisible({ timeout: AI_WAIT });
      await pause(p, 1500);
      await type(p, answer, 'Für eine Zahnarztpraxis habe ich die Website neu gebaut: mit WordPress, für Handys optimiert und mit Online-Terminbuchung. Danach kamen deutlich mehr Anfragen über die Seite.');
      await pause(p, 800);
      await press(p, p.getByRole('button', { name: t('onboarding.story.turn') }));
      const yes = p.getByRole('button', { name: t('onboarding.story.yes') });
      await expect(yes).toBeVisible({ timeout: AI_WAIT });
      await pause(p, 1500);
      await still(p, 'S03-geschichte');
      await glide(p, 300, 1500);
      await pause(p, 2500);
      await press(p, yes);
      await pause(p, 1500);
    }));

    // The rest of the welcome steps, then the offers: added and scored before the film shows them.
    await backstage(app, browser, async (p) => {
      const skip = p.getByRole('button', { name: t('onboarding.story.skip') });
      if (await skip.isVisible().catch(() => false)) await skip.click();
      for (let i = 0; i < 4 && !(await p.getByRole('button', { name: t('onboarding.done.showOffers') }).isVisible().catch(() => false)); i++) {
        if (await next(p).isVisible().catch(() => false)) await next(p).click();
        await pause(p, 800);
      }
      await p.getByRole('button', { name: t('onboarding.done.showOffers') }).click();
      await expect(p.getByRole('heading', { name: t('vacancies.title'), level: 1 })).toBeVisible();
      await addOffers(p);
      await addLink(p, `${app.testPages}/jobs/webentwickler`);
      await expect.poll(async () => (await vacancies(p)).filter((v) => v.score).length, { timeout: AI_WAIT * 2, intervals: [3000] }).toBeGreaterThanOrEqual(6);
      await expect.poll(async () => (await vacancies(p)).find((v) => /Beispielwerk/.test(v.company))?.research?.state ?? 'none', { timeout: AI_WAIT, intervals: [3000] }).toBe('done');
    });

    const offers = async (p: Page) => {
      await p.goto(`${app.url}/#/vacancies`);
      await expect(p.locator('input.vacancy__select').first()).toBeVisible();
      await pause(p, 1500);
    };

    check(await scene(app, browser, 'S04-Angebote', async (p) => {
      await offers(p);
      await still(p, 'S04-angebote-1');
      await point(p, p.locator('.score').first());
      await pause(p, 1500);
      await glide(p, 450, 2500);
      await pause(p, 1500);
      await glide(p, -450, 1500);
      await tick(p, 3);
      await pause(p, 1500);
      await still(p, 'S04-angebote-auswahl');
    }));
    check(await scene(app, browser, 'S04-Angebote-dunkel', async (p) => {
      await offers(p);
      await glide(p, 450, 3000);
      await pause(p, 2000);
    }, { dark: true }));

    check(await scene(app, browser, 'S05-Firma', async (p) => {
      await offers(p);
      const card = p.getByRole('article').filter({ hasText: 'Beispielwerk Software GmbH' });
      await card.scrollIntoViewIfNeeded();
      await pause(p, 1200);
      await press(p, card.getByText(t('vacancies.company.title'), { exact: true }));
      await pause(p, 1500);
      await card.locator('details[open]').last().scrollIntoViewIfNeeded();
      await pause(p, 3500);
      await still(p, 'S05-firma');
    }));

    check(await scene(app, browser, 'S06-Stapel', async (p) => {
      await offers(p);
      await tick(p, 3);
      await pause(p, 800);
      await press(p, p.getByRole('button', { name: /Bewerbungen vorbereiten/ }));
      await press(p, p.getByRole('button', { name: t('batch.attachments.notNow') }));
      await expect(p.getByText(/Bewerbungen werden vorbereitet/)).toBeVisible({ timeout: 60_000 });
      await glide(p, -2000, 1500); // the progress line sits above the list
      await pause(p, 2500);
      await still(p, 'S06-fortschritt');
      await pause(p, 20_000);
    }));

    // The batch finishes off camera; the mailbox is set up off camera too (the guide shows that step).
    await backstage(app, browser, async (p) => {
      // The real helper sometimes writes a letter the app refuses (PACKAGE_RULES_BROKEN): two ready ones are enough.
      const batch = async () => (await p.evaluate(async () => (await (await fetch('/api/batch')).json()) as { batch: { running: boolean; items: { state: string }[] } | null })).batch;
      await expect.poll(async () => (await batch())?.running, { timeout: AI_WAIT * 4, intervals: [5000] }).toBe(false);
      expect((await batch())!.items.filter((i) => i.state === 'ready').length).toBeGreaterThanOrEqual(2);
      const t0 = Date.now();
      const res = await p.evaluate(async () => {
        const r = await fetch('/api/mail/settings', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify({ address: 'max.mustermann@example.com', senderName: 'Max Mustermann', host: 'smtp.example.com', port: 587, security: 'starttls', user: 'max.mustermann@example.com', password: 'fake-app-password', language: 'de' }) });
        return r.status;
      });
      console.log('mail setup', res, Date.now() - t0, 'ms');
      expect(res).toBe(200);
    });

    check(await scene(app, browser, 'S07-Senden', async (p) => {
      await offers(p);
      await still(p, 'S06-bereit');
      await press(p, p.getByRole('link', { name: t('batch.reviewNow') }));
      await pause(p, 2500);
      await still(p, 'S07-anschreiben');
      await glide(p, 600, 3000);
      await pause(p, 2000);
      await still(p, 'S07-lebenslauf');
      await glide(p, -600, 1500);
      await press(p, p.getByRole('button', { name: t('applications.send.button'), exact: true }).first());
      const dialog = p.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: t('applications.send.button'), exact: true })).toBeVisible({ timeout: 30_000 });
      await pause(p, 2500);
      await press(p, dialog.getByRole('button', { name: t('applications.send.button'), exact: true }));
      await pause(p, 3500);
      await still(p, 'S07-gesendet');
    }));
    check(await scene(app, browser, 'S07-Senden-dunkel', async (p) => {
      await p.goto(`${app.url}/#/review`);
      await pause(p, 2000);
      await glide(p, 600, 3000);
      await pause(p, 2000);
    }, { dark: true }));
  } catch (err) {
    const log = `${app.dataDir}/logs/app.log`;
    if (fs.existsSync(log)) console.log(fs.readFileSync(log, 'utf8').split('\n').slice(-40).join('\n'));
    throw err;
  } finally {
    await app.stop();
  }
});
