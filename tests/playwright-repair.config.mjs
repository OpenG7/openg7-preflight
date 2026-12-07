import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './browser', testMatch: 'repair.spec.ts', workers: 1, retries: 0,
  use: { baseURL: 'http://127.0.0.1:4387', browserName: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'node tests/repair-ui-server.mjs', cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), url: 'http://127.0.0.1:4387', reuseExistingServer: false },
  outputDir: '../test-results/repair', reporter: 'list',
});
