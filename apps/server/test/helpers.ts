import crypto from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { addDays, todayInTimeZone, type DateOnly } from '@hms/shared';
import { createApp } from '@/app';
import type { Actor } from '@/core/context';
import { hashPassword } from '@/core/crypto';
import { createBooking, type CreateBookingInput } from '@/modules/bookings/booking.service';
import { createCategory, createRoom } from '@/modules/rooms/rooms.service';
import { User } from '@/modules/users/user.model';

let app: Express | null = null;
export function getApp(): Express {
  app ??= createApp();
  return app;
}
export const api = () => request(getApp());

export const ADMIN: Actor = { type: 'USER', userId: '000000000000000000000001', name: 'Test Admin', permissions: ['*'], isStaff: true };

export const today = (): DateOnly => todayInTimeZone('Asia/Kolkata');
export const day = (offset: number): DateOnly => addDays(today(), offset);
export const idem = () => crypto.randomUUID();

export async function seedCategory(opts: { name?: string; rooms?: number; basePrice?: number; weekendPrice?: number | null; maxOccupancy?: number } = {}) {
  const name = opts.name ?? `Deluxe ${crypto.randomBytes(2).toString('hex')}`;
  const category = await createCategory(
    {
      name,
      shortDescription: 'Test category',
      description: '',
      amenities: [],
      baseOccupancy: 2,
      maxAdults: 3,
      maxChildren: 2,
      maxOccupancy: opts.maxOccupancy ?? 4,
      basePrice: opts.basePrice ?? 400000,
      weekendPrice: opts.weekendPrice ?? null,
      extraAdultPrice: 100000,
      extraChildPrice: 50000,
      isActive: true,
      featured: false,
      sortOrder: 0,
    },
    ADMIN,
  );
  const rooms = [];
  for (let i = 0; i < (opts.rooms ?? 3); i++) {
    rooms.push(await createRoom({ number: `${name.slice(0, 3).toUpperCase()}${crypto.randomBytes(2).toString('hex')}${i}`, categoryId: String(category._id) }, ADMIN));
  }
  return { category, rooms, categoryId: String(category._id) };
}

export async function staffToken(opts: { roles?: string[]; email?: string } = {}): Promise<{ token: string; userId: string }> {
  const email = opts.email ?? `staff-${crypto.randomBytes(3).toString('hex')}@test.local`;
  const user = await User.create({ name: 'Staff Member', email, passwordHash: await hashPassword('Password!123'), roles: opts.roles ?? ['ADMIN'] });
  const res = await api().post('/api/v1/auth/login').send({ email, password: 'Password!123', audience: 'admin' }).expect(200);
  return { token: res.body.accessToken, userId: String(user._id) };
}

export async function guestToken(): Promise<{ token: string; userId: string; email: string }> {
  const email = `guest-${crypto.randomBytes(3).toString('hex')}@test.local`;
  const res = await api().post('/api/v1/auth/register').send({ name: 'Guest User', email, password: 'Password!123' }).expect(201);
  return { token: res.body.accessToken, userId: res.body.user._id, email };
}

export function adminBooking(categoryId: string, checkIn: DateOnly, checkOut: DateOnly, extra: Partial<CreateBookingInput> = {}) {
  return createBooking(
    {
      source: 'ADMIN',
      createdVia: 'STAFF',
      checkIn,
      checkOut,
      lines: [{ categoryId, adults: 2, children: 0 }],
      guest: { name: 'Asha Kulkarni', phone: '9876543210', email: 'asha@example.com' },
      ...extra,
    },
    ADMIN,
  );
}
