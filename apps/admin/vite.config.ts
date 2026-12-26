import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The E2E suite points the dev proxy at its own API instance.
const API = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    // The API on Vercel has no websocket gateway, so the admin polls there instead.
    'import.meta.env.VITE_REALTIME': JSON.stringify(process.env.VITE_REALTIME ?? (process.env.VERCEL ? 'poll' : 'socket')),
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': API,
      '/uploads': API,
      '/socket.io': { target: API, ws: true },
    },
  },
  preview: { port: 4173 },
  build: {
    chunkSizeWarningLimit: 900,
  },
});
