import type { ChannelAdapterInfoDTO, ChannelCode } from '@hms/shared';
import { genericAdapter } from './generic.adapter';
import { stayflexiAdapter } from './stayflexi.adapter';
import type { ChannelAdapter } from './types';

/*
 * Channel managers only. OTAs grant API access to certified channel managers, not to individual
 * hotels, so OTA inventory is managed through the channel manager (Stayflexi) — see
 * docs/06-ota-integration.md. Connections created for direct OTA adapters before this change
 * have no adapter: they are listed as unsupported and can only be deleted.
 */
const adapters = new Map<ChannelCode, ChannelAdapter>([
  [stayflexiAdapter.channel, stayflexiAdapter],
  [genericAdapter.channel, genericAdapter],
]);

export function getAdapter(channel: ChannelCode): ChannelAdapter | undefined {
  return adapters.get(channel);
}

/** Test seam: replace an adapter (e.g. with a fake endpoint) in integration tests. */
export function registerAdapter(adapter: ChannelAdapter): void {
  adapters.set(adapter.channel, adapter);
}

export function listAdapters(): ChannelAdapterInfoDTO[] {
  return [...adapters.values()].map((a) => ({
    channel: a.channel,
    displayName: a.displayName,
    description: a.description,
    capabilities: a.capabilities,
    credentialFields: a.credentialFields,
    accessNotes: a.accessNotes,
    roomTypeLabel: a.roomTypeLabel,
    propertyCodeLabel: a.propertyCodeLabel,
  }));
}
