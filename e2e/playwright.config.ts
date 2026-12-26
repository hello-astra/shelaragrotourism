import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { E2E } from './helpers';

/*
 * Browser end-to-end tests. Starts an isolated stack on its own ports, so it can run
 * next to `npm run dev`:
 *   API :4100  — freshly seeded `hms_e2e` database, in-process job queue
 *   admin :5273, website :5274 — Vite dev servers proxying to that API
 * Needs the local MongoDB replica set (`npm run db:start`) or E2E_MONGODB_URI.
 */

/**
 * Starts an app's Vite dev server with plain `node` (no npx/npm wrapper process, so
 * Playwright's shutdown reaches the real server on Windows). Vite is resolved from the
 * app's own directory, wherever npm placed it (hoisted to the root or nested).
 */
function viteCommand(app: 'admin' | 'web', port: number) {
  const appPackage = fileURLToPath(new URL(`../apps/${app}/package.json`, import.meta.url));
  const viteBin = path.join(path.dirname(createRequire(appPackage).resolve('vite/package.json')), 'bin', 'vite.js');
  return `node ${JSON.stringify(viteBin)} --port ${port} --strictPort`;
}
// E2E_REUSE=1 runs against a stack you started yourself (faster when iterating on specs).
const reuse = process.env.E2E_REUSE === '1';
const mongo = process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/hms_e2e?replicaSet=rs0';

const serverEnv: Record<string, string> = {
  NODE_ENV: 'development',
  // Ignore the developer's apps/server/.env so the suite never touches their database or Redis.
  DOTENV_CONFIG_PATH: '.env.e2e-not-used',
  PORT: String(E2E.apiPort),
  API_PUBLIC_URL: E2E.apiOrigin,
  WEB_URL: E2E.web,
  ADMIN_URL: E2E.admin,
  MONGODB_URI: mongo,
  QUEUE_DRIVER: 'inline',
  RUN_WORKERS_IN_API: 'true',
  JWT_ACCESS_SECRET: 'e2e-only-secret-e2e-only-secret-e2e-only-secret',
  ENCRYPTION_KEY: 'ab'.repeat(32),
  PASSWORD_HASH_COST: '10',
  UPLOAD_DIR: '.e2e-uploads',
  LOG_LEVEL: 'warn',
};

export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  // The specs share one seeded database and run in order.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    channel: process.env.PW_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'admin', testMatch: /admin[\\/].*\.spec\.ts/, use: { baseURL: E2E.admin } },
    { name: 'web', testMatch: /web[\\/].*\.spec\.ts/, use: { baseURL: E2E.web }, dependencies: ['admin'] },
  ],
  webServer: [
    {
      command: 'node --import tsx test/fixtures/demo/seed.ts && node --import tsx src/index.ts',
      cwd: '../apps/server',
      url: `${E2E.apiOrigin}/health`,
      env: serverEnv,
      timeout: 300_000,
      reuseExistingServer: reuse,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: viteCommand('admin', E2E.adminPort),
      cwd: '../apps/admin',
      url: E2E.admin,
      env: { API_PROXY_TARGET: E2E.apiOrigin },
      timeout: 120_000,
      reuseExistingServer: reuse,
    },
    {
      command: viteCommand('web', E2E.webPort),
      cwd: '../apps/web',
      url: E2E.web,
      env: { API_PROXY_TARGET: E2E.apiOrigin },
      timeout: 120_000,
      reuseExistingServer: reuse,
    },
  ],
});
