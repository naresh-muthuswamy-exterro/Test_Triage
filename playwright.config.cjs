const { defineConfig, devices } = require('@playwright/test')

const BASE_URL = process.env.PW_BASE_URL || 'http://127.0.0.1:8000'

module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 20 * 60 * 1000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'always', outputFolder: './playwright-report' }],
  ],
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
})
