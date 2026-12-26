import { EventEmitter } from 'node:events';
import type { BookingStatus, DateOnly } from '@hms/shared';
import { track } from '@/core/background';
import { logger } from '@/core/logger';

/**
 * In-process domain event bus. Services publish events AFTER their transaction
 * commits; subscribers fan them out to websockets, channel sync and notifications.
 */
export type DomainEvent =
  | { type: 'booking.created'; bookingId: string; ref: string; source: string; guestName: string; checkIn: DateOnly; checkOut: DateOnly }
  | { type: 'booking.updated'; bookingId: string; ref: string; action: string }
  | { type: 'booking.status'; bookingId: string; ref: string; status: BookingStatus }
  | { type: 'payment.changed'; bookingId: string; paymentId: string; ref: string; action: string }
  | { type: 'inventory.changed'; categoryIds: string[]; from: DateOnly; to: DateOnly; reason: string }
  | { type: 'notification.created'; notificationId: string; audience: 'GUEST' | 'STAFF' }
  | { type: 'channel.synced'; connectionId: string; operation: string; status: string }
  | { type: 'faq.changed' };

type EventOf<T extends DomainEvent['type']> = Extract<DomainEvent, { type: T }>;

const emitter = new EventEmitter();
emitter.setMaxListeners(50);

export function publish(event: DomainEvent): void {
  track(
    new Promise<void>((resolve) => {
      setImmediate(() => {
        try {
          emitter.emit(event.type, event);
          emitter.emit('*', event);
        } catch (err) {
          logger.error({ err, event: event.type }, 'event subscriber failed');
        }
        resolve();
      });
    }),
  );
}

export function subscribe<T extends DomainEvent['type']>(type: T, listener: (event: EventOf<T>) => void | Promise<void>): void {
  emitter.on(type, (event: EventOf<T>) => {
    track(Promise.resolve(listener(event)).catch((err) => logger.error({ err, event: type }, 'event subscriber failed')));
  });
}

export function subscribeAll(listener: (event: DomainEvent) => void): void {
  emitter.on('*', listener);
}
