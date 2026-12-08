import { test, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, type Running } from '../server';
import { addOffers, MORE_OFFERS, OFFERS } from './data';
import { backstage, glide, OUT, pause, point, press, probe, scene, still, t, type } from './kit';
import { AI_WAIT, api, approve, connectMail, onboard, prepareAll, send, shiftHistory, submitted } from './setup';

// S08–S13: what comes after the first application — list and statistics, Bewerbungsnachweis, interview practice,
// languages, safety, and where to get the app. One app run; the past of the applications is made up off camera.

const realAi = process.env.BP_MEDIA_FAKE_AI !== '1';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function check(mp4: string): void {
  expect(fs.existsSync(mp4)).toBe(true);
  expect(probe(mp4)).toMatchObject({ width: 1920, height: 1080, codec: 'h264' });
}

const go = async (p: Page, app: Running, route: string) => {
  await p.goto(`${app.url}/#/${route}`);
  await pause(p, 1500);
};

test('more: S08–S13', async ({ browser }: { browser: Browser }) => {
  const app: Running = await startApp({ realAi, updateFeed: false });
  let sentId = '';
  let shift: Record<string, number> = {};
  try {
    // Max's last three weeks: seven applications, five sent or handed in on different days, two answers.
    await backstage(app, browser, async (p) => {
      await onboard(p);
      await addOffers(p, [...OFFERS, ...MORE_OFFERS]);
      const apps = await prepareAll(p);
      await connectMail(p);
      const ok: typeof apps = [];
      for (const x of apps) if (await approve(p, x.id)) ok.push(x);
      // The real helper's letters are sometimes refused (rules, length); three usable ones are the least for the scenes.
      expect(ok.length).toBeGreaterThanOrEqual(3);
      const [a, b, c, ...rest] = ok;
      const handedIn = rest.slice(0, 2);
      for (const x of [a!, b!, c!]) await send(p, x.id);
      for (const x of handedIn) await submitted(p, x.id);
      sentId = c!.id;
      await api(p, 'POST', `/api/applications/${a!.id}/status`, { status: 'rejected', date: new Date().toISOString().slice(0, 10) });
      await api(p, 'POST', `/api/applications/${b!.id}/status`, { status: 'interview', date: new Date().toISOString().slice(0, 10), note: 'Gespräch per Video' });
      await api(p, 'PUT', '/api/profile/nachweis', {
        audience: 'measure', personName: 'Max Mustermann',
        measure: { provider: 'Muster Bildung gGmbH', name: 'Weiterbildung Webentwicklung', entry: '2026-09-01', exit: '2027-02-28', advisor: 'Frau Beispiel' },
        office: null,
      });
      shift = { [a!.id]: 19, [b!.id]: 15, [c!.id]: 9 };
      handedIn.forEach((x, i) => { shift[x.id] = [6, 2][i]!; });
    });
    await app.restart(() => shiftHistory(app.dataDir, shift));

    check(await scene(app, browser, 'S08-Bewerbungen', async (p) => {
      await go(p, app, 'applications');
      await still(p, 'S08-liste');
      await glide(p, 500, 3000);
      await pause(p, 1500);
      const stats = p.getByRole('heading', { name: t('applications.stats.title') });
      await stats.scrollIntoViewIfNeeded();
      await pause(p, 2500);
      await still(p, 'S08-statistik');
      await go(p, app, `applications/${sentId}`);
      const history = p.getByRole('heading', { name: t('applications.history.title') });
      await history.scrollIntoViewIfNeeded();
      await point(p, history);
      await pause(p, 3000);
      await still(p, 'S08-verlauf');
    }));

    check(await scene(app, browser, 'S09-Nachweis', async (p) => {
      await go(p, app, 'applications');
      const button = p.getByRole('button', { name: new RegExp(`^${t('nachweis.export.button')}`) });
      await press(p, button);
      const dialog = p.getByRole('dialog');
      await expect(dialog.getByText(/Bewerbungen: \d+ · Seiten: \d+/)).toBeVisible({ timeout: 30_000 });
      await pause(p, 2500);
      await still(p, 'S09-nachweis-liste');
      await point(p, dialog.getByRole('button', { name: t('nachweis.export.save') }));
      await pause(p, 1500);
      // The Word file for the stills: built by the app, rendered page by page.
      const ids = (await api<{ applications: { id: string; submitted: unknown }[] }>(p, 'GET', '/api/applications')).applications.filter((x) => x.submitted).map((x) => x.id);
      const docx = await p.evaluate(async (applicationIds) => {
        const r = await fetch('/api/nachweis/build', { method: 'POST', headers: { 'content-type': 'application/json', 'x-bp-client': '1' }, body: JSON.stringify({ applicationIds }) });
        if (!r.ok) throw new Error(`build ${r.status}`);
        return Array.from(new Uint8Array(await r.arrayBuffer()));
      }, ids);
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-media-nachweis-'));
      try {
        const file = path.join(tmp, 'Bewerbungsnachweis.docx');
        fs.writeFileSync(file, Buffer.from(docx));
        execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'media-docx-to-png.ps1'), '-Docx', file, '-OutDir', tmp], { stdio: 'inherit' });
        const pages = fs.readdirSync(tmp).filter((f) => f.endsWith('.png')).sort();
        expect(pages.length).toBeGreaterThan(0);
        pages.forEach((f, i) => fs.copyFileSync(path.join(tmp, f), path.join(OUT.shots, `S09-nachweis-word-${i + 1}.png`)));
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }));

    // The questions are written off camera (half a minute of waiting is no scene).
    await backstage(app, browser, async (p) => {
      await go(p, app, `applications/${sentId}/interview`);
      await p.getByRole('button', { name: t('interview.create') }).click();
      await expect(p.getByTestId('question-card').first()).toBeVisible({ timeout: AI_WAIT });
    });

    check(await scene(app, browser, 'S10-Gespraech', async (p) => {
      await go(p, app, `applications/${sentId}/interview`);
      await still(p, 'S10-fragen');
      await glide(p, 400, 2500);
      await pause(p, 1000);
      await press(p, p.getByRole('button', { name: t('interview.continue') }));
      const field = p.getByRole('textbox', { name: t('interview.yourAnswer') });
      await expect(field).toBeVisible();
      await pause(p, 2500);
      await type(p, field, 'In meinem letzten Projekt habe ich für eine Zahnarztpraxis die Website mit WordPress neu gebaut. Ich habe mit der Praxis die Wünsche gesammelt, die Seite für Handys optimiert und eine Online-Terminbuchung eingebunden. Danach kamen deutlich mehr Anfragen über die Website.');
      await pause(p, 800);
      await press(p, p.getByRole('button', { name: t('interview.getFeedback') }));
      const better = p.getByRole('region', { name: t('interview.feedback.better') });
      await expect(better).toBeVisible({ timeout: AI_WAIT });
      await pause(p, 1500);
      await still(p, 'S10-rueckmeldung');
      await glide(p, 500, 3000);
      await pause(p, 3000);
    }));

    check(await scene(app, browser, 'S11-Sprachen', async (p) => {
      await go(p, app, 'vacancies');
      // By class: the label itself changes with the language.
      const select = p.locator('.lang-switch select').first();
      await point(p, select);
      for (const lang of ['uk', 'en', 'ru', 'pl', 'ro', 'de']) {
        await select.selectOption(lang);
        await pause(p, 1800);
        await still(p, `S11-${lang}`);
      }
    }));

    check(await scene(app, browser, 'S12-Sicherheit', async (p) => {
      await go(p, app, 'settings');
      await still(p, 'S12-einstellungen');
      await glide(p, 500, 2500);
      const backups = p.getByRole('heading', { name: t('settings.backupsTitle') });
      await backups.scrollIntoViewIfNeeded();
      await pause(p, 1200);
      await press(p, p.getByRole('button', { name: t('settings.backups.save') }));
      await expect(p.getByText(/Gespeichert: /)).toBeVisible({ timeout: 60_000 });
      await pause(p, 2500);
      await still(p, 'S12-sicherung');
    }));
    check(await scene(app, browser, 'S12-Datenschutz', async (p) => {
      await p.goto('https://robikovach.github.io/bewerbungs-pilot/privacy.html');
      await pause(p, 2000);
      await still(p, 'S12-datenschutz');
      await glide(p, 700, 4000);
      await pause(p, 1500);
      await glide(p, 700, 4000);
      await pause(p, 1500);
    }, { noApp: true }));

    check(await scene(app, browser, 'S13-Download', async (p) => {
      await p.goto('https://github.com/RobiKovach/bewerbungs-pilot/releases/latest');
      await pause(p, 2500);
      await still(p, 'S13-download');
      await glide(p, 500, 3000);
      await pause(p, 1500);
      await p.goto('https://robikovach.github.io/bewerbungs-pilot/de/anleitung.html');
      await pause(p, 2500);
      await still(p, 'S13-anleitung');
      await glide(p, 900, 5000);
      await pause(p, 1500);
    }, { noApp: true }));
  } finally {
    await app.stop();
  }
});
