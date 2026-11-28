import type { ChannelAdapterInfoDTO, ChannelCode } from '@hms/shared';
import { genericAdapter } from './generic.adapter';
import { partnerAdapters } from './partner.adapters';
import type { ChannelAdapter } from './types';

const adapters = new Map<ChannelCode, ChannelAdapter>([[genericAdapter.channel, genericAdapter], ...partnerAdapters.map((a) => [a.channel, a] as const)]);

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
    availability: a.availability,
    description: a.description,
    capabilities: a.capabilities,
    credentialFields: a.credentialFields,
    accessNotes: a.accessNotes,
  }));
}
