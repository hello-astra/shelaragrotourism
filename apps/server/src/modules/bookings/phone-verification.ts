/**
 * One-time codes that prove a guest controls the mobile number on a pay-at-hotel booking.
 * Codes are sent on WhatsApp (authentication template `hms_phone_otp`), stored only as an
 * HMAC, expire after 10 minutes and allow 5 attempts. A verified code yields a short-lived
 * phone token that the checkout sends with the booking.
 */
import crypto from 'node:crypto';
import { Schema, Types, model } from 'mongoose';
import { env, isProd } from '@/config/env';
import { hmacSha256Hex, timingSafeEqualStr } from '@/core/crypto';
import { AppError, badRequest, notFound, serviceUnavailable, unprocessable } from '@/core/errors';
import { logger } from '@/core/logger';
import { signPurposeToken, verifyPurposeToken } from '@/modules/auth/tokens';
import { toWhatsAppNumber, whatsappProvider } from '@/modules/notifications/providers';
import { getSettings } from '@/modules/settings/settings.service';
import { payAtHotelEligibility, phoneKeyOf, type PayAtHotelEligibility } from './guarantee';

interface PhoneVerificationDoc {
  _id: Types.ObjectId;
  phoneKey: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  verifiedAt?: Date;
  ip?: string;
  createdAt: Date;
}

const schema = new Schema<PhoneVerificationDoc>(
  {
    phoneKey: { type: String, required: true },
    codeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: Date,
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
schema.index({ phoneKey: 1, createdAt: -1 });
// Rows are kept a day so the per-number hourly cap can be enforced, then removed.
schema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 3600 });

export const PhoneVerification = model<PhoneVerificationDoc>('PhoneVerification', schema, 'phoneVerifications');

const CODE_TTL_MS = 10 * 60_000;
const RESEND_AFTER_MS = 30_000;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const PHONE_TOKEN_TTL_SECONDS = 30 * 60;

const hashCode = (id: Types.ObjectId, code: string) => hmacSha256Hex(env.JWT_ACCESS_SECRET, `otp:${id}:${code}`);

export interface StartedVerification {
  verificationId: string;
  expiresAt: string;
  resendAfterSeconds: number;
  /** Only outside production when WhatsApp is not configured, so the flow can be tested. */
  devCode?: string;
}

export async function startPhoneVerification(phone: string, ip?: string): Promise<StartedVerification> {
  const phoneKey = phoneKeyOf(phone);
  const to = toWhatsAppNumber(phone);
  if (!phoneKey || !to) throw badRequest('INVALID_PHONE', 'Enter a valid mobile number');
  const deliverable = whatsappProvider.isConfigured();
  if (!deliverable && isProd) {
    throw serviceUnavailable('OTP_UNAVAILABLE', 'We cannot send verification codes right now. Please pay the advance by UPI, or call the hotel to book.');
  }

  const now = Date.now();
  const recent = await PhoneVerification.find({ phoneKey, createdAt: { $gt: new Date(now - 3600_000) } }, { createdAt: 1 })
    .sort({ createdAt: -1 })
    .limit(MAX_CODES_PER_HOUR)
    .lean();
  const last = recent[0]?.createdAt.getTime();
  if (last && now - last < RESEND_AFTER_MS) {
    const wait = Math.ceil((RESEND_AFTER_MS - (now - last)) / 1000);
    throw new AppError(429, 'OTP_TOO_SOON', `Please wait ${wait} seconds before requesting another code.`, { retryAfterSeconds: wait });
  }
  if (recent.length >= MAX_CODES_PER_HOUR) {
    throw new AppError(429, 'OTP_LIMIT', 'Too many codes were requested for this number. Please try again in an hour, or pay the advance by UPI.');
  }

  const _id = new Types.ObjectId();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(now + CODE_TTL_MS);
  await PhoneVerification.create({ _id, phoneKey, codeHash: hashCode(_id, code), expiresAt, ip });

  if (deliverable) {
    try {
      const settings = await getSettings();
      const result = await whatsappProvider.send({
        to,
        event: 'PHONE_OTP',
        body: `${code} is your verification code for ${settings.hotel.name}. It expires in 10 minutes.`,
        templateParams: [code],
        copyCode: code,
      });
      if (result.status !== 'SENT') throw new Error(result.reason);
    } catch (err) {
      await PhoneVerification.deleteOne({ _id });
      logger.warn({ err: (err as Error).message, phone: `…${phoneKey.slice(-4)}` }, 'verification code could not be sent');
      throw serviceUnavailable('OTP_SEND_FAILED', 'We could not send a code to this number on WhatsApp. Check the number, or pay the advance by UPI.');
    }
  } else {
    logger.info({ phone: `…${phoneKey.slice(-4)}`, code }, 'verification code (WhatsApp not configured — shown only outside production)');
  }

  return {
    verificationId: String(_id),
    expiresAt: expiresAt.toISOString(),
    resendAfterSeconds: RESEND_AFTER_MS / 1000,
    ...(deliverable ? {} : { devCode: code }),
  };
}

export interface ConfirmedVerification {
  phoneToken: string;
  expiresAt: string;
  /** Whether this number may book without paying online (no-show history, unpaid bookings). */
  payAtHotel: PayAtHotelEligibility;
}

export async function confirmPhoneVerification(id: string, code: string, email?: string | null): Promise<ConfirmedVerification> {
  const _id = new Types.ObjectId(id);
  const now = new Date();
  // Count the attempt first so parallel guesses cannot exceed the limit.
  const doc = await PhoneVerification.findOneAndUpdate(
    { _id, verifiedAt: { $exists: false }, attempts: { $lt: MAX_ATTEMPTS }, expiresAt: { $gt: now } },
    { $inc: { attempts: 1 } },
    { new: true },
  ).lean();
  if (!doc) {
    const existing = await PhoneVerification.findById(_id, { verifiedAt: 1, attempts: 1, expiresAt: 1 }).lean();
    if (!existing) throw notFound('Verification');
    if (existing.verifiedAt) throw unprocessable('OTP_USED', 'This code has already been used. Request a new code.');
    if (existing.expiresAt <= now) throw unprocessable('OTP_EXPIRED', 'This code has expired. Request a new code.');
    throw unprocessable('OTP_ATTEMPTS', 'Too many incorrect codes. Request a new code.');
  }
  if (!timingSafeEqualStr(doc.codeHash, hashCode(_id, code.trim()))) {
    const left = MAX_ATTEMPTS - doc.attempts;
    throw unprocessable('OTP_INVALID', left > 0 ? `That code is not correct. ${left} attempt${left > 1 ? 's' : ''} left.` : 'That code is not correct. Request a new code.');
  }
  await PhoneVerification.updateOne({ _id }, { $set: { verifiedAt: now } });
  return {
    phoneToken: signPurposeToken({ typ: 'phone', sub: doc.phoneKey }, PHONE_TOKEN_TTL_SECONDS),
    expiresAt: new Date(now.getTime() + PHONE_TOKEN_TTL_SECONDS * 1000).toISOString(),
    payAtHotel: await payAtHotelEligibility({ phoneKey: doc.phoneKey, email }),
  };
}

/** Returns when `phone` was verified, if `token` proves it; null otherwise. */
export function verifiedPhoneAt(token: string | null | undefined, phone: string): Date | null {
  if (!token) return null;
  try {
    const claims = verifyPurposeToken(token, 'phone') as { sub: string; iat?: number };
    if (claims.sub !== phoneKeyOf(phone)) return null;
    return claims.iat ? new Date(claims.iat * 1000) : new Date();
  } catch {
    return null;
  }
}
