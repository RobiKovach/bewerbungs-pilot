import { defineConfig } from '@playwright/test';

// Recordings for the presentation video (2026-12-03): `npm run media:presentation`. Not part of `npm run e2e` or CI.
// Writes MP4s and screenshots to BP_MEDIA_OUT (default Downloads\BewerbungsPilot-Praesentation).
export default defineConfig({
  testDir: './presentation',
  outputDir: '.out/presentation',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 1_800_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: { channel: 'msedge', actionTimeout: 30_000, navigationTimeout: 30_000 },
});
