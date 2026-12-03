import { expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from './kit';

// Off-camera setup for the later scenes (2026-12-03): Max Mustermann goes through the welcome steps, and his
// applications get a past, so the list, the statistics and the Nachweis have something to show.

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
export const AI_WAIT = 300_000;

const next = (p: Page) => p.getByRole('button', { name: t('common.next'), exact: true }).first();

/** Calls the app's API from inside the page (the launch key is in the page's cookie). */
export async function api<T = unknown>(p: Page, method: string, url: string, body?: unknown): Promise<T> {
  const res = await p.evaluate(async ({ method, url, body }) => {
    const r = await fetch(url, body === undefined ? { method, headers: { 'x-bp-client': '1' } } : { method, headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  }, { method, url, body });
  if (res.status >= 400) throw new Error(`${method} ${url}: ${res.status} ${res.text.slice(0, 300)}`);
  return (res.text ? JSON.parse(res.text) : null) as T;
}

/** The welcome steps with ChatGPT, the CV and one story, up to the offers page. */
export async function onboard(p: Page): Promise<void> {
  await next(p).click();
  const gpt = p.locator('.ai-card').filter({ hasText: t('onboarding.ai.chatgpt.name') });
  await gpt.getByRole('button', { name: t('onboarding.ai.choose') }).click();
  await expect(next(p)).toBeEnabled({ timeout: 60_000 });
  await next(p).click();
  await p.locator('input[type=file]').first().setInputFiles(fixture('cv.pdf'));
  const allCorrect = p.getByRole('button', { name: t('onboarding.read.allCorrect') });
  await expect(allCorrect).toBeEnabled({ timeout: AI_WAIT });
  await allCorrect.click();
  await p.getByRole('textbox', { name: t('onboarding.story.answer') }).fill('Für eine Zahnarztpraxis habe ich die Website neu gebaut: mit WordPress, für Handys optimiert und mit Online-Terminbuchung. Danach kamen deutlich mehr Anfragen über die Seite.', { timeout: AI_WAIT });
  await p.getByRole('button', { name: t('onboarding.story.turn') }).click();
  await p.getByRole('button', { name: t('onboarding.story.yes') }).click({ timeout: AI_WAIT });
  const showOffers = p.getByRole('button', { name: t('onboarding.done.showOffers') });
  for (let i = 0; i < 6 && !(await showOffers.isVisible().catch(() => false)); i++) {
    const skip = p.getByRole('button', { name: t('onboarding.story.skip') });
    if (await skip.isVisible().catch(() => false)) await skip.click();
    else if (await next(p).isEnabled().catch(() => false)) await next(p).click();
    await p.waitForTimeout(800);
  }
  await showOffers.click();
  await expect(p.getByRole('heading', { name: t('vacancies.title'), level: 1 })).toBeVisible();
}

interface Vacancy { id: string; company: string }
interface Listed { id: string; vacancyId: string; status: string }

/** Prepares packages for all offers through a batch and waits until every one is ready. */
export async function prepareAll(p: Page): Promise<Listed[]> {
  const { vacancies } = await api<{ vacancies: Vacancy[] }>(p, 'GET', '/api/vacancies');
  await api(p, 'POST', '/api/batch', { vacancyIds: vacancies.map((v) => v.id) });
  await expect.poll(async () => JSON.stringify(await api(p, 'GET', '/api/batch')), { timeout: AI_WAIT * 6, intervals: [5000] }).toMatch(/"running":false/);
  return (await api<{ applications: Listed[] }>(p, 'GET', '/api/applications')).applications;
}

/** Approves a package; false when the app refuses (a letter longer than one page, for example). */
export async function approve(p: Page, id: string): Promise<boolean> {
  try {
    await api(p, 'POST', `/api/applications/${id}/approve`);
    return true;
  } catch {
    return false;
  }
}

/** Sends an approved package with the fake mailbox (the address in the draft, or an example one). */
export async function send(p: Page, id: string): Promise<void> {
  const draft = await api<{ to: string; subject: string; body: string }>(p, 'GET', `/api/applications/${id}/send-draft`);
  await api(p, 'POST', `/api/applications/${id}/send`, { to: draft.to || 'jobs@beispiel.example', subject: draft.subject, body: draft.body });
}

/** Marks an approved package as handed in on the company website. */
export async function submitted(p: Page, id: string): Promise<void> {
  await api(p, 'POST', `/api/applications/${id}/submitted`);
}

export async function connectMail(p: Page): Promise<void> {
  await api(p, 'PUT', '/api/mail/settings', { address: 'max.mustermann@example.com', senderName: 'Max Mustermann', host: 'smtp.example.com', port: 587, security: 'starttls', user: 'max.mustermann@example.com', password: 'fake-app-password', language: 'de' });
}

/**
 * Moves the history of each listed package back by its number of days (the app is stopped meanwhile). Every entry of
 * a package moves by the same amount, so their order stays; nothing lands in the future.
 */
export function shiftHistory(dataDir: string, daysById: Record<string, number>): void {
  const root = path.join(dataDir, 'applications');
  for (const [id, days] of Object.entries(daysById)) {
    const file = path.join(root, id, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { history: { at: string }[]; updatedAt: string };
    const back = (iso: string) => new Date(new Date(iso).getTime() - days * 86_400_000).toISOString();
    for (const h of pkg.history) h.at = back(h.at);
    pkg.updatedAt = back(pkg.updatedAt);
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2));
  }
}
