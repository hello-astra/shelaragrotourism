/** Vercel rejects request bodies over 4.5 MB; leave room for the rest of the form. */
const MAX_BYTES = 4 * 1024 * 1024;
/** The server stores images at most 2200 px wide, so nothing visible is lost. */
const MAX_WIDTH = 2200;

/** Scales a large photo down before upload. Formats the browser can't decode (often HEIC) are sent unchanged. */
export async function shrinkImage(file: File): Promise<Blob> {
  if (file.size <= MAX_BYTES) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, MAX_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.9, 0.75, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  return file;
}
