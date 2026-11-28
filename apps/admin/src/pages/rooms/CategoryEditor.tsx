import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, Link2, Trash2, X } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { RoomCategoryDTO } from '@hms/shared';
import { ImageUploadButton } from '@/components/ImageUpload';
import { confirmAction } from '@/components/overlay';
import { Button, Card, Checkbox, ErrorState, Field, Input, Loading, MoneyInput, Notice, PageHeader, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { toPaise, toRupeesInput } from '@/lib/format';
import { errorMessage } from '@/lib/query';

interface FormState {
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  bedType: string;
  sizeSqft: string;
  view: string;
  baseOccupancy: number;
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  basePrice: string;
  weekendPrice: string;
  extraAdultPrice: string;
  extraChildPrice: string;
  amenities: string[];
  images: { url: string; alt?: string; mediaId?: string }[];
  isActive: boolean;
  featured: boolean;
  sortOrder: number;
}

const EMPTY: FormState = {
  name: '',
  slug: '',
  shortDescription: '',
  description: '',
  bedType: '',
  sizeSqft: '',
  view: '',
  baseOccupancy: 2,
  maxAdults: 2,
  maxChildren: 1,
  maxOccupancy: 3,
  basePrice: '',
  weekendPrice: '',
  extraAdultPrice: '0',
  extraChildPrice: '0',
  amenities: [],
  images: [],
  isActive: true,
  featured: false,
  sortOrder: 0,
};

function fromDto(c: RoomCategoryDTO): FormState {
  return {
    name: c.name,
    slug: c.slug,
    shortDescription: c.shortDescription,
    description: c.description,
    bedType: c.bedType ?? '',
    sizeSqft: c.sizeSqft ? String(c.sizeSqft) : '',
    view: c.view ?? '',
    baseOccupancy: c.baseOccupancy,
    maxAdults: c.maxAdults,
    maxChildren: c.maxChildren,
    maxOccupancy: c.maxOccupancy,
    basePrice: toRupeesInput(c.basePrice),
    weekendPrice: c.weekendPrice != null ? toRupeesInput(c.weekendPrice) : '',
    extraAdultPrice: toRupeesInput(c.extraAdultPrice),
    extraChildPrice: toRupeesInput(c.extraChildPrice),
    amenities: c.amenities,
    images: c.images.map((i) => ({ url: i.url, alt: i.alt, mediaId: i.mediaId })),
    isActive: c.isActive,
    featured: c.featured,
    sortOrder: c.sortOrder,
  };
}

export default function CategoryEditor() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const can = useCan();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [amenity, setAmenity] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const category = useQuery({ queryKey: ['category', id], queryFn: () => api<RoomCategoryDTO>(`/admin/rooms/categories/${id}`), enabled: !isNew });
  useEffect(() => {
    if (category.data) setForm(fromDto(category.data));
  }, [category.data]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const addAmenity = (e?: KeyboardEvent) => {
    if (e && e.key !== 'Enter' && e.key !== ',') return;
    e?.preventDefault();
    const value = amenity.trim();
    if (value && !form.amenities.includes(value)) set('amenities', [...form.amenities, value]);
    setAmenity('');
  };

  const moveImage = (index: number, delta: number) => {
    const images = [...form.images];
    const [img] = images.splice(index, 1);
    images.splice(index + delta, 0, img);
    set('images', images);
  };

  const validate = (): string | null => {
    if (form.name.trim().length < 2) return 'Enter a category name.';
    if (!(toPaise(form.basePrice) >= 0)) return 'Enter the weekday price.';
    if (form.weekendPrice && !(toPaise(form.weekendPrice) >= 0)) return 'Check the weekend price.';
    if (form.maxAdults > form.maxOccupancy) return 'Max adults cannot exceed max occupancy.';
    if (form.baseOccupancy > form.maxOccupancy) return 'Base occupancy cannot exceed max occupancy.';
    return null;
  };

  const save = async () => {
    const invalid = validate();
    if (invalid) return setError(invalid);
    setError(null);
    setSaving(true);
    const body = {
      name: form.name.trim(),
      ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
      shortDescription: form.shortDescription.trim(),
      description: form.description.trim(),
      bedType: form.bedType.trim() || undefined,
      sizeSqft: form.sizeSqft ? Number(form.sizeSqft) : undefined,
      view: form.view.trim() || undefined,
      baseOccupancy: form.baseOccupancy,
      maxAdults: form.maxAdults,
      maxChildren: form.maxChildren,
      maxOccupancy: form.maxOccupancy,
      basePrice: toPaise(form.basePrice),
      weekendPrice: form.weekendPrice ? toPaise(form.weekendPrice) : null,
      extraAdultPrice: toPaise(form.extraAdultPrice || '0'),
      extraChildPrice: toPaise(form.extraChildPrice || '0'),
      amenities: form.amenities,
      images: form.images.map((i) => ({ url: i.url, ...(i.alt ? { alt: i.alt } : {}), ...(i.mediaId ? { mediaId: i.mediaId } : {}) })),
      isActive: form.isActive,
      featured: form.featured,
      sortOrder: form.sortOrder,
    };
    try {
      const saved = isNew
        ? await api<RoomCategoryDTO>('/admin/rooms/categories', { method: 'POST', body })
        : await api<RoomCategoryDTO>(`/admin/rooms/categories/${id}`, { method: 'PATCH', body });
      toast.success(isNew ? 'Category created' : 'Category saved');
      ['categories', 'categories-summary', 'inventory', 'category'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
      if (isNew) navigate(`/rooms/categories/${saved._id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await confirmAction({ title: `Delete ${form.name}?`, message: 'Only possible when the category has no rooms and no bookings.', tone: 'danger', confirmLabel: 'Delete' }))) return;
    try {
      await api(`/admin/rooms/categories/${id}`, { method: 'DELETE' });
      toast.success('Category deleted');
      void qc.invalidateQueries({ queryKey: ['categories'] });
      navigate('/rooms');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  if (!isNew && category.isPending) return <Loading />;
  if (!isNew && category.isError) return <ErrorState error={category.error} onRetry={() => void category.refetch()} />;
  const editable = can('rooms:manage');

  return (
    <div>
      <Link to="/rooms" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Rooms
      </Link>
      <PageHeader
        title={isNew ? 'New room category' : form.name || 'Room category'}
        description="Everything guests see on the website for this room type, plus its occupancy limits and base prices"
        actions={
          editable ? (
            <>
              {!isNew ? (
                <Button variant="ghost" className="text-rose-600" icon={Trash2} onClick={remove}>
                  Delete
                </Button>
              ) : null}
              <Button variant="primary" loading={saving} onClick={save}>
                {isNew ? 'Create category' : 'Save changes'}
              </Button>
            </>
          ) : null
        }
      />
      {error ? (
        <Notice tone="rose" className="mb-4">
          {error}
        </Notice>
      ) : null}
      <fieldset disabled={!editable} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Card title="Description">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" required>
                <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={80} />
              </Field>
              <Field label="URL slug" hint="Leave empty to generate from the name">
                <Input value={form.slug} onChange={(e) => set('slug', e.target.value)} maxLength={80} />
              </Field>
              <Field label="Short description" hint="Shown on room cards (max 300)" className="sm:col-span-2">
                <Input value={form.shortDescription} onChange={(e) => set('shortDescription', e.target.value)} maxLength={300} />
              </Field>
              <Field label="Full description" className="sm:col-span-2">
                <Textarea rows={6} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={5000} />
              </Field>
              <Field label="Bed type">
                <Input value={form.bedType} onChange={(e) => set('bedType', e.target.value)} />
              </Field>
              <Field label="Size (sq ft)">
                <Input type="number" min={0} value={form.sizeSqft} onChange={(e) => set('sizeSqft', e.target.value)} />
              </Field>
              <Field label="View">
                <Input value={form.view} onChange={(e) => set('view', e.target.value)} />
              </Field>
            </div>
          </Card>

          <Card
            title="Photographs"
            description="The first photo is the cover. Uploads are re-encoded and stripped of metadata."
            actions={<ImageUploadButton onUploaded={(media) => set('images', [...form.images, ...media.map((m) => ({ url: m.url, alt: m.alt ?? form.name, mediaId: m._id }))])} />}
          >
            {form.images.length ? (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {form.images.map((img, i) => (
                  <li key={`${img.url}-${i}`} className="overflow-hidden rounded-lg border border-slate-200">
                    <div className="relative aspect-[4/3] bg-slate-100">
                      <img src={img.url} alt={img.alt ?? ''} className="h-full w-full object-cover" loading="lazy" />
                      {i === 0 ? <span className="absolute left-2 top-2 rounded bg-slate-900/70 px-1.5 py-0.5 text-[11px] font-medium text-white">Cover</span> : null}
                    </div>
                    <div className="space-y-2 p-2">
                      <Input
                        value={img.alt ?? ''}
                        placeholder="Alt text (for accessibility)"
                        onChange={(e) => set('images', form.images.map((x, n) => (n === i ? { ...x, alt: e.target.value } : x)))}
                        aria-label={`Alt text for photo ${i + 1}`}
                      />
                      <div className="flex justify-between">
                        <span className="flex gap-1">
                          <Button size="icon" variant="ghost" disabled={i === 0} onClick={() => moveImage(i, -1)} aria-label="Move earlier">
                            <ArrowUp className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" disabled={i === form.images.length - 1} onClick={() => moveImage(i, 1)} aria-label="Move later">
                            <ArrowDown className="h-4 w-4" />
                          </Button>
                        </span>
                        <Button size="icon" variant="ghost" className="text-rose-600" onClick={() => set('images', form.images.filter((_, n) => n !== i))} aria-label="Remove photo">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No photos yet. Upload the hotel’s own photography for this room type.</p>
            )}
            <div className="mt-4 flex gap-2">
              <Input placeholder="…or paste an https image URL" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} aria-label="Image URL" />
              <Button
                icon={Link2}
                disabled={!/^https:\/\//.test(imageUrl.trim())}
                onClick={() => {
                  set('images', [...form.images, { url: imageUrl.trim(), alt: form.name }]);
                  setImageUrl('');
                }}
              >
                Add URL
              </Button>
            </div>
          </Card>

          <Card title="Amenities">
            <div className="flex flex-wrap gap-1.5">
              {form.amenities.map((a) => (
                <span key={a} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-1 pl-2.5 pr-1 text-xs text-slate-700">
                  {a}
                  <button type="button" className="rounded-full p-0.5 hover:bg-slate-200" onClick={() => set('amenities', form.amenities.filter((x) => x !== a))} aria-label={`Remove ${a}`}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Input placeholder="Type an amenity and press Enter" value={amenity} onChange={(e) => setAmenity(e.target.value)} onKeyDown={addAmenity} aria-label="New amenity" />
              <Button onClick={() => addAmenity()} disabled={!amenity.trim()}>
                Add
              </Button>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Occupancy">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Base occupancy" hint="Guests included in the rate">
                <Input type="number" min={1} max={10} value={form.baseOccupancy} onChange={(e) => set('baseOccupancy', Number(e.target.value))} />
              </Field>
              <Field label="Max occupancy">
                <Input type="number" min={1} max={12} value={form.maxOccupancy} onChange={(e) => set('maxOccupancy', Number(e.target.value))} />
              </Field>
              <Field label="Max adults">
                <Input type="number" min={1} max={10} value={form.maxAdults} onChange={(e) => set('maxAdults', Number(e.target.value))} />
              </Field>
              <Field label="Max children">
                <Input type="number" min={0} max={10} value={form.maxChildren} onChange={(e) => set('maxChildren', Number(e.target.value))} />
              </Field>
            </div>
          </Card>
          <Card title="Prices" description="Per room per night. Seasonal and date rules live under Pricing.">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Weekday price" required>
                <MoneyInput value={form.basePrice} onChange={(e) => set('basePrice', e.target.value)} />
              </Field>
              <Field label="Weekend price" hint="Empty = weekday price">
                <MoneyInput value={form.weekendPrice} onChange={(e) => set('weekendPrice', e.target.value)} />
              </Field>
              <Field label="Extra adult / night">
                <MoneyInput value={form.extraAdultPrice} onChange={(e) => set('extraAdultPrice', e.target.value)} />
              </Field>
              <Field label="Extra child / night">
                <MoneyInput value={form.extraChildPrice} onChange={(e) => set('extraChildPrice', e.target.value)} />
              </Field>
            </div>
          </Card>
          <Card title="Visibility">
            <div className="space-y-3">
              <Checkbox label="Bookable on the website" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} />
              <Checkbox label="Featured on the home page" checked={form.featured} onChange={(e) => set('featured', e.target.checked)} />
              <Field label="Sort order" hint="Lower numbers appear first">
                <Input type="number" value={form.sortOrder} onChange={(e) => set('sortOrder', Number(e.target.value))} />
              </Field>
            </div>
          </Card>
        </div>
      </fieldset>
    </div>
  );
}
