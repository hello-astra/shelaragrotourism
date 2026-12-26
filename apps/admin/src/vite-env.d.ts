/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin for live updates, e.g. https://api.example.com. Empty = same origin. */
  readonly VITE_SOCKET_URL?: string;
}
