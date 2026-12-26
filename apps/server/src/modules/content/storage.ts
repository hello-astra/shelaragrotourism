import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '@/config/env';

/**
 * Object storage abstraction. Vercel Blob when its credentials are present,
 * otherwise local disk (development and single-server deployments). Keys are
 * relative paths; URLs are returned by the store.
 */
export interface ObjectStore {
  put(key: string, data: Buffer, contentType: string): Promise<string>;
  remove(key: string): Promise<void>;
}

class LocalDiskStore implements ObjectStore {
  private root = path.resolve(env.UPLOAD_DIR);

  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }

  async put(key: string, data: Buffer): Promise<string> {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
    return `/uploads/${key.split(path.sep).join('/')}`;
  }

  async remove(key: string): Promise<void> {
    await fs.rm(this.resolve(key), { force: true });
  }
}

class VercelBlobStore implements ObjectStore {
  async put(key: string, data: Buffer, contentType: string): Promise<string> {
    const { put } = await import('@vercel/blob');
    // Keys are random and never reused, so the images can be cached for a year.
    const blob = await put(`uploads/${key}`, data, { access: 'public', contentType, addRandomSuffix: false, cacheControlMaxAge: 365 * 86_400 });
    return blob.url;
  }

  async remove(key: string): Promise<void> {
    const { del } = await import('@vercel/blob');
    await del(`uploads/${key}`);
  }
}

export const objectStore: ObjectStore = env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID ? new VercelBlobStore() : new LocalDiskStore();
