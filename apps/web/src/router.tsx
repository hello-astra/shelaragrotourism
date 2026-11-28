import type { ComponentType } from 'react';
import { createBrowserRouter } from 'react-router';
import { Layout, RouteError } from './components/layout/Layout';
import { PageLoader } from './components/ui/States';

const page = (load: () => Promise<{ default: ComponentType }>) => () => load().then((m) => ({ Component: m.default }));

export const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <RouteError />,
    hydrateFallbackElement: <PageLoader />,
    children: [
      { index: true, lazy: page(() => import('./pages/HomePage')) },
      { path: 'rooms', lazy: page(() => import('./pages/RoomsPage')) },
      { path: 'rooms/:slug', lazy: page(() => import('./pages/RoomDetailPage')) },
      { path: 'book', lazy: page(() => import('./pages/CheckoutPage')) },
      { path: 'booking/:ref', lazy: page(() => import('./pages/BookingPage')) },
      { path: 'find-booking', lazy: page(() => import('./pages/FindBookingPage')) },
      { path: 'login', lazy: page(() => import('./pages/auth/LoginPage')) },
      { path: 'register', lazy: page(() => import('./pages/auth/RegisterPage')) },
      { path: 'forgot-password', lazy: page(() => import('./pages/auth/ForgotPasswordPage')) },
      { path: 'reset-password', lazy: page(() => import('./pages/auth/ResetPasswordPage')) },
      { path: 'account/bookings', lazy: page(() => import('./pages/AccountBookingsPage')) },
      { path: 'offers', lazy: page(() => import('./pages/OffersPage')) },
      { path: 'blog', lazy: page(() => import('./pages/BlogPage')) },
      { path: 'blog/:slug', lazy: page(() => import('./pages/BlogPostPage')) },
      { path: 'faq', lazy: page(() => import('./pages/FaqPage')) },
      { path: 'contact', lazy: page(() => import('./pages/ContactPage')) },
      { path: 'feedback', lazy: page(() => import('./pages/FeedbackPage')) },
      { path: '*', lazy: page(() => import('./pages/NotFoundPage')) },
    ],
  },
]);
