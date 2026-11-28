import type { RequestHandler } from 'express';
import type { AuthenticatedActor } from '@/core/context';
import { unauthorized } from '@/core/errors';
import { verifyAccessToken } from '@/modules/auth/tokens';
import { resolveRoles } from '@/modules/users/role-cache';
import { User } from '@/modules/users/user.model';

export async function actorFromAccessToken(token: string, ip?: string): Promise<AuthenticatedActor> {
  const claims = verifyAccessToken(token);
  const user = await User.findById(claims.sub, { name: 1, email: 1, roles: 1, status: 1, passwordChangedAt: 1 }).lean();
  if (!user || user.status !== 'ACTIVE') throw unauthorized('Account is not active', 'ACCOUNT_INACTIVE');
  // Tokens issued before a password change are no longer valid.
  if (user.passwordChangedAt && claims.iat * 1000 < user.passwordChangedAt.getTime() - 1000) {
    throw unauthorized('Session expired, please sign in again', 'TOKEN_REVOKED');
  }
  const { permissions, isStaff } = await resolveRoles(user.roles);
  return {
    type: 'USER',
    userId: String(user._id),
    name: user.name,
    email: user.email,
    roles: user.roles,
    permissions,
    isStaff,
    audience: claims.aud,
    ip,
  };
}

/** Resolves the Bearer token (if any) into `res.locals.actor`. */
export function authenticate(mode: 'public' | 'optional' | 'required'): RequestHandler {
  return async (req, res, next) => {
    res.locals.actor = null;
    const header = req.headers.authorization;
    if (!header || mode === 'public') {
      if (mode === 'required') return next(unauthorized());
      return next();
    }
    if (!header.startsWith('Bearer ')) return next(unauthorized('Malformed Authorization header', 'INVALID_TOKEN'));
    try {
      res.locals.actor = await actorFromAccessToken(header.slice(7).trim(), req.ip);
      next();
    } catch (err) {
      next(err);
    }
  };
}
