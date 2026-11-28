import jwt from 'jsonwebtoken';
import { env } from '@/config/env';
import { unauthorized } from '@/core/errors';

const ISSUER = 'hms-api';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  aud: 'web' | 'admin';
  typ: 'access';
  iat: number;
  exp: number;
}

export function signAccessToken(userId: string, familyId: string, audience: 'web' | 'admin'): string {
  return jwt.sign({ sid: familyId, typ: 'access' }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    audience,
    issuer: ISSUER,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    algorithm: 'HS256',
  });
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: ISSUER,
      algorithms: ['HS256'],
      audience: ['web', 'admin'],
    }) as AccessTokenClaims;
    if (claims.typ !== 'access') throw new Error('wrong token type');
    return claims;
  } catch (err) {
    const expired = err instanceof jwt.TokenExpiredError;
    throw unauthorized(expired ? 'Access token expired' : 'Invalid access token', expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN');
  }
}

/* Short-lived purpose tokens: website content preview, guest booking access, verified phone number. */

type PurposeClaims =
  | { typ: 'preview'; sub: string }
  | { typ: 'booking'; sub: string; ref: string }
  /** `sub` is the phone key (last 10 digits) proven by a one-time code. */
  | { typ: 'phone'; sub: string };

export function signPurposeToken(claims: PurposeClaims, ttlSeconds: number): string {
  return jwt.sign(claims, env.JWT_ACCESS_SECRET, { issuer: ISSUER, audience: claims.typ, expiresIn: ttlSeconds, algorithm: 'HS256' });
}

export function verifyPurposeToken<T extends PurposeClaims['typ']>(token: string, typ: T): Extract<PurposeClaims, { typ: T }> {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, { issuer: ISSUER, audience: typ, algorithms: ['HS256'] }) as PurposeClaims;
    if (claims.typ !== typ) throw new Error('wrong token type');
    return claims as Extract<PurposeClaims, { typ: T }>;
  } catch {
    throw unauthorized('Invalid or expired token', 'INVALID_TOKEN');
  }
}
