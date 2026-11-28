import type { RouteModule } from '@/core/http';
import { analyticsRoutes } from '@/modules/analytics/analytics.routes';
import { auditRoutes } from '@/modules/audit/audit.routes';
import { authRoutes } from '@/modules/auth/auth.routes';
import { bookingRoutes } from '@/modules/bookings/bookings.routes';
import { meRoutes, publicBookingRoutes } from '@/modules/bookings/public-bookings.routes';
import { channelRoutes, webhookRoutes } from '@/modules/channels/channels.routes';
import { chatRoutes } from '@/modules/chatbot/chatbot.routes';
import { contentRoutes, mediaRoutes, publicContentRoutes } from '@/modules/content/content.routes';
import { financeRoutes } from '@/modules/finance/finance.routes';
import { importRoutes } from '@/modules/finance/import.routes';
import { inventoryRoutes } from '@/modules/inventory/inventory.routes';
import { notificationRoutes } from '@/modules/notifications/notifications.routes';
import { paymentRoutes } from '@/modules/payments/payments.routes';
import { pricingRoutes } from '@/modules/pricing/pricing.routes';
import { roomRoutes } from '@/modules/rooms/rooms.routes';
import { settingsRoutes } from '@/modules/settings/settings.routes';
import { userRoutes } from '@/modules/users/users.routes';

/** Every API module, mounted under /api/v1 in this order. */
export const apiModules: RouteModule[] = [
  authRoutes,
  publicContentRoutes,
  publicBookingRoutes,
  chatRoutes,
  meRoutes,
  analyticsRoutes,
  bookingRoutes,
  paymentRoutes,
  roomRoutes,
  inventoryRoutes,
  pricingRoutes,
  financeRoutes,
  importRoutes,
  contentRoutes,
  mediaRoutes,
  channelRoutes,
  webhookRoutes,
  userRoutes,
  settingsRoutes,
  auditRoutes,
  notificationRoutes,
];
