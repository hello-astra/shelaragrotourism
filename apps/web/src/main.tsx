import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { Toaster } from 'sonner';
import { bootstrapAuth } from './lib/auth';
import { initPreviewFromUrl } from './lib/session-storage';
import { router } from './router';
import './index.css';

initPreviewFromUrl();
void bootstrapAuth();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 30_000 },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster position="top-center" toastOptions={{ className: 'font-sans', style: { borderRadius: 0, background: '#FAF7F2', color: '#1C1A17', border: '1px solid #E7DFD2' } }} />
    </QueryClientProvider>
  </StrictMode>,
);
