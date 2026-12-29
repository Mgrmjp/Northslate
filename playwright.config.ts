import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3100';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  use: { baseURL, trace: 'on-first-retry', timezoneId: 'Europe/Helsinki' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-360', use: { viewport: { width: 360, height: 780 } } },
  ],
  webServer: {
    command: 'NUXT_IGNORE_LOCK=1 NORTHSLATE_MODE=fixture pnpm dev --host 127.0.0.1 --port 3100',
    url: baseURL,
    reuseExistingServer: true,
  },
});
