import type { Request, Response } from 'express';
import { z } from 'zod';
import { AUTH_AUDIENCES, type AuthAudience } from '@hms/shared';
import { env } from '@/config/env';
import { badRequest } from '@/core/errors';
import { defineModule, route } from '@/core/http';
import * as auth from './auth.service';

const audience = z.enum(AUTH_AUDIENCES).default('web');
const email = z.string().trim().toLowerCase().email().max(200);
const password = z.string().min(1).max(128);

const cookieName = (aud: AuthAudience) => `hms_rt_${aud}`;

function setRefreshCookie(res: Response, aud: AuthAudience, token: string) {
  res.cookie(cookieName(aud), token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/api/v1/auth',
    domain: env.COOKIE_DOMAIN || undefined,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  });
}

function clearRefreshCookie(res: Response, aud: AuthAudience) {
  res.clearCookie(cookieName(aud), { path: '/api/v1/auth', domain: env.COOKIE_DOMAIN || undefined });
}

/** Cookie-authenticated endpoints require a custom header, which cross-site forms cannot send. */
function requireAjax(req: Request) {
  if (!req.header('X-Requested-With')) throw badRequest('MISSING_HEADER', 'X-Requested-With header is required');
}

const meta = (req: Request): auth.ClientMeta => ({ ip: req.ip, userAgent: req.header('user-agent') ?? undefined });

function respond(res: Response, aud: AuthAudience, session: auth.IssuedSession) {
  setRefreshCookie(res, aud, session.refreshToken);
  return { accessToken: session.accessToken, expiresIn: session.expiresIn, user: session.user };
}

export const authRoutes = defineModule({
  prefix: 'auth',
  tag: 'Auth',
  description: 'Registration, sign-in, refresh-token rotation and password management',
  routes: [
    route({
      method: 'post',
      path: '/register',
      summary: 'Register a guest account',
      rateLimit: 'auth',
      body: z.object({
        name: z.string().trim().min(2).max(120),
        email,
        phone: z.string().trim().regex(/^[+\d][\d\s-]{6,18}$/, 'Invalid phone number').optional(),
        password,
      }),
      status: 201,
      handler: async ({ body, req, res }) => respond(res, 'web', await auth.register(body, meta(req))),
    }),
    route({
      method: 'post',
      path: '/login',
      summary: 'Sign in (returns an access token and sets the refresh cookie)',
      rateLimit: 'auth',
      body: z.object({ email, password, audience }),
      handler: async ({ body, req, res }) => respond(res, body.audience, await auth.login(body, meta(req))),
    }),
    route({
      method: 'post',
      path: '/refresh',
      summary: 'Rotate the refresh token and issue a new access token',
      description: 'Reads the httpOnly refresh cookie. A reused (already rotated) token revokes the whole session family.',
      rateLimit: 'refresh',
      body: z.object({ audience }),
      handler: async ({ body, req, res }) => {
        requireAjax(req);
        try {
          return respond(res, body.audience, await auth.refresh(req.cookies?.[cookieName(body.audience)], body.audience, meta(req)));
        } catch (err) {
          if ((err as { code?: string }).code !== 'REFRESH_RACE') clearRefreshCookie(res, body.audience);
          throw err;
        }
      },
    }),
    route({
      method: 'post',
      path: '/logout',
      summary: 'End the current session family',
      body: z.object({ audience }),
      handler: async ({ body, req, res }) => {
        requireAjax(req);
        await auth.logout(req.cookies?.[cookieName(body.audience)]);
        clearRefreshCookie(res, body.audience);
      },
    }),
    route({
      method: 'get',
      path: '/me',
      summary: 'Current user with effective permissions',
      auth: 'required',
      handler: ({ user }) => auth.currentUser(user.userId),
    }),
    route({
      method: 'patch',
      path: '/me',
      summary: 'Update own profile',
      auth: 'required',
      body: z.object({ name: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().max(20).nullable().optional() }),
      handler: ({ user, body }) => auth.updateProfile(user.userId, body),
    }),
    route({
      method: 'post',
      path: '/change-password',
      summary: 'Change own password (signs out other sessions)',
      auth: 'required',
      rateLimit: 'auth',
      body: z.object({ currentPassword: password, newPassword: password, audience }),
      handler: async ({ user, body, req, res }) =>
        respond(res, body.audience, await auth.changePassword(user, body.currentPassword, body.newPassword, body.audience, meta(req))),
    }),
    route({
      method: 'post',
      path: '/forgot-password',
      summary: 'Email a password reset link (always returns 204)',
      rateLimit: 'sensitive',
      body: z.object({ email, audience }),
      handler: async ({ body }) => {
        await auth.forgotPassword(body.email, body.audience);
      },
    }),
    route({
      method: 'post',
      path: '/reset-password',
      summary: 'Set a new password with a reset token',
      rateLimit: 'auth',
      body: z.object({ token: z.string().min(20).max(200), password }),
      handler: async ({ body }) => {
        await auth.resetPassword(body.token, body.password);
      },
    }),
  ],
});
