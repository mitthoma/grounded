import { defineConfig, devices } from '@playwright/test';
import { PORTS, SCHEMAS, origin, scoped } from './e2e/database';

// End-to-end tests against the production build (`npm run build` first), on a
// real Postgres with pgvector named by E2E_DATABASE_URL. Three copies of the
// server run side by side: one with documents loaded, one whose database is
// empty, and one with no database at all.

const server = (name: keyof typeof PORTS, databaseUrl: string) => ({
  command: 'node .output/server/index.mjs',
  // Answers without touching the database, so the server counts as up before anything is loaded.
  url: `${origin(name)}/api/models`,
  env: { HOST: '127.0.0.1', PORT: String(PORTS[name]), NITRO_HOST: '127.0.0.1', NITRO_PORT: String(PORTS[name]), DATABASE_URL: databaseUrl },
  reuseExistingServer: !process.env.CI,
  timeout: 60_000,
  stdout: 'ignore' as const,
  stderr: 'pipe' as const,
});

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: origin('ready'),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The page on a phone. The API needs no second run.
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testIgnore: /api\.spec\.ts/ },
  ],
  webServer: [server('ready', scoped(SCHEMAS.ready)), server('empty', scoped(SCHEMAS.empty, { withPublic: false })), server('none', '')],
});
