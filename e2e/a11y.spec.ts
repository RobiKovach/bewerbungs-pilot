import { test, expect, type Browser, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fileURLToPath } from 'node:url';
import { startApp } from './server';

// 0.18.0: the main pages have no serious or critical axe findings (WCAG 2 A/AA), in the light and the dark theme.
// A fresh copy walked through like a newcomer (the demo has no batch, so its review page would be empty).

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

interface Finding { page: string; scheme: string; rule: string; impact: string; targets: string[] }

async function scan(page: Page, name: string, found: Finding[]): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(100); // let the theme repaint before contrast is measured
    // The letter/CV previews are locked frames (no scripts): their content is the document, not the app's interface.
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('iframe').options({ iframes: false }).setLegacyMode(true).analyze();
    for (const v of result.violations) {
      if (v.impact !== 'serious' && v.impact !== 'critical') continue;
      found.push({ page: name, scheme, rule: v.id, impact: v.impact, targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('accessibility: main pages have no serious or critical axe findings (light and dark)', async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  const app = await startApp();
  const ctx = await browser.newContext({ locale: 'en-US' });
  const found: Finding[] = [];
  try {
    const p = await ctx.newPage();
    const next = () => p.getByRole('button', { name: 'Next', exact: true }).first();
    await p.goto(`${app.url}/open?key=${encodeURIComponent(app.key)}`);
    await expect(p.getByRole('button', { name: 'Next' })).toBeVisible();
    await scan(p, 'welcome step 1', found);

    await next().click();
    await p.getByRole('button', { name: 'Choose' }).first().click();
    await next().click();
    await p.locator('input[type=file]').first().setInputFiles(fixture('cv.pdf'));
    const allCorrect = p.getByRole('button', { name: 'All correct' });
    await expect(allCorrect).toBeEnabled({ timeout: 60_000 });
    await allCorrect.click();
    await p.getByRole('textbox', { name: 'Your answer' }).fill('A website for a dental practice, built from a professional design template.', { timeout: 60_000 });
    await p.getByRole('button', { name: 'Turn into a story' }).click();
    await p.getByRole('button', { name: 'Yes, this is true' }).click({ timeout: 60_000 });
    await p.getByRole('button', { name: 'Skip' }).click();
    await next().click();
    await p.getByRole('button', { name: 'Show me the offers' }).click();
    await expect(p.getByRole('heading', { name: 'Job offers', level: 1 })).toBeVisible();
    // 0.19.0: the first search after the welcome steps finds the test remote offer (Fernwerk GmbH); wait for it to end.
    await expect.poll(() => p.evaluate(async () => ((await (await fetch('/api/vacancies/search')).json()) as { state: string }).state), { timeout: 120_000 }).toBe('done');

    const add = (text: string) => p.evaluate(async (t) => {
      const res = await fetch('/api/vacancies/manual', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify({ text: t }) });
      if (!res.ok) throw new Error(`add: ${res.status}`);
    }, text);
    const offer = (title: string, company: string, email: string) => `${title}\n${company}\n10115 Berlin\n${'Wir suchen Verstärkung für unser Web-Team und bauen Online-Shops für den Handel. '.repeat(4)}\nBewerbung an ${email}`;
    await add(offer('Frontend-Entwickler (m/w/d)', 'Alpha Web GmbH', 'jobs@alpha.example'));
    await add(offer('Webentwickler WordPress (m/w/d)', 'Beta Medien GmbH', 'karriere@beta.example'));
    await p.reload();
    await expect(p.locator('input.vacancy__select')).toHaveCount(3);
    await scan(p, 'vacancies', found);

    for (const title of ['Frontend-Entwickler (m/w/d)', 'Webentwickler WordPress (m/w/d)']) {
      await p.getByRole('checkbox', { name: `Select ${title}`, exact: true }).check();
    }
    await p.getByRole('button', { name: 'Prepare applications (2)' }).click();
    await p.getByRole('button', { name: 'Not now' }).click();
    await expect(p.getByText('Applications ready to review: 2')).toBeVisible({ timeout: 120_000 });
    await p.getByRole('link', { name: 'Review now' }).click();
    await expect(p.getByRole('heading', { name: /Application 1 of 2/ })).toBeVisible();
    await scan(p, 'review', found);

    const id = await p.evaluate(async () => ((await (await fetch('/api/applications')).json()) as { applications: { id: string }[] }).applications[0]!.id);
    await p.goto(`${app.url}/#/applications/${id}`);
    await expect(p.getByRole('button', { name: /^Approve/ }).first()).toBeVisible({ timeout: 30_000 });
    await scan(p, 'application editor', found);

    await p.goto(`${app.url}/#/settings`);
    await expect(p.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await scan(p, 'settings', found);
  } finally {
    await ctx.close();
    await app.stop();
  }
  expect(found, JSON.stringify(found, null, 2)).toEqual([]);
});
