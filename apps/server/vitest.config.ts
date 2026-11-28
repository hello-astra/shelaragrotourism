import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    pool: 'forks',
    // Each file gets its own database; files run one after another so the
    // concurrency tests measure contention inside a file, not across files.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123456',
      ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      PASSWORD_HASH_COST: '10',
      QUEUE_DRIVER: 'inline',
      REDIS_URL: '',
      RUN_WORKERS_IN_API: 'false',
      UPLOAD_DIR: '.test-uploads',
      LOG_LEVEL: 'silent',
    },
  },
});
