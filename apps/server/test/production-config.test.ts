import { describe, expect, it } from 'vitest';
import { env, productionIssues } from '@/config/env';

const live = {
  ...env,
  COOKIE_SECURE: true,
  API_PUBLIC_URL: 'https://api.hotel.test',
  WEB_URL: 'https://www.hotel.test',
  ADMIN_URL: 'https://admin.hotel.test',
};

describe('production configuration', () => {
  it('accepts a complete live configuration', () => {
    expect(productionIssues(live, true)).toEqual([]);
  });

  it.each([
    ['COOKIE_SECURE', { COOKIE_SECURE: false }],
    ['WEB_URL', { WEB_URL: 'http://localhost:5174' }],
    ['JWT_ACCESS_SECRET', { JWT_ACCESS_SECRET: 'change-me-to-a-long-random-string-of-at-least-32-chars' }],
    ['ENCRYPTION_KEY', { ENCRYPTION_KEY: '0'.repeat(64) }],
  ])('rejects an unsafe %s', (key, override) => {
    const issues = productionIssues({ ...live, ...override }, true);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain(key);
  });

  it('requires the cron secret and an image store on Vercel', () => {
    const issues = productionIssues({ ...live, SERVERLESS: true }, true);
    expect(issues.map((i) => i.split(':')[0])).toEqual(['CRON_SECRET', 'BLOB_READ_WRITE_TOKEN']);
    expect(productionIssues({ ...live, SERVERLESS: true, CRON_SECRET: 'x'.repeat(32), BLOB_STORE_ID: 'store' }, true)).toEqual([]);
  });

  it('requires MONGODB_URI to be set explicitly', () => {
    expect(productionIssues(live, false)[0]).toContain('MONGODB_URI');
  });
});
