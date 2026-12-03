import { test, expect, type Browser } from '@playwright/test';
import fs from 'node:fs';
import { startApp } from '../server';
import { pause, press, probe, scene, still, t } from './kit';

// S01 — the app opens: welcome screen, German chosen. Also the smoke test of the recording kit.
test('S01 Start', async ({ browser }: { browser: Browser }) => {
  const app = await startApp({ realAi: true, updateFeed: false });
  try {
    const mp4 = await scene(app, browser, 'S01-Start', async (p) => {
      await expect(p.getByRole('heading', { name: /Willkommen|Welcome|Ласкаво/ })).toBeVisible();
      // The pointer survives page loads.
      await p.reload();
      await p.reload();
      await expect(p.locator('#bp-pointer')).toHaveCount(1);
      await pause(p, 1500);
      const lang = p.locator('.welcome-lang select');
      await press(p, lang);
      await lang.selectOption('de');
      await expect(p.getByRole('heading', { name: t('onboarding.welcome.title') })).toBeVisible();
      await expect(p.getByText(/ist verfügbar/)).toHaveCount(0);
      await pause(p, 2500);
      await still(p, 'S01-willkommen');
    });
    expect(fs.existsSync(mp4)).toBe(true);
    const info = probe(mp4);
    expect(info).toMatchObject({ width: 1920, height: 1080, codec: 'h264', fps: '30/1', audio: false });
    expect(info.duration).toBeGreaterThanOrEqual(4);
  } finally {
    await app.stop();
  }
});
