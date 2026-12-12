import { defineConfig } from '@playwright/test';

// UI fixtures only: no database, worker or external application is contacted.
export default defineConfig({
  testDir: './review-ui', workers: 1,
  use: { baseURL: 'http://127.0.0.1:4402', browserName: 'chromium' },
  webServer: {
    command: 'npm exec --workspace=@openg7/admin-web -- ng serve --host 127.0.0.1 --port 4402',
    url: 'http://127.0.0.1:4402', reuseExistingServer: false, timeout: 60000,
  },
});
