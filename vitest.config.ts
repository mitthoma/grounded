import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

// Unit tests. The engine and the server routes run in Node against a real
// Postgres: PGlite (Postgres inside this process, with pgvector) on a laptop,
// or the server named by TEST_DATABASE_URL in CI. The page runs in happy-dom.
// End-to-end tests are Playwright's, in e2e/.

const realServer = Boolean(process.env.TEST_DATABASE_URL);

export default defineConfig({
  test: {
    // The in-process Postgres takes a moment to start.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // On a real server every file makes its own schema in one database. One file at a time keeps them from racing on `create extension`.
    fileParallelism: !realServer,
    // Separate processes, so a test may change the working folder or the process's arguments.
    pool: 'forks',
    coverage: {
      provider: 'v8',
      include: ['engine/**/*.ts', 'server/**/*.ts', 'scripts/**/*.ts', 'app/**/*.vue'],
      reporter: ['text', 'html', 'json-summary', 'lcov'],
    },
    projects: [
      {
        extends: true,
        test: { name: 'engine', include: ['test/**/*.test.ts'], exclude: ['test/app/**'], environment: 'node' },
      },
      {
        extends: true,
        plugins: [vue()],
        test: { name: 'page', include: ['test/app/**/*.test.ts'], environment: 'happy-dom' },
      },
    ],
  },
});
