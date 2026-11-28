import { z, type ZodType } from 'zod';
import { env } from '@/config/env';
import { joinPath, type AnyRoute, type RouteModule } from './http';

type JsonSchema = Record<string, unknown>;

function toSchema(schema: ZodType): JsonSchema {
  try {
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
    delete json.$schema;
    return json;
  } catch {
    return { type: 'object' };
  }
}

function parameters(def: AnyRoute): JsonSchema[] {
  const out: JsonSchema[] = [];
  for (const [location, schema] of [
    ['path', def.params],
    ['query', def.query],
  ] as const) {
    if (!schema) continue;
    const json = toSchema(schema);
    const props = (json.properties ?? {}) as Record<string, JsonSchema>;
    const required = new Set((json.required as string[] | undefined) ?? []);
    for (const [name, prop] of Object.entries(props)) {
      out.push({ name, in: location, required: location === 'path' || required.has(name), schema: prop });
    }
  }
  if (def.idempotency) {
    out.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: def.idempotency === 'required',
      description: 'Unique key per logical operation (e.g. a UUID). Retries with the same key and body replay the original response.',
      schema: { type: 'string', minLength: 8, maxLength: 128 },
    });
  }
  return out;
}

export function buildOpenApi(modules: RouteModule[]): JsonSchema {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const mod of modules) {
    for (const def of mod.routes) {
      const path = `/api/v1${joinPath(mod.prefix, def.path).replace(/:(\w+)/g, '{$1}')}`;
      const protectedRoute = def.auth === 'required' || def.permission || def.anyPermission || def.staffOnly;
      const permissionNote = def.permission
        ? `\n\n**Permission:** \`${[def.permission].flat().join('` + `')}\``
        : def.anyPermission
          ? `\n\n**Permission (any of):** \`${def.anyPermission.join('`, `')}\``
          : def.staffOnly
            ? '\n\n**Staff session required.**'
            : '';
      const status = String(def.status ?? 200);
      paths[path] ??= {};
      paths[path][def.method] = {
        tags: [mod.tag],
        summary: def.summary,
        description: `${def.description ?? ''}${permissionNote}`.trim() || undefined,
        operationId: `${def.method}${path.replace(/[{}]/g, '').replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string) => (c ? c.toUpperCase() : ''))}`,
        parameters: parameters(def),
        ...(def.body ? { requestBody: { required: true, content: { 'application/json': { schema: toSchema(def.body) } } } } : {}),
        ...(def.openapi?.requestBody ? { requestBody: def.openapi.requestBody } : {}),
        responses: {
          [status]: {
            description: 'Success',
            ...(def.openapi?.produces ? { content: Object.fromEntries(def.openapi.produces.map((p) => [p, { schema: { type: 'string', format: 'binary' } }])) } : {}),
          },
          '400': { $ref: '#/components/responses/Error' },
          ...(protectedRoute ? { '401': { $ref: '#/components/responses/Error' }, '403': { $ref: '#/components/responses/Error' } } : {}),
          '404': { $ref: '#/components/responses/Error' },
          '409': { $ref: '#/components/responses/Error' },
          '422': { $ref: '#/components/responses/Error' },
          '429': { $ref: '#/components/responses/Error' },
        },
        ...(protectedRoute ? { security: [{ bearerAuth: [] }] } : def.auth === 'optional' ? { security: [{}, { bearerAuth: [] }] } : {}),
      };
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Hotel Management System API',
      version: '1.0.0',
      description:
        'Reservation engine, payments, finance, content and channel management. Money is in integer paise; stay dates are YYYY-MM-DD in the hotel time zone. Errors use `{ error: { code, message, details, requestId } }`.',
    },
    servers: [{ url: env.API_PUBLIC_URL }],
    tags: modules.map((m) => ({ name: m.tag, description: m.description })).filter((t, i, a) => a.findIndex((x) => x.name === t.name) === i),
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      responses: {
        Error: {
          description: 'Error',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  error: {
                    type: 'object',
                    properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } },
                    required: ['code', 'message'],
                  },
                },
              },
            },
          },
        },
      },
    },
    paths,
  };
}
