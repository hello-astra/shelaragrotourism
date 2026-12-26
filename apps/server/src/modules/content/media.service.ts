import crypto from 'node:crypto';
import sharp, { type Metadata } from 'sharp';
import type { Actor } from '@/core/context';
import { badRequest, conflict, notFound } from '@/core/errors';
import { writeAudit } from '@/modules/audit/audit.service';
import { RoomCategory } from '@/modules/rooms/rooms.models';
import { Media, Post, SiteContent } from './content.models';
import { objectStore } from './storage';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'avif', 'tiff', 'heif']);

/**
 * Validates an upload by decoding it (not by trusting its name or MIME type),
 * re-encodes it to WebP (which drops EXIF/GPS metadata and any embedded payload)
 * and stores a large and a thumbnail variant.
 */
export async function storeImage(file: { buffer: Buffer; originalname: string; size: number }, actor: Actor, alt?: string) {
  let meta: Metadata;
  try {
    meta = await sharp(file.buffer, { limitInputPixels: 60_000_000 }).metadata();
  } catch {
    throw badRequest('INVALID_IMAGE', 'The file is not a supported image');
  }
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) throw badRequest('INVALID_IMAGE', 'Only JPEG, PNG, WebP, AVIF or HEIC images are allowed');
  if ((meta.width ?? 0) < 200 || (meta.height ?? 0) < 150) throw badRequest('IMAGE_TOO_SMALL', 'Images must be at least 200×150 pixels');

  const base = sharp(file.buffer, { limitInputPixels: 60_000_000 }).rotate();
  const large = await base.clone().resize({ width: 2200, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const thumb = await base.clone().resize({ width: 520, withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();

  const now = new Date();
  const id = crypto.randomBytes(12).toString('hex');
  const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const key = `${folder}/${id}.webp`;
  const url = await objectStore.put(key, large.data, 'image/webp');
  const thumbUrl = await objectStore.put(`${folder}/${id}-thumb.webp`, thumb, 'image/webp');

  const media = await Media.create({
    key,
    url,
    thumbUrl,
    originalName: file.originalname.slice(0, 200),
    mimeType: 'image/webp',
    size: large.data.length,
    width: large.info.width,
    height: large.info.height,
    alt,
    uploadedBy: { userId: actor.userId, name: actor.name },
  });
  return media.toObject();
}

/** Where an image URL is referenced (prevents deleting images still on the website). */
export async function mediaUsage(url: string): Promise<string[]> {
  const usage: string[] = [];
  const [categories, posts, site] = await Promise.all([
    RoomCategory.find({ 'images.url': url }, { name: 1 }).lean(),
    Post.find({ coverImage: url }, { title: 1 }).lean(),
    SiteContent.findById('site').lean(),
  ]);
  categories.forEach((c) => usage.push(`Room category: ${c.name}`));
  posts.forEach((p) => usage.push(`Blog post: ${p.title}`));
  if (site && JSON.stringify(site.draft).includes(url)) usage.push('Website content (draft)');
  if (site?.published && JSON.stringify(site.published).includes(url)) usage.push('Website content (published)');
  return usage;
}

export async function deleteMedia(id: string, actor: Actor) {
  const media = await Media.findById(id).lean();
  if (!media) throw notFound('Image');
  const usage = await mediaUsage(media.url);
  if (usage.length) throw conflict('MEDIA_IN_USE', 'This image is still used on the website', { usage });
  await objectStore.remove(media.key);
  await objectStore.remove(media.key.replace(/\.webp$/, '-thumb.webp'));
  await Media.deleteOne({ _id: media._id });
  await writeAudit({ actor, action: 'media.deleted', entityType: 'Media', entityId: id, entityRef: media.originalName, summary: `Deleted image ${media.originalName}` });
}
