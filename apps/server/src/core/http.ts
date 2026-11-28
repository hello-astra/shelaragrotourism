import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import { z, type ZodType } from 'zod';
import { hasAnyPermission, hasPermission, type Permission } from '@hms/shared';
import { authenticate } from '@/middleware/auth';
import { rateLimit, type RateLimitClass } from '@/middleware/rate-limit';
import { runIdempotent } from '@/middleware/idempotency';
import { hashJson } from './crypto';
import type { AuthenticatedActor } from './context';
import { AppError, badRequest, forbidden, unauthorized } from './errors';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';
export type AuthMode = 'public' | 'optional' | 'required';

type Schema = ZodType | undefined;
type Out<S> = S extends ZodType ? z.output<S> : undefined;

export interface HandlerContext<B, Q, P> {
  req: Request;
  res: Response;
  body: B;
  query: Q;
  params: P;
  /** Authenticated user, or null on public routes. */
  actor: AuthenticatedActor | null;
  /** Authenticated user; throws 401 when absent. Use on protected routes. */
  readonly user: AuthenticatedActor;
  ip: string;
  requestId: string;
}

export interface RouteDef<TB extends Schema, TQ extends Schema, TP extends Schema> {
  method: HttpMethod;
  path: string;
  summary: string;
  description?: string;
  /** Default: 'required' when a permission or staffOnly is set, otherwise 'public'. */
  auth?: AuthMode;
  /** Staff permission(s) required (all of them). Implies an admin-audience staff token. */
  permission?: Permission | Permission[];
  /** Alternative to `permission`: holding any one of these is enough. */
  anyPermission?: Permission[];
  /** Require a staff token without a specific permission. */
  staffOnly?: boolean;
  body?: TB;
  query?: TQ;
  params?: TP;
  idempotency?: 'required' | 'optional';
  rateLimit?: RateLimitClass;
  status?: number;
  middleware?: RequestHandler[];
  openapi?: { requestBody?: Record<string, unknown>; produces?: string[] };
  handler: (ctx: HandlerContext<Out<TB>, Out<TQ>, Out<TP>>) => unknown | Promise<unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRoute = RouteDef<any, any, any>;

export function route<TB extends Schema = undefined, TQ extends Schema = undefined, TP extends Schema = undefined>(
  def: RouteDef<TB, TQ, TP>,
): AnyRoute {
  return def as AnyRoute;
}

export interface RouteModule {
  prefix: string;
  tag: string;
  description?: string;
  routes: AnyRoute[];
}

export function defineModule(mod: RouteModule): RouteModule {
  return mod;
}

export function joinPath(prefix: string, path: string): string {
  const joined = `/${prefix}/${path}`.replace(/\/+/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

function isStaffRoute(def: AnyRoute): boolean {
  return Boolean(def.permission || def.anyPermission?.length || def.staffOnly);
}

function resolveAuthMode(def: AnyRoute): AuthMode {
  return def.auth ?? (isStaffRoute(def) ? 'required' : 'public');
}

function authorize(def: AnyRoute): RequestHandler {
  return (_req, res, next) => {
    const actor = res.locals.actor as AuthenticatedActor | null;
    if (!actor) return next(unauthorized());
    if (!actor.isStaff || actor.audience !== 'admin') {
      return next(forbidden('This action requires a staff session'));
    }
    if (def.permission && !hasPermission(actor.permissions, def.permission)) {
      return next(forbidden());
    }
    if (def.anyPermission?.length && !hasAnyPermission(actor.permissions, def.anyPermission)) {
      return next(forbidden());
    }
    next();
  };
}

function formatZodIssues(error: z.ZodError, location: string) {
  return error.issues.map((i) => ({
    location,
    path: i.path.join('.'),
    message: i.message,
    code: i.code,
  }));
}

function validate(def: AnyRoute): RequestHandler {
  return (req, res, next) => {
    const valid: { body?: unknown; query?: unknown; params?: unknown } = {};
    const issues: ReturnType<typeof formatZodIssues> = [];
    const parts: ['body' | 'query' | 'params', ZodType | undefined, unknown][] = [
      ['params', def.params, req.params],
      ['query', def.query, req.query],
      ['body', def.body, req.body ?? {}],
    ];
    for (const [key, schema, input] of parts) {
      if (!schema) continue;
      const result = schema.safeParse(input);
      if (result.success) valid[key] = result.data;
      else issues.push(...formatZodIssues(result.error, key));
    }
    if (issues.length) {
      return next(badRequest('VALIDATION_ERROR', issues[0].message ? `Invalid request: ${issues[0].path || issues[0].location} — ${issues[0].message}` : 'Invalid request', issues));
    }
    res.locals.valid = valid;
    next();
  };
}

function handle(def: AnyRoute, fullPath: string): RequestHandler {
  return async (req, res) => {
    const valid = (res.locals.valid ?? {}) as { body?: unknown; query?: unknown; params?: unknown };
    const actor = (res.locals.actor ?? null) as AuthenticatedActor | null;
    const ctx: HandlerContext<unknown, unknown, unknown> = {
      req,
      res,
      body: valid.body,
      query: valid.query,
      params: valid.params,
      actor,
      get user() {
        if (!actor) throw unauthorized();
        return actor;
      },
      ip: req.ip ?? '',
      requestId: String(res.locals.requestId ?? ''),
    };

    const execute = async () => {
      const result = await def.handler(ctx);
      return { status: def.status ?? (result === undefined ? 204 : 200), body: result };
    };

    let outcome: { status: number; body: unknown; replayed?: boolean };
    if (def.idempotency) {
      const key = req.header('Idempotency-Key') ?? undefined;
      outcome = await runIdempotent(
        {
          key,
          mode: def.idempotency,
          scope: `${actor?.userId ?? 'anon'}:${def.method.toUpperCase()} ${fullPath}`,
          requestHash: hashJson({ params: valid.params ?? null, body: valid.body ?? null }),
        },
        execute,
      );
      if (outcome.replayed) res.setHeader('Idempotent-Replayed', 'true');
    } else {
      outcome = await execute();
    }

    if (res.headersSent) return;
    if (outcome.status === 204 || outcome.body === undefined) {
      res.status(outcome.status === 200 ? 204 : outcome.status).end();
      return;
    }
    res.status(outcome.status).json(outcome.body);
  };
}

export function buildApiRouter(modules: RouteModule[]): Router {
  const router = express.Router();
  for (const mod of modules) {
    for (const def of mod.routes) {
      const fullPath = joinPath(mod.prefix, def.path);
      const authMode = resolveAuthMode(def);
      // Authenticate first so authenticated traffic is rate-limited per user rather than per (shared) IP.
      const chain: RequestHandler[] = [authenticate(authMode), rateLimit(def.rateLimit ?? 'default')];
      if (isStaffRoute(def)) chain.push(authorize(def));
      if (def.middleware) chain.push(...def.middleware);
      chain.push(validate(def), handle(def, fullPath));
      router[def.method](fullPath, ...chain);
    }
  }
  return router;
}

/* ───────── Common schema helpers ───────── */

export const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
export const idParams = z.object({ id: objectId });
export const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Invalid date');
export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');
export const money = z.number().int('Amounts are integers in paise').min(0);
export const boolQuery = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');
export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
};
/** Accepts `a,b` or repeated query params and returns a string array. */
export const csvList = <T extends z.ZodType<string, string>>(item: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(item));

export function isHttpError(err: unknown): err is AppError {
  return err instanceof AppError;
}
