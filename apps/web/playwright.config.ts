import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run the real server against the test database. By default the web app comes
// from the Vite dev server (with its proxy). With E2E_BUILT=1 the server serves the production
// build itself, as in production: one origin, the real security headers and CSP.
const BUILT = process.env.E2E_BUILT === '1';
const SERVER_PORT = 3100;
const WEB_PORT = 5180;
const BASE_URL = BUILT ? `http://localhost:${SERVER_PORT}` : `http://localhost:${WEB_PORT}`;
const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://scitscat:scitscat@localhost:5432/scitscat_test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    // The narrowest screen we support (360px wide).
    { name: 'small-phone', use: { ...devices['Galaxy S8'] } },
  ],
  webServer: [
    {
      // Starts from an empty, up-to-date test database, with a fixed shuffle.
      command: 'node src/test/serve-cli.ts',
      cwd: '../server',
      env: {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: String(SERVER_PORT),
        DATABASE_URL,
        DEV_LOGIN: 'true',
        PUBLIC_URL: BASE_URL,
        AUTO_DEAL_MS: '600000',
        BOT_TURN_MS: '300',
        BOT_DEAL_MS: '1500',
        // Every test browser signs in from 127.0.0.1.
        RATE_LIMIT_LOGIN: '1000',
        RATE_LIMIT_SOCKETS: '1000',
        RATE_LIMIT_HTTP: '10000',
        ...(BUILT ? { WEB_DIST: new URL('./dist', import.meta.url).pathname } : {}),
      },
      url: `http://127.0.0.1:${SERVER_PORT}/healthz`,
      reuseExistingServer: false,
    },
    ...(BUILT
      ? []
      : [
          {
            command: `pnpm exec vite --port ${WEB_PORT} --strictPort`,
            env: { API_URL: `http://127.0.0.1:${SERVER_PORT}` },
            url: `http://localhost:${WEB_PORT}`,
            reuseExistingServer: false,
          },
        ]),
  ],
});
