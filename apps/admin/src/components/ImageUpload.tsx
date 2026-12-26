import { ImagePlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import type { MediaDTO } from '@hms/shared';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/query';
import { shrinkImage } from '@/lib/shrink-image';
import { Button } from './ui';

/** Uploads one or more images to the media library and returns the stored media records. */
export function ImageUploadButton({ onUploaded, multiple = true, label = 'Upload images', size = 'md' }: { onUploaded: (media: MediaDTO[]) => void; multiple?: boolean; label?: string; size?: 'sm' | 'md' }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const done: MediaDTO[] = [];
    for (const file of Array.from(files)) {
      const fd = new FormData();
      try {
        fd.append('file', await shrinkImage(file), file.name);
        done.push(await api<MediaDTO>('/admin/media', { method: 'POST', body: fd }));
      } catch (err) {
        toast.error(`${file.name}: ${errorMessage(err)}`);
      }
    }
    setBusy(false);
    if (input.current) input.current.value = '';
    if (done.length) {
      toast.success(`${done.length} image${done.length > 1 ? 's' : ''} uploaded`);
      onUploaded(done);
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic" multiple={multiple} className="hidden" onChange={(e) => void upload(e.target.files)} />
      <Button size={size} icon={ImagePlus} loading={busy} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}
