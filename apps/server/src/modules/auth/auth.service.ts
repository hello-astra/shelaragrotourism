import crypto from 'node:crypto';
import { Types } from 'mongoose';
import type { AuthAudience, UserDTO } from '@hms/shared';
import { env } from '@/config/env';
import type { Actor } from '@/core/context';
import { DUMMY_PASSWORD_HASH, hashPassword, passwordNeedsRehash, randomToken, sha256, verifyPassword } from '@/core/crypto';
import { badRequest, conflict, forbidden, isDuplicateKeyError, unauthorized } from '@/core/errors';
import { logger } from '@/core/logger';
import { writeAudit } from '@/modules/audit/audit.service';
import { addToOutbox, dispatchSoon } from '@/modules/notifications/notifications.service';
import { resolveRoles } from '@/modules/users/role-cache';
import { User, type UserDoc } from '@/modules/users/user.model';
import { AuthSession, PasswordReset } from './auth.models';
import { signAccessToken } from './tokens';

/** Grace period in which a just-rotated refresh token is treated as a concurrent-tab race, not theft. */
const ROTATION_GRACE_MS = 10_000;

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: UserDTO;
}

export async function toUserDTO(user: Pick<UserDoc, '_id' | 'name' | 'email' | 'phone' | 'roles' | 'status' | 'lastLoginAt' | 'createdAt'>): Promise<UserDTO> {
  const { permissions, isStaff } = await resolveRoles(user.roles);
  return {
    _id: String(user._id),
    name: user.name,
    email: user.email,
    phone: user.phone,
    roles: user.roles,
    permissions,
    isStaff,
    status: user.status,
    lastLoginAt: user.lastLoginAt?.toISOString(),
    createdAt: user.createdAt.toISOString(),
  };
}

export function validatePasswordStrength(password: string, email?: string): void {
  if (password.length < 8) throw badRequest('WEAK_PASSWORD', 'Password must be at least 8 characters');
  if (password.length > 128) throw badRequest('WEAK_PASSWORD', 'Password must be at most 128 characters');
  if (email && password.toLowerCase() === email.toLowerCase()) throw badRequest('WEAK_PASSWORD', 'Password must not be your email address');
}

async function issueSession(user: UserDoc, audience: AuthAudience, meta: ClientMeta, familyId: string = crypto.randomUUID()): Promise<IssuedSession> {
  const refreshToken = randomToken(32);
  await AuthSession.create({
    userId: user._id,
    familyId,
    tokenHash: sha256(refreshToken),
    audience,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    ip: meta.ip,
    userAgent: meta.userAgent?.slice(0, 300),
  });
  return {
    accessToken: signAccessToken(String(user._id), familyId, audience),
    refreshToken,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    user: await toUserDTO(user),
  };
}

export async function register(input: { name: string; email: string; phone?: string; password: string }, meta: ClientMeta): Promise<IssuedSession> {
  validatePasswordStrength(input.password, input.email);
  try {
    const user = await User.create({
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone?.trim() || undefined,
      passwordHash: await hashPassword(input.password),
      roles: ['GUEST'],
    });
    return issueSession(user.toObject(), 'web', meta);
  } catch (err) {
    if (isDuplicateKeyError(err, 'email')) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
    throw err;
  }
}

export async function login(input: { email: string; password: string; audience: AuthAudience }, meta: ClientMeta): Promise<IssuedSession> {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() }).select('+passwordHash').lean();
  const ok = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!user || !ok) throw unauthorized('Incorrect email or password', 'INVALID_CREDENTIALS');
  if (user.status !== 'ACTIVE') throw forbidden('This account has been disabled', 'ACCOUNT_DISABLED');
  if (input.audience === 'admin') {
    const { isStaff } = await resolveRoles(user.roles);
    if (!isStaff) throw forbidden('This account does not have staff access', 'NOT_STAFF');
  }
  const update: Record<string, unknown> = { lastLoginAt: new Date() };
  if (passwordNeedsRehash(user.passwordHash)) update.passwordHash = await hashPassword(input.password);
  await User.updateOne({ _id: user._id }, { $set: update });
  await writeAudit({
    actor: { type: 'USER', userId: String(user._id), name: user.name, ip: meta.ip },
    action: 'auth.login',
    entityType: 'User',
    entityId: String(user._id),
    entityRef: user.email,
    summary: `Signed in to the ${input.audience === 'admin' ? 'admin dashboard' : 'website'}`,
  });
  return issueSession(user, input.audience, meta);
}

async function revokeFamily(familyId: string, reason: string): Promise<void> {
  await AuthSession.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } });
}

