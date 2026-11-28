import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '@/config/env';

export interface OutgoingMessage {
  to: string;
  subject?: string;
  body: string;
  event: string;
  /** Ordered values for WhatsApp template body variables. */
  templateParams?: string[];
  /** One-time code for a WhatsApp authentication template's copy-code button. */
  copyCode?: string;
}

export type SendResult = { status: 'SENT' } | { status: 'SKIPPED'; reason: string };

export interface NotificationProvider {
  readonly channel: 'EMAIL' | 'WHATSAPP';
  isConfigured(): boolean;
  send(message: OutgoingMessage): Promise<SendResult>;
}

/* ───────── Email (SMTP via nodemailer) ───────── */

let transporter: Transporter | null = null;

export const emailProvider: NotificationProvider = {
  channel: 'EMAIL',
  isConfigured: () => Boolean(env.SMTP_HOST && env.SMTP_FROM),
  async send(message) {
    if (!this.isConfigured()) return { status: 'SKIPPED', reason: 'SMTP is not configured (SMTP_HOST / SMTP_FROM)' };
    transporter ??= nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ?? 587,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
    await transporter.sendMail({ from: env.SMTP_FROM, to: message.to, subject: message.subject ?? 'Notification', text: message.body });
    return { status: 'SENT' };
  },
};

/* ───────── WhatsApp (Meta WhatsApp Cloud API, template messages) ─────────
 * Business-initiated WhatsApp messages must use pre-approved templates. Create one
 * template per event in WhatsApp Manager named `hms_<event in lower case>` (e.g.
 * `hms_booking_confirmed`) whose body has numbered variables matching templateParams.
 */

export function toWhatsAppNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

export const whatsappProvider: NotificationProvider = {
  channel: 'WHATSAPP',
  isConfigured: () => Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID),
  async send(message) {
    if (!this.isConfigured()) return { status: 'SKIPPED', reason: 'WhatsApp Cloud API is not configured (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID)' };
    const to = toWhatsAppNumber(message.to);
    if (!to) return { status: 'SKIPPED', reason: `Invalid WhatsApp number '${message.to}'` };
    const url = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: `hms_${message.event.toLowerCase()}`,
          language: { code: env.WHATSAPP_TEMPLATE_LANGUAGE },
          components: [
            ...(message.templateParams?.length
              ? [{ type: 'body', parameters: message.templateParams.map((text) => ({ type: 'text', text: text.slice(0, 1000) })) }]
              : []),
            // Authentication templates carry the code again in their copy-code button.
            ...(message.copyCode ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: message.copyCode }] }] : []),
          ],
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`WhatsApp API ${res.status}: ${text.slice(0, 300)}`);
    }
    return { status: 'SENT' };
  },
};

export const providers: Record<'EMAIL' | 'WHATSAPP', NotificationProvider> = {
  EMAIL: emailProvider,
  WHATSAPP: whatsappProvider,
};
