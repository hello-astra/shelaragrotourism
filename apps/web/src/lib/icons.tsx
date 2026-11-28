import {
  Bath,
  BedDouble,
  Car,
  Coffee,
  Dumbbell,
  Flower2,
  Heart,
  Leaf,
  MapPin,
  Mountain,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trees,
  UtensilsCrossed,
  Waves,
  Wifi,
  type LucideIcon,
} from 'lucide-react';

import type { HighlightIconName } from '@hms/shared';

// Every name the admin offers (HIGHLIGHT_ICONS in @hms/shared) must be renderable here.
const ICONS: Record<HighlightIconName, LucideIcon> & Record<string, LucideIcon | undefined> = {
  Bath,
  BedDouble,
  Car,
  Coffee,
  Dumbbell,
  Flower2,
  Heart,
  Leaf,
  MapPin,
  Mountain,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trees,
  UtensilsCrossed,
  Waves,
  Wifi,
};

/** Highlight icons are stored by name in site content; unknown names fall back to a neutral mark. */
export function HighlightIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? ICONS[name.charAt(0).toUpperCase() + name.slice(1)] ?? Sparkles;
  return <Icon className={className} strokeWidth={1.4} aria-hidden="true" />;
}
