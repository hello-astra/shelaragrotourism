import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '@/config/env';

/**
 * Object storage abstraction. Local disk in development and single-server
 * deployments; an S3-compatible implementation can replace it without touching
 * callers (keys are relative paths, URLs are returned by the store).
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

export const objectStore: ObjectStore = new LocalDiskStore();
