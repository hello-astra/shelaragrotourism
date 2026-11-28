import type { UserDTO } from '@hms/shared';
import { create } from 'zustand';

/**
 * Remembers (without any credential) that this browser holds a session cookie, so
 * anonymous visitors don't fire a doomed silent refresh — and a 401 — on every page load.
 */
const HINT_KEY = 'hms_web_session';

export function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return true; // storage blocked: fall back to always trying
  }
}

function setSessionHint(on: boolean): void {
  try {
    if (on) localStorage.setItem(HINT_KEY, '1');
    else localStorage.removeItem(HINT_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Guest session. The access token lives only in memory; the refresh token is an httpOnly cookie. */
interface AuthState {
  accessToken: string | null;
  user: UserDTO | null;
  /** 'booting' until the initial silent refresh has finished. */
  status: 'booting' | 'ready';
  setSession: (accessToken: string, user: UserDTO) => void;
  setUser: (user: UserDTO) => void;
  clear: () => void;
  markReady: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  status: 'booting',
  setSession: (accessToken, user) => {
    setSessionHint(true);
    set({ accessToken, user });
  },
  setUser: (user) => set({ user }),
  clear: () => {
    setSessionHint(false);
    set({ accessToken: null, user: null });
  },
  markReady: () => set({ status: 'ready' }),
}));
