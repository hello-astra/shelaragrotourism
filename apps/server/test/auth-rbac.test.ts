import { describe, expect, it } from 'vitest';
import { AuthSession } from '@/modules/auth/auth.models';
import { api, guestToken, staffToken } from './helpers';

function refreshCookie(res: { headers: Record<string, unknown> }, audience = 'admin'): string {
  const cookies = (res.headers['set-cookie'] as string[] | undefined) ?? [];
  const cookie = cookies.find((c) => c.startsWith(`hms_rt_${audience}=`));
  if (!cookie) throw new Error('no refresh cookie');
  return cookie.split(';')[0];
}

describe('authentication', () => {
  it('registers, signs in and returns the current user with permissions', async () => {
    const guest = await guestToken();
    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${guest.token}`).expect(200);
    expect(me.body).toMatchObject({ email: guest.email, roles: ['GUEST'], isStaff: false, permissions: [] });
    const dup = await api().post('/api/v1/auth/register').send({ name: 'Again', email: guest.email, password: 'Password!123' }).expect(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');
    const wrong = await api().post('/api/v1/auth/login').send({ email: guest.email, password: 'wrong-password', audience: 'web' }).expect(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const notStaff = await api().post('/api/v1/auth/login').send({ email: guest.email, password: 'Password!123', audience: 'admin' }).expect(403);
    expect(notStaff.body.error.code).toBe('NOT_STAFF');
  });

  it('rotates refresh tokens and revokes the family when an old token is replayed', async () => {
    const email = `rot-${Date.now()}@test.local`;
    await staffToken({ email });
    const login = await api().post('/api/v1/auth/login').send({ email, password: 'Password!123', audience: 'admin' }).expect(200);
    const first = refreshCookie(login);

    await api().post('/api/v1/auth/refresh').send({ audience: 'admin' }).set('Cookie', first).expect(400); // missing X-Requested-With
    const rotated = await api().post('/api/v1/auth/refresh').set('Cookie', first).set('X-Requested-With', 'test').send({ audience: 'admin' }).expect(200);
    const second = refreshCookie(rotated);
    expect(second).not.toBe(first);

    // Replay inside the grace window is treated as a multi-tab race (no revocation)...
    const race = await api().post('/api/v1/auth/refresh').set('Cookie', first).set('X-Requested-With', 'test').send({ audience: 'admin' }).expect(401);
    expect(race.body.error.code).toBe('REFRESH_RACE');
    // ...but after it, a replay means theft: the whole family is revoked.
    await AuthSession.updateMany({ rotatedAt: { $ne: null } }, { $set: { rotatedAt: new Date(Date.now() - 60_000) } });
    const reused = await api().post('/api/v1/auth/refresh').set('Cookie', first).set('X-Requested-With', 'test').send({ audience: 'admin' }).expect(401);
    expect(reused.body.error.code).toBe('REFRESH_REUSED');
    const revoked = await api().post('/api/v1/auth/refresh').set('Cookie', second).set('X-Requested-With', 'test').send({ audience: 'admin' }).expect(401);
    expect(revoked.body.error.code).toBe('SESSION_REVOKED');
  });

  it('signs out and rejects access tokens issued before a password change', async () => {
    const email = `pw-${Date.now()}@test.local`;
    const { token } = await staffToken({ email });
    await new Promise((r) => setTimeout(r, 1100));
    const changed = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'Password!123', newPassword: 'NewPassword!456', audience: 'admin' })
      .expect(200);
    const stale = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    expect(stale.body.error.code).toBe('TOKEN_REVOKED');
    await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${changed.body.accessToken}`).expect(200);
  });
});

describe('role-based access control', () => {
  it('enforces permissions on the server, not just in the UI', async () => {
    const guest = await guestToken();
    const forGuest = await api().get('/api/v1/admin/bookings').set('Authorization', `Bearer ${guest.token}`).expect(403);
    expect(forGuest.body.error.code).toBe('FORBIDDEN');
    await api().get('/api/v1/admin/bookings').expect(401);

    const admin = await staffToken();
    const role = await api()
      .post('/api/v1/admin/roles')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ key: 'RECEPTIONIST', name: 'Receptionist', permissions: ['bookings:read', 'bookings:status'] })
      .expect(201);
    expect(role.body.key).toBe('RECEPTIONIST');

    const receptionist = await staffToken({ roles: ['RECEPTIONIST'] });
    await api().get('/api/v1/admin/bookings').set('Authorization', `Bearer ${receptionist.token}`).expect(200);
    await api().get('/api/v1/admin/finance/register').set('Authorization', `Bearer ${receptionist.token}`).expect(403);
    await api().post('/api/v1/admin/roles').set('Authorization', `Bearer ${receptionist.token}`).send({ key: 'X', name: 'X', permissions: [] }).expect(403);

    const wildcard = await api()
      .post('/api/v1/admin/roles')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ key: 'SUPER', name: 'Super', permissions: ['*'] })
      .expect(400);
    expect(wildcard.body.error.code).toBe('INVALID_PERMISSION');
  });

  it('does not accept a staff member’s website session on admin endpoints', async () => {
    const email = `aud-${Date.now()}@test.local`;
    await staffToken({ email });
    const web = await api().post('/api/v1/auth/login').send({ email, password: 'Password!123', audience: 'web' }).expect(200);
    await api().get('/api/v1/admin/bookings').set('Authorization', `Bearer ${web.body.accessToken}`).expect(403);
  });

  it('keeps at least one active administrator', async () => {
    const admin = await staffToken();
    const users = await api().get('/api/v1/admin/users').query({ role: 'ADMIN', pageSize: 200 }).set('Authorization', `Bearer ${admin.token}`).expect(200);
    expect(users.body.total).toBeGreaterThan(0);
    const self = await api().patch(`/api/v1/admin/users/${admin.userId}`).set('Authorization', `Bearer ${admin.token}`).send({ status: 'DISABLED' }).expect(422);
    expect(['SELF_DISABLE', 'LAST_ADMIN']).toContain(self.body.error.code);
  });
});
