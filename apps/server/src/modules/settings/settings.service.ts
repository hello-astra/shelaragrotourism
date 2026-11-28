import type { SettingsDTO } from '@hms/shared';
import { todayInTimeZone } from '@hms/shared';
import type { Actor } from '@/core/context';
import { writeAudit } from '@/modules/audit/audit.service';
import { DEFAULT_SETTINGS } from './settings.defaults';
import { Settings } from './settings.model';

export type SettingsSection = keyof SettingsDTO;

let cached: { value: SettingsDTO; at: number } | null = null;
const TTL_MS = 10_000;

function merge(stored: Partial<SettingsDTO> | null): SettingsDTO {
  const out = structuredClone(DEFAULT_SETTINGS);
  if (!stored) return out;
  for (const section of Object.keys(DEFAULT_SETTINGS) as SettingsSection[]) {
    const value = stored[section];
    if (value && typeof value === 'object') Object.assign(out[section] as object, value);
  }
  return out;
}

/** Effective settings: stored values layered over defaults (cached briefly per process). */
export async function getSettings(): Promise<SettingsDTO> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const doc = await Settings.findById('global').lean();
  const value = merge(doc as Partial<SettingsDTO> | null);
  if (doc?.updatedAt) value.updatedAt = doc.updatedAt.toISOString();
  cached = { value, at: Date.now() };
  return value;
}

export function invalidateSettingsCache(): void {
  cached = null;
}

export async function updateSettingsSection<S extends SettingsSection>(
  section: S,
  patch: Partial<SettingsDTO[S]>,
  actor: Actor,
): Promise<SettingsDTO> {
  const before = await getSettings();
  const next = { ...(before[section] as object), ...(patch as object) } as SettingsDTO[S];
  await Settings.updateOne(
    { _id: 'global' },
    { $set: { [section]: next, updatedBy: { userId: actor.userId, name: actor.name } } },
    { upsert: true },
  );
  invalidateSettingsCache();
  await writeAudit({
    actor,
    action: 'settings.updated',
    entityType: 'Settings',
    entityId: 'global',
    summary: `Updated ${section} settings`,
    before: { [section]: before[section] },
    after: { [section]: next },
  });
  return getSettings();
}

export async function hotelToday(): Promise<string> {
  const s = await getSettings();
  return todayInTimeZone(s.hotel.timezone);
}
