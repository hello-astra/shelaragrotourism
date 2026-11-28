import type { AvailabilityResponseDTO, ChatWelcomeDTO, FaqDTO, GuestBookingDTO, PostDTO, PromotionDTO, TestimonialDTO } from '@hms/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth-store';
import { getBookingToken, getPreviewToken } from './session-storage';
import type { GuestBookingView, Paged, PublicCategory, PublicSite, SearchParams } from './types';

const previewHeaders = () => ({ 'X-Preview-Token': getPreviewToken() });

export function useSite() {
  return useQuery({
    queryKey: ['site', getPreviewToken()],
    queryFn: () => api<PublicSite>('/public/site', { headers: previewHeaders(), auth: false }),
    staleTime: 5 * 60_000,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ['categories'],
    queryFn: () => api<PublicCategory[]>('/public/categories', { auth: false }),
    staleTime: 5 * 60_000,
  });
}

export function useCategory(slug: string | undefined) {
  return useQuery({
    queryKey: ['category', slug],
    queryFn: () => api<PublicCategory>(`/public/categories/${encodeURIComponent(slug!)}`, { auth: false }),
    enabled: !!slug,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}

export interface AvailabilityFilters {
  categoryId?: string;
  minPrice?: number;
  maxPrice?: number;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  return search.toString();
}

/** Live availability: refetched on focus and every minute so guests never see stale inventory for long. */
export function useAvailability(search: SearchParams | null, filters: AvailabilityFilters = {}) {
  return useQuery({
    queryKey: ['availability', search, filters],
    queryFn: () => api<AvailabilityResponseDTO>(`/public/availability?${qs({ ...search!, ...filters })}`, { auth: false }),
    enabled: !!search,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export interface CalendarDay {
  date: string;
  available: number;
  rate: number;
  stopSell: boolean;
  closedToArrival: boolean;
  minStay: number | null;
}

export function useCategoryCalendar(slug: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ['calendar', slug, from, to],
    queryFn: () => api<CalendarDay[]>(`/public/categories/${encodeURIComponent(slug!)}/calendar?${qs({ from, to })}`, { auth: false }),
    enabled: !!slug,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  });
}

export function usePromotions() {
  return useQuery({ queryKey: ['promotions'], queryFn: () => api<PromotionDTO[]>('/public/promotions', { auth: false }), staleTime: 5 * 60_000 });
}

export function useTestimonials() {
  return useQuery({ queryKey: ['testimonials'], queryFn: () => api<TestimonialDTO[]>('/public/testimonials', { auth: false }), staleTime: 10 * 60_000 });
}

export function useFaqs() {
  return useQuery({ queryKey: ['faqs'], queryFn: () => api<FaqDTO[]>('/public/faqs', { auth: false }), staleTime: 10 * 60_000 });
}

/** FAQ assistant greeting and quick replies; fetched the first time the chat is opened. */
export function useChatWelcome(enabled: boolean) {
  return useQuery({ queryKey: ['chat-welcome'], queryFn: () => api<ChatWelcomeDTO>('/chat/welcome', { auth: false }), enabled, staleTime: 10 * 60_000 });
}

export function usePosts(page: number, tag?: string) {
  return useQuery({
    queryKey: ['posts', page, tag],
    queryFn: () => api<Paged<PostDTO>>(`/public/posts?${qs({ page, pageSize: 9, tag })}`, { auth: false }),
    placeholderData: keepPreviousData,
  });
}

export function usePost(slug: string | undefined) {
  return useQuery({
    queryKey: ['post', slug, getPreviewToken()],
    queryFn: () => api<PostDTO>(`/public/posts/${encodeURIComponent(slug!)}`, { headers: previewHeaders(), auth: false }),
    enabled: !!slug,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}

export function useGuestBooking(ref: string | undefined) {
  const token = useAuth((s) => s.accessToken);
  return useQuery({
    queryKey: ['booking', ref?.toUpperCase(), !!token],
    queryFn: () =>
      api<GuestBookingView>(`/public/bookings/${encodeURIComponent(ref!)}`, {
        headers: { 'X-Booking-Token': getBookingToken(ref!) },
      }),
    enabled: !!ref,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}

export function useMyBookings(enabled: boolean) {
  return useQuery({
    queryKey: ['my-bookings'],
    queryFn: () => api<GuestBookingDTO[]>('/me/bookings'),
    enabled,
  });
}
