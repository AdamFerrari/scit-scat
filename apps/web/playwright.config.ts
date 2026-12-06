import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run the real server and the Vite dev server on their own ports.
const SERVER_PORT = 3100;
const WEB_PORT = 5180;
const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://scitscat:scitscat@localhost:5432/scitscat_test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    // The narrowest screen we support (360px wide).
    { name: 'small-phone', use: { ...devices['Galaxy S8'] } },
  ],
  webServer: [
    {
      // Start from an empty, up-to-date test database.
      command: 'node src/test/reset-cli.ts && node src/index.ts',
      cwd: '../server',
      env: {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: String(SERVER_PORT),
        DATABASE_URL,
        DEV_LOGIN: 'true',
        PUBLIC_URL: `http://localhost:${WEB_PORT}`,
        AUTO_DEAL_MS: '600000',
      },
      url: `http://127.0.0.1:${SERVER_PORT}/healthz`,
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite --port ${WEB_PORT} --strictPort`,
      env: { API_URL: `http://127.0.0.1:${SERVER_PORT}` },
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
    },
  ],
});