export async function refresh(refreshToken: string | undefined, audience: AuthAudience, meta: ClientMeta): Promise<IssuedSession> {
  if (!refreshToken) throw unauthorized('No session', 'NO_SESSION');
  const session = await AuthSession.findOne({ tokenHash: sha256(refreshToken) }).lean();
  if (!session || session.audience !== audience) throw unauthorized('Session not found', 'INVALID_REFRESH');
  if (session.revokedAt) throw unauthorized('Session has ended', 'SESSION_REVOKED');
  if (session.expiresAt < new Date()) throw unauthorized('Session expired', 'SESSION_EXPIRED');
  if (session.rotatedAt) {
    if (Date.now() - session.rotatedAt.getTime() < ROTATION_GRACE_MS) {
      throw unauthorized('Session was just refreshed in another tab', 'REFRESH_RACE');
    }
    // A rotated token presented again outside the grace window = likely theft. Kill the family.
    await revokeFamily(session.familyId, 'refresh token reuse detected');
    logger.warn({ userId: String(session.userId), familyId: session.familyId }, 'refresh token reuse detected');
    throw unauthorized('Session has ended, please sign in again', 'REFRESH_REUSED');
  }
  const user = await User.findById(session.userId).lean();
  if (!user || user.status !== 'ACTIVE') {
    await revokeFamily(session.familyId, 'account inactive');
    throw unauthorized('Account is not active', 'ACCOUNT_INACTIVE');
  }
  if (audience === 'admin' && !(await resolveRoles(user.roles)).isStaff) {
    await revokeFamily(session.familyId, 'staff access removed');
    throw forbidden('This account no longer has staff access', 'NOT_STAFF');
  }
  const rotated = await AuthSession.updateOne({ _id: session._id, rotatedAt: null, revokedAt: null }, { $set: { rotatedAt: new Date() } });
  if (rotated.modifiedCount !== 1) throw unauthorized('Session was just refreshed in another tab', 'REFRESH_RACE');
  return issueSession(user, audience, meta, session.familyId);
}

export async function logout(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;
  const session = await AuthSession.findOne({ tokenHash: sha256(refreshToken) }, { familyId: 1 }).lean();
  if (session) await revokeFamily(session.familyId, 'logout');
}

export async function revokeAllSessions(userId: string, reason: string): Promise<void> {
  await AuthSession.updateMany({ userId: new Types.ObjectId(userId), revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } });
}

export async function changePassword(actor: Actor, current: string, next: string, audience: AuthAudience, meta: ClientMeta): Promise<IssuedSession> {
  const user = await User.findById(actor.userId).select('+passwordHash').lean();
  if (!user || !(await verifyPassword(current, user.passwordHash))) throw badRequest('INVALID_PASSWORD', 'Current password is incorrect');
  validatePasswordStrength(next, user.email);
  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(next), passwordChangedAt: new Date() } });
  await revokeAllSessions(String(user._id), 'password changed');
  await writeAudit({ actor, action: 'auth.password_changed', entityType: 'User', entityId: String(user._id), entityRef: user.email, summary: 'Password changed' });
  return issueSession({ ...user, passwordChangedAt: new Date() }, audience, meta);
}

export async function forgotPassword(email: string, audience: AuthAudience): Promise<void> {
  const user = await User.findOne({ email: email.trim().toLowerCase(), status: 'ACTIVE' }).lean();
  if (!user) return; // Same response whether or not the account exists.
  const token = randomToken(32);
  await PasswordReset.create({ userId: user._id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 30 * 60_000) });
  const base = audience === 'admin' ? env.ADMIN_URL : env.WEB_URL;
  const ids = await addToOutbox(undefined, [
    {
      event: 'PASSWORD_RESET',
      channel: 'EMAIL',
      audience: 'GUEST',
      to: user.email,
      subject: 'Reset your password',
      body: `Hello ${user.name},\n\nUse this link within 30 minutes to choose a new password:\n${base}/reset-password?token=${token}\n\nIf you did not ask for this, you can ignore this email.`,
      dedupeKey: `PASSWORD_RESET:${sha256(token)}`,
    },
  ]);
  await dispatchSoon(ids);
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const reset = await PasswordReset.findOneAndUpdate(
    { tokenHash: sha256(token), usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!reset) throw badRequest('INVALID_RESET_TOKEN', 'This reset link is invalid or has expired');
  const user = await User.findById(reset.userId).lean();
  if (!user) throw badRequest('INVALID_RESET_TOKEN', 'This reset link is invalid or has expired');
  validatePasswordStrength(password, user.email);
  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } });
  await revokeAllSessions(String(user._id), 'password reset');
  await writeAudit({
    actor: { type: 'USER', userId: String(user._id), name: user.name },
    action: 'auth.password_reset',
    entityType: 'User',
    entityId: String(user._id),
    entityRef: user.email,
    summary: 'Password reset via email link',
  });
}

export async function currentUser(userId: string): Promise<UserDTO> {
  const user = await User.findById(userId).lean();
  if (!user) throw unauthorized();
  return toUserDTO(user);
}

export async function updateProfile(userId: string, patch: { name?: string; phone?: string | null }): Promise<UserDTO> {
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { ...(patch.name ? { name: patch.name.trim() } : {}), ...(patch.phone !== undefined ? { phone: patch.phone || undefined } : {}) } },
    { returnDocument: 'after' },
  ).lean();
  if (!user) throw unauthorized();
  return toUserDTO(user);
}
