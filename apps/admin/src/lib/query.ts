import { QueryClient, useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from './api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}

export function toastError(err: unknown): void {
  toast.error(errorMessage(err));
}

interface ActionOptions<TData, TVars> {
  success?: string | ((data: TData, vars: TVars) => string);
  invalidate?: QueryKey[];
  onSuccess?: (data: TData, vars: TVars) => void;
  onError?: (err: unknown) => void;
}

/** Mutation with consistent toasts, cache invalidation and stale-version handling. */
export function useAction<TVars = void, TData = unknown>(fn: (vars: TVars) => Promise<TData>, opts: ActionOptions<TData, TVars> = {}) {
  const qc = useQueryClient();
  return useMutation<TData, unknown, TVars>({
    mutationFn: fn,
    onSuccess: (data, vars) => {
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(data, vars) : opts.success);
      const warnings = (data as { warnings?: string[] } | undefined)?.warnings;
      if (Array.isArray(warnings)) warnings.forEach((w) => toast.warning(w, { duration: 8000 }));
      opts.invalidate?.forEach((key) => void qc.invalidateQueries({ queryKey: key }));
      opts.onSuccess?.(data, vars);
    },
    onError: (err) => {
      if (err instanceof ApiError && (err.code === 'BOOKING_VERSION_CONFLICT' || err.code === 'CONCURRENT_MODIFICATION')) {
        toast.error('This booking was changed by someone else. The latest version has been loaded — please review and try again.');
        void qc.invalidateQueries({ queryKey: ['booking'] });
      } else {
        toastError(err);
      }
      opts.onError?.(err);
    },
  });
}
