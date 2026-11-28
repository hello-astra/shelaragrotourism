import type { Permission } from '@hms/shared';
import {
  ArrowLeftRight,
  BadgeIndianRupee,
  BarChart3,
  BedDouble,
  Bell,
  BookOpenCheck,
  CalendarDays,
  ClipboardList,
  ConciergeBell,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  Percent,
  ScrollText,
  Settings,
  Shield,
  Tag,
  Users,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Any of these permissions shows the item. */
  perms: Permission[];
}

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Operations',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, perms: ['dashboard:view'] },
      { to: '/front-desk', label: 'Front desk', icon: ConciergeBell, perms: ['rooms:read'] },
      { to: '/bookings', label: 'Bookings', icon: BookOpenCheck, perms: ['bookings:read'] },
      { to: '/payments', label: 'Payments', icon: WalletCards, perms: ['payments:read'] },
    ],
  },
  {
    group: 'Finance',
    items: [
      { to: '/register', label: 'Register', icon: FileSpreadsheet, perms: ['finance:read'] },
      { to: '/reports', label: 'Reports', icon: BadgeIndianRupee, perms: ['finance:read'] },
      { to: '/analytics', label: 'Analytics', icon: BarChart3, perms: ['analytics:read'] },
    ],
  },
  {
    group: 'Rooms & rates',
    items: [
      { to: '/rooms', label: 'Rooms', icon: BedDouble, perms: ['rooms:read'] },
      { to: '/inventory', label: 'Inventory', icon: CalendarDays, perms: ['inventory:read'] },
      { to: '/pricing', label: 'Pricing', icon: Percent, perms: ['pricing:read'] },
      { to: '/promotions', label: 'Promotions', icon: Tag, perms: ['promotions:manage'] },
      { to: '/channels', label: 'Channel manager', icon: ArrowLeftRight, perms: ['channels:read'] },
    ],
  },
  {
    group: 'Website',
    items: [{ to: '/content', label: 'Content', icon: Globe, perms: ['content:manage'] }],
  },
  {
    group: 'Administration',
    items: [
      { to: '/users', label: 'Users', icon: Users, perms: ['users:manage'] },
      { to: '/roles', label: 'Roles', icon: Shield, perms: ['roles:manage'] },
      { to: '/audit', label: 'Audit log', icon: ScrollText, perms: ['audit:read'] },
      { to: '/notifications', label: 'Notifications', icon: Bell, perms: ['notifications:read'] },
      { to: '/settings', label: 'Settings', icon: Settings, perms: ['settings:manage'] },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV.flatMap((g) => g.items);

export { ClipboardList };
