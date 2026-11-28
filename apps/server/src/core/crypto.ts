import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { env } from '@/config/env';

const scrypt = promisify(crypto.scrypt) as (
  password: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

/* ───────── Password hashing (scrypt, versioned format) ─────────
 * Format: scrypt$<logN>$<r>$<p>$<salt b64url>$<hash b64url>
 * OWASP-recommended parameters: N=2^15, r=8, p=3. The cost is stored per hash so
 * it can be raised later and old hashes re-hashed on next login.
 */
const KEY_LEN = 64;

export async function hashPassword(password: string, logN = env.PASSWORD_HASH_COST): Promise<string> {
  const salt = crypto.randomBytes(16);
  const r = 8;
  const p = 3;
  const N = 2 ** logN;
  const hash = await scrypt(password.normalize('NFKC'), salt, KEY_LEN, { N, r, p, maxmem: 256 * N * r * p + 1024 * 1024 });
  return ['scrypt', logN, r, p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const logN = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'base64url');
  const expected = Buffer.from(parts[5], 'base64url');
  const N = 2 ** logN;
  const actual = await scrypt(password.normalize('NFKC'), salt, expected.length, {
    N,
    r,
    p,
    maxmem: 256 * N * r * p + 1024 * 1024,
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function passwordNeedsRehash(stored: string): boolean {
  const logN = Number(stored.split('$')[1]);
  return !Number.isFinite(logN) || logN < env.PASSWORD_HASH_COST;
}

/** A well-formed hash that never matches; verifying against it costs the same as a real check (unknown users). */
export const DUMMY_PASSWORD_HASH = `scrypt$${env.PASSWORD_HASH_COST}$8$3$${'A'.repeat(22)}$${'A'.repeat(86)}`;

/* ───────── Opaque tokens ───────── */

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hmacSha256Hex(secret: string, payload: string | Buffer): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Crockford base32 without ambiguous characters, for human-friendly codes. */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return out;
}

/** Deterministic hash of a JSON-compatible value (key order independent). */
export function hashJson(value: unknown): string {
  return sha256(canonicalJson(value));
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/* ───────── Secret encryption at rest (AES-256-GCM) ───────── */

export interface EncryptedBlob {
  iv: string;
  tag: string;
  data: string;
}

const encKey = () => Buffer.from(env.ENCRYPTION_KEY, 'hex');

export function encryptJson(value: unknown): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function decryptJson<T = unknown>(blob: EncryptedBlob | null | undefined): T | null {
  if (!blob?.data) return null;
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const out = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
  return JSON.parse(out.toString('utf8')) as T;
}
