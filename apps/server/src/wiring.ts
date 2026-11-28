import { wireChannelSync } from '@/modules/channels/channels.service';
import { scheduleRetrain } from '@/modules/chatbot/bot-engine.service';
import { subscribe } from '@/realtime/events';

/**
 * Cross-module event subscriptions, registered once per process:
 * inventory / rate changes → debounced ARI pushes to active channel connections;
 * FAQ changes → debounced retrain of the website FAQ assistant.
 */
let wired = false;

export function wireSubscribers(): void {
  if (wired) return;
  wired = true;
  wireChannelSync();
  subscribe('faq.changed', () => scheduleRetrain());
}
