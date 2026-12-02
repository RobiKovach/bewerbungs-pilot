import { defineConfig } from '@playwright/test';

// Screenshots for the German guide (0.18.0): `npm run screenshots:guide`. Not part of `npm run e2e`.
export default defineConfig({
  testDir: './guide',
  outputDir: '.out/guide',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 600_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { channel: 'msedge', actionTimeout: 20_000, navigationTimeout: 20_000 },
});
