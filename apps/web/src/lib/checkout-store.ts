import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { HoldState, SearchParams, SelectedRoom } from './types';

/**
 * Room selection and the active hold, kept in sessionStorage so a refresh during
 * checkout does not lose the guest's place (the hold itself still expires server-side).
 */
interface CheckoutState {
  search: SearchParams | null;
  selection: SelectedRoom[];
  hold: HoldState | null;
  /** One key per checkout attempt; reused only when retrying after a transient failure. */
  idempotencyKey: string | null;
  setSearch: (search: SearchParams) => void;
  setSelection: (rooms: SelectedRoom[]) => void;
  startCheckout: (hold: HoldState, search: SearchParams, selection: SelectedRoom[]) => void;
  ensureIdempotencyKey: () => string;
  resetIdempotencyKey: () => void;
  /** The server extended the hold (while the guest pays). */
  setHoldExpiry: (expiresAt: string) => void;
  clearHold: () => void;
  clearAll: () => void;
}

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const useCheckout = create<CheckoutState>()(
  persist(
    (set, get) => ({
      search: null,
      selection: [],
      hold: null,
      idempotencyKey: null,
      setSearch: (search) => set({ search }),
      setSelection: (selection) => set({ selection }),
      startCheckout: (hold, search, selection) => set({ hold, search, selection, idempotencyKey: newKey() }),
      ensureIdempotencyKey: () => {
        const existing = get().idempotencyKey;
        if (existing) return existing;
        const key = newKey();
        set({ idempotencyKey: key });
        return key;
      },
      resetIdempotencyKey: () => set({ idempotencyKey: newKey() }),
      setHoldExpiry: (expiresAt) => set((s) => (s.hold ? { hold: { ...s.hold, expiresAt } } : {})),
      clearHold: () => set({ hold: null, idempotencyKey: null }),
      clearAll: () => set({ hold: null, selection: [], idempotencyKey: null }),
    }),
    {
      name: 'hms_checkout',
      storage: createJSONStorage(() => sessionStorage),
      partialize: (s) => ({ search: s.search, selection: s.selection, hold: s.hold, idempotencyKey: s.idempotencyKey }),
    },
  ),
);
