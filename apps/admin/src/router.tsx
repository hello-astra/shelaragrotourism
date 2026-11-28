import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter } from 'react-router';
import { RouteError } from '@/components/ErrorBoundary';
import { Loading } from '@/components/ui';
import AppLayout from '@/layout/AppLayout';
import { RequireAuth } from '@/layout/RequireAuth';
import { HomeRoute, RequirePermission } from '@/layout/RequirePermission';
import type { Permission } from '@hms/shared';

/** Page guarded by "any of" these permissions (same rules as the sidebar; the API enforces them again). */
const guard = (perms: Permission[], node: ReactNode) => <RequirePermission perms={perms}>{node}</RequirePermission>;

const LoginPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.LoginPage })));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('@/pages/auth/AuthPages').then((m) => ({ default: m.ResetPasswordPage })));

const page = (node: ReactNode) => <Suspense fallback={<Loading className="min-h-screen" />}>{node}</Suspense>;

const Overview = lazy(() => import('@/pages/Overview'));
const FrontDesk = lazy(() => import('@/pages/FrontDesk'));
const BookingsList = lazy(() => import('@/pages/bookings/BookingsList'));
const NewBooking = lazy(() => import('@/pages/bookings/NewBooking'));
const BookingDetail = lazy(() => import('@/pages/bookings/BookingDetail'));
const Invoice = lazy(() => import('@/pages/bookings/Invoice'));
const Payments = lazy(() => import('@/pages/Payments'));
const Register = lazy(() => import('@/pages/finance/Register'));
const Reports = lazy(() => import('@/pages/finance/Reports'));
const Analytics = lazy(() => import('@/pages/Analytics'));
const Rooms = lazy(() => import('@/pages/rooms/Rooms'));
const CategoryEditor = lazy(() => import('@/pages/rooms/CategoryEditor'));
const Inventory = lazy(() => import('@/pages/Inventory'));
const Pricing = lazy(() => import('@/pages/Pricing'));
const Promotions = lazy(() => import('@/pages/Promotions'));
const Channels = lazy(() => import('@/pages/channels/Channels'));
const ChannelDetail = lazy(() => import('@/pages/channels/ChannelDetail'));
const Content = lazy(() => import('@/pages/content/Content'));
const Users = lazy(() => import('@/pages/admin/Users'));
const Roles = lazy(() => import('@/pages/admin/Roles'));
const Audit = lazy(() => import('@/pages/admin/Audit'));
const Notifications = lazy(() => import('@/pages/admin/Notifications'));
const Settings = lazy(() => import('@/pages/admin/Settings'));
const NotFound = lazy(() => import('@/pages/NotFound'));

export const router = createBrowserRouter([
  { path: '/login', element: page(<LoginPage />) },
  { path: '/forgot-password', element: page(<ForgotPasswordPage />) },
  { path: '/reset-password', element: page(<ResetPasswordPage />) },
  {
    path: '/bookings/:id/invoice',
    errorElement: <RouteError />,
    element: <RequireAuth>{page(guard(['bookings:read'], <Invoice />))}</RequireAuth>,
  },
  {
    path: '/',
    errorElement: <RouteError />,
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <HomeRoute><Overview /></HomeRoute> },
      { path: 'front-desk', element: guard(['rooms:read'], <FrontDesk />) },
      { path: 'bookings', element: guard(['bookings:read'], <BookingsList />) },
      { path: 'bookings/new', element: guard(['bookings:create'], <NewBooking />) },
      { path: 'bookings/:id', element: guard(['bookings:read'], <BookingDetail />) },
      { path: 'payments', element: guard(['payments:read'], <Payments />) },
      { path: 'register', element: guard(['finance:read'], <Register />) },
      { path: 'reports', element: guard(['finance:read'], <Reports />) },
      { path: 'analytics', element: guard(['analytics:read'], <Analytics />) },
      { path: 'rooms', element: guard(['rooms:read'], <Rooms />) },
      { path: 'rooms/categories/new', element: guard(['rooms:manage'], <CategoryEditor />) },
      { path: 'rooms/categories/:id', element: guard(['rooms:manage'], <CategoryEditor />) },
      { path: 'inventory', element: guard(['inventory:read'], <Inventory />) },
      { path: 'pricing', element: guard(['pricing:read', 'pricing:manage'], <Pricing />) },
      { path: 'promotions', element: guard(['promotions:manage'], <Promotions />) },
      { path: 'channels', element: guard(['channels:read'], <Channels />) },
      { path: 'channels/:id', element: guard(['channels:read'], <ChannelDetail />) },
      { path: 'content', element: guard(['content:manage'], <Content />) },
      { path: 'users', element: guard(['users:manage'], <Users />) },
      { path: 'roles', element: guard(['roles:manage'], <Roles />) },
      { path: 'audit', element: guard(['audit:read'], <Audit />) },
      { path: 'notifications', element: guard(['notifications:read'], <Notifications />) },
      { path: 'settings', element: guard(['settings:manage'], <Settings />) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
