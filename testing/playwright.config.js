import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'results/last-run.json' }]],
  use: {
    baseURL: process.env.COCKPIT_URL ?? 'http://localhost:4010',
    channel: process.env.PW_CHANNEL ?? 'chrome',
    headless: process.env.PW_HEADLESS === 'true',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    timezoneId: 'UTC',
  },
  outputDir: 'results/artifacts',
});
