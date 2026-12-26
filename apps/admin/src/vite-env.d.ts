/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** How the admin gets live updates; set in vite.config.ts. */
  readonly VITE_REALTIME: 'socket' | 'poll';
}
