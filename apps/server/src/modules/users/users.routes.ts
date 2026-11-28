import { z } from 'zod';
import { PERMISSION_GROUPS } from '@hms/shared';
import { boolQuery, defineModule, idParams, pagination, route } from '@/core/http';
import * as users from './users.service';

const roleKeys = z.array(z.string().trim().toUpperCase()).min(1).max(10);

export const userRoutes = defineModule({
  prefix: 'admin',
  tag: 'Users & roles',
  routes: [
    route({
      method: 'get',
      path: '/users',
      summary: 'List users',
      permission: 'users:manage',
      query: z.object({ q: z.string().max(100).optional(), role: z.string().optional(), status: z.enum(['ACTIVE', 'DISABLED']).optional(), staff: boolQuery.optional(), ...pagination }),
      handler: ({ query }) => users.listUsers(query),
    }),
    route({
      method: 'post',
      path: '/users',
      summary: 'Create a user (staff or guest)',
      permission: 'users:manage',
      body: z.object({
        name: z.string().trim().min(2).max(120),
        email: z.string().trim().toLowerCase().email(),
        phone: z.string().trim().max(20).optional(),
        password: z.string().min(8).max(128),
        roles: roleKeys,
      }),
      status: 201,
      handler: ({ body, user }) => users.createUser(body, user),
    }),
    route({
      method: 'patch',
      path: '/users/:id',
      summary: 'Update a user (name, phone, roles, status)',
      permission: 'users:manage',
      params: idParams,
      body: z.object({
        name: z.string().trim().min(2).max(120).optional(),
        phone: z.string().trim().max(20).nullable().optional(),
        roles: roleKeys.optional(),
        status: z.enum(['ACTIVE', 'DISABLED']).optional(),
      }),
      handler: ({ params, body, user }) => users.updateUser(params.id, body, user),
    }),
    route({
      method: 'post',
      path: '/users/:id/reset-password',
      summary: 'Set a new password for a user (signs them out everywhere)',
      permission: 'users:manage',
      params: idParams,
      body: z.object({ password: z.string().min(8).max(128) }),
      handler: async ({ params, body, user }) => {
        await users.adminResetPassword(params.id, body.password, user);
      },
    }),
    route({
      method: 'get',
      path: '/roles',
      summary: 'List roles with user counts',
      anyPermission: ['roles:manage', 'users:manage'],
      handler: () => users.listRoles(),
    }),
    route({
      method: 'get',
      path: '/permissions',
      summary: 'Permission catalogue',
      staffOnly: true,
      handler: () => PERMISSION_GROUPS,
    }),
    route({
      method: 'post',
      path: '/roles',
      summary: 'Create a staff role',
      permission: 'roles:manage',
      body: z.object({
        key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,40}$/, 'Use letters, digits and underscores'),
        name: z.string().trim().min(2).max(80),
        description: z.string().trim().max(300).optional(),
        permissions: z.array(z.string()).max(100),
        isStaff: z.boolean().default(true),
      }),
      status: 201,
      handler: ({ body, user }) => users.createRole(body, user),
    }),
    route({
      method: 'patch',
      path: '/roles/:id',
      summary: 'Update a role',
      permission: 'roles:manage',
      params: idParams,
      body: z.object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(300).optional(),
        permissions: z.array(z.string()).max(100).optional(),
        isStaff: z.boolean().optional(),
      }),
      handler: ({ params, body, user }) => users.updateRole(params.id, body, user),
    }),
    route({
      method: 'delete',
      path: '/roles/:id',
      summary: 'Delete an unused custom role',
      permission: 'roles:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        await users.deleteRole(params.id, user);
      },
    }),
  ],
});
