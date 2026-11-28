import { create } from 'zustand';
import type { UserDTO } from '@hms/shared';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  /** Short-lived access token, kept in memory only (never persisted). */
  token: string | null;
  user: UserDTO | null;
  status: AuthStatus;
  setSession: (token: string, user: UserDTO) => void;
  setUser: (user: UserDTO) => void;
  clear: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  token: null,
  user: null,
  status: 'loading',
  setSession: (token, user) => set({ token, user, status: 'authenticated' }),
  setUser: (user) => set({ user }),
  clear: () => set({ token: null, user: null, status: 'anonymous' }),
}));

interface UiState {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  /** Hotel time zone (from settings), used for "today" in date pickers. */
  timeZone: string;
  setTimeZone: (tz: string) => void;
}

export const useUi = create<UiState>((set) => ({
  sidebarOpen: false,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  timeZone: 'Asia/Kolkata',
  setTimeZone: (timeZone) => set({ timeZone }),
}));
