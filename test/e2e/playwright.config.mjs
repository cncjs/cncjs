import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './scenarios',
  outputDir: process.env.E2E_OUTPUT_DIR,
  timeout: 30000,
  workers: 1,
  use: {
    browserName: 'chromium',
    launchOptions: process.env.E2E_CHROMIUM_EXECUTABLE ? { executablePath: process.env.E2E_CHROMIUM_EXECUTABLE } : {},
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
  },
});
