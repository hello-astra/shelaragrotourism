import type { Permission } from '@hms/shared';
import { ShieldOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import { EmptyState } from '@/components/ui';
import { useCanAny } from '@/lib/auth';
import { ALL_NAV_ITEMS } from './nav';

/**
 * Route guard mirroring the sidebar: a page reached by URL without the permission
 * shows a "no access" state instead of forms the API would refuse anyway.
 */
export function RequirePermission({ perms, children }: { perms: Permission[]; children: ReactNode }) {
  const canAny = useCanAny();
  if (canAny(perms)) return <>{children}</>;
  return (
    <EmptyState
      icon={ShieldOff}
      title="You don’t have access to this page"
      description="Your role does not include the permission this page needs. Ask an administrator to add it to your role."
      action={
        <Link to="/" className="text-sm font-medium text-indigo-600 hover:underline">
          Back to start
        </Link>
      }
    />
  );
}

/** Home route: the overview for those who may see it, otherwise the first section they can open. */
export function HomeRoute({ children }: { children: ReactNode }) {
  const canAny = useCanAny();
  if (canAny(['dashboard:view'])) return <>{children}</>;
  const first = ALL_NAV_ITEMS.find((item) => item.to !== '/' && canAny(item.perms));
  if (first) return <Navigate to={first.to} replace />;
  return <RequirePermission perms={['dashboard:view']}>{children}</RequirePermission>;
}
