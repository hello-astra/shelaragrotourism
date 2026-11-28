import { z } from 'zod';
import { BLOCK_REASONS, HOUSEKEEPING_STATUSES, ROOM_STATUSES } from '@hms/shared';
import { dateOnly, defineModule, idParams, money, objectId, route } from '@/core/http';
import { hotelToday } from '@/modules/settings/settings.service';
import * as rooms from './rooms.service';

export const imageSchema = z.object({
  url: z.string().trim().max(500).refine((u) => u.startsWith('/uploads/') || /^https:\/\//.test(u), 'Use an uploaded image or an https URL'),
  alt: z.string().trim().max(200).optional(),
  mediaId: objectId.optional(),
});

const categoryBody = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().max(80).optional(),
  shortDescription: z.string().trim().max(300).default(''),
  description: z.string().trim().max(5000).default(''),
  images: z.array(imageSchema).max(30).default([]),
  amenities: z.array(z.string().trim().min(1).max(60)).max(60).default([]),
  bedType: z.string().trim().max(60).optional(),
  sizeSqft: z.number().int().min(0).max(20000).optional(),
  view: z.string().trim().max(60).optional(),
  baseOccupancy: z.number().int().min(1).max(10),
  maxAdults: z.number().int().min(1).max(10),
  maxChildren: z.number().int().min(0).max(10).default(0),
  maxOccupancy: z.number().int().min(1).max(12),
  basePrice: money,
  weekendPrice: money.nullable().default(null),
  extraAdultPrice: money.default(0),
  extraChildPrice: money.default(0),
  isActive: z.boolean().default(true),
  featured: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});

export const roomRoutes = defineModule({
  prefix: 'admin/rooms',
  tag: 'Rooms',
  routes: [
    route({ method: 'get', path: '/categories', summary: 'List room categories with room counts', permission: 'rooms:read', handler: () => rooms.listCategories() }),
    route({
      method: 'post',
      path: '/categories',
      summary: 'Create a room category',
      permission: 'rooms:manage',
      body: categoryBody,
      status: 201,
      handler: ({ body, user }) => rooms.createCategory(body as rooms.CategoryInput, user),
    }),
    route({
      method: 'get',
      path: '/categories/:id',
      summary: 'Get a room category',
      permission: 'rooms:read',
      params: idParams,
      handler: ({ params }) => rooms.getCategory(params.id),
    }),
    route({
      method: 'patch',
      path: '/categories/:id',
      summary: 'Update a room category (content, occupancy, prices, photos)',
      permission: 'rooms:manage',
      params: idParams,
      body: categoryBody.partial(),
      handler: ({ params, body, user }) => rooms.updateCategory(params.id, body as Partial<rooms.CategoryInput>, user),
    }),
    route({
      method: 'delete',
      path: '/categories/:id',
      summary: 'Delete an unused room category',
      permission: 'rooms:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        await rooms.deleteCategory(params.id, user);
      },
    }),
    route({
      method: 'get',
      path: '/',
      summary: 'List rooms',
      permission: 'rooms:read',
      query: z.object({ categoryId: objectId.optional(), status: z.enum(ROOM_STATUSES).optional() }),
      handler: ({ query }) => rooms.listRooms(query),
    }),
    route({
      method: 'post',
      path: '/',
      summary: 'Add a room',
      permission: 'rooms:manage',
      body: z.object({
        number: z.string().trim().min(1).max(20),
        categoryId: objectId,
        floor: z.string().trim().max(20).optional(),
        status: z.enum(ROOM_STATUSES).default('ACTIVE'),
        notes: z.string().trim().max(500).optional(),
      }),
      status: 201,
      handler: ({ body, user }) => rooms.createRoom(body, user),
    }),
    route({
      method: 'patch',
      path: '/:id',
      summary: 'Update room number, floor or notes',
      permission: 'rooms:manage',
      params: idParams,
      body: z.object({ number: z.string().trim().min(1).max(20).optional(), floor: z.string().trim().max(20).optional(), notes: z.string().trim().max(500).optional() }),
      handler: ({ params, body, user }) => rooms.updateRoom(params.id, body, user),
    }),
    route({
      method: 'patch',
      path: '/:id/housekeeping',
      summary: 'Set housekeeping status',
      anyPermission: ['rooms:manage', 'bookings:status'],
      params: idParams,
      body: z.object({ housekeeping: z.enum(HOUSEKEEPING_STATUSES) }),
      handler: ({ params, body, user }) => rooms.setHousekeeping(params.id, body.housekeeping, user),
    }),
    route({
      method: 'post',
      path: '/:id/inventory',
      summary: 'Activate/deactivate a room or move it to another category',
      description: 'Refused while the room has upcoming allocations or if removing it would oversell any night.',
      permission: 'rooms:manage',
      params: idParams,
      body: z.object({ status: z.enum(ROOM_STATUSES).optional(), categoryId: objectId.optional() }),
      handler: ({ params, body, user }) => rooms.changeRoomInventory(params.id, body, user),
    }),
    route({
      method: 'delete',
      path: '/:id',
      summary: 'Delete a room that was never used',
      permission: 'rooms:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        await rooms.deleteRoom(params.id, user);
      },
    }),
    route({
      method: 'get',
      path: '/blocks',
      summary: 'List maintenance / owner-use blocks',
      permission: 'rooms:read',
      query: z.object({ status: z.enum(['ACTIVE', 'RELEASED']).optional(), roomId: objectId.optional(), from: dateOnly.optional(), to: dateOnly.optional() }),
      handler: ({ query }) => rooms.listBlocks(query),
    }),
    route({
      method: 'post',
      path: '/blocks',
      summary: 'Block a room for maintenance or personal use',
      permission: 'rooms:manage',
      body: z.object({ roomId: objectId, startDate: dateOnly, endDate: dateOnly, reason: z.enum(BLOCK_REASONS), note: z.string().trim().max(500).optional() }),
      status: 201,
      handler: ({ body, user }) => rooms.createBlock(body, user),
    }),
    route({
      method: 'post',
      path: '/blocks/:id/release',
      summary: 'End a block today (or remove it if it has not started)',
      permission: 'rooms:manage',
      params: idParams,
      handler: ({ params, user }) => rooms.releaseBlock(params.id, user),
    }),
    route({
      method: 'get',
      path: '/board',
      summary: 'Front-desk room board for a date',
      permission: 'rooms:read',
      query: z.object({ date: dateOnly.optional() }),
      handler: async ({ query }) => rooms.roomBoard(query.date ?? (await hotelToday())),
    }),
  ],
});
