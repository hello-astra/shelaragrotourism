import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Globe, RotateCcw, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { HIGHLIGHT_ICONS, type SiteContentDTO, type SiteContentStateDTO } from '@hms/shared';
import { ImageUploadButton } from '@/components/ImageUpload';
import { CategoryPicker } from '@/components/pickers';
import { confirmAction } from '@/components/overlay';
import { Badge, Button, Card, Field, Input, Loading, ErrorState, Notice, Textarea } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { errorMessage } from '@/lib/query';
import { ImageField, ListEditor, openOnWebsite, TagInput } from './shared';

const ICON_HINT = 'Pick one of the icons the website can show (start typing to see the list).';

/** Suggestions for icon fields: exactly the names the website renders. */
export function HighlightIconOptions() {
  return (
    <datalist id="highlight-icon-names">
      {HIGHLIGHT_ICONS.map((name) => (
        <option key={name} value={name} />
      ))}
    </datalist>
  );
}

function normalise(c: SiteContentDTO): SiteContentDTO {
  return {
    ...c,
    brand: { logoUrl: '', faviconUrl: '', ...c.brand },
    hero: { banners: c.hero?.banners ?? [] },
    intro: { eyebrow: '', imageUrl: '', ...c.intro },
    highlights: c.highlights ?? [],
    amenities: c.amenities ?? [],
    gallery: c.gallery ?? [],
    featuredCategoryIds: c.featuredCategoryIds ?? [],
    contact: { whatsapp: '', mapEmbedUrl: '', latitude: null, longitude: null, ...c.contact },
    social: { instagram: '', facebook: '', x: '', youtube: '', tripadvisor: '', ...c.social },
    seo: { ...c.seo, ogImage: c.seo?.ogImage ?? '', keywords: c.seo?.keywords ?? [] },
    policies: { ...c.policies, houseRules: c.policies?.houseRules ?? [] },
    footer: { about: c.footer?.about ?? '' },
  };
}

/** Removes empty optional strings that the API would reject in some URL fields. */
function toPayload(c: SiteContentDTO): SiteContentDTO {
  const social = Object.fromEntries(Object.entries(c.social).filter(([, v]) => v)) as SiteContentDTO['social'];
  return {
    ...c,
    social,
    hero: { banners: c.hero.banners.map((b) => ({ ...b, subtitle: b.subtitle || undefined, ctaLabel: b.ctaLabel || undefined, ctaLink: b.ctaLink || undefined })) },
    contact: { ...c.contact, latitude: c.contact.latitude ?? null, longitude: c.contact.longitude ?? null },
  };
}

export default function SiteEditor() {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ['site-content'], queryFn: () => api<SiteContentStateDTO>('/admin/content/site') });
  const categories = useQuery({ queryKey: ['categories-summary'], queryFn: () => api<{ _id: string; name: string }[]>('/admin/inventory/categories-summary') });
  const [draft, setDraft] = useState<SiteContentDTO | null>(null);
  const [busy, setBusy] = useState<'save' | 'publish' | 'discard' | 'preview' | null>(null);
  const [errors, setErrors] = useState<{ path: string; message: string }[]>([]);

  useEffect(() => {
    if (state.data) setDraft(normalise(state.data.draft));
  }, [state.data]);

  const savedJson = useMemo(() => (state.data ? JSON.stringify(toPayload(normalise(state.data.draft))) : ''), [state.data]);
  const dirty = !!draft && JSON.stringify(toPayload(draft)) !== savedJson;

  if (!state.data || !draft) return state.isError ? <ErrorState error={state.error} onRetry={() => void state.refetch()} /> : <Loading />;
  const set = <K extends keyof SiteContentDTO>(key: K, value: SiteContentDTO[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  const saveDraft = async (): Promise<boolean> => {
    setErrors([]);
    try {
      const next = await api<SiteContentStateDTO>('/admin/content/site/draft', { method: 'PUT', body: toPayload(draft) });
      qc.setQueryData(['site-content'], next);
      return true;
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.details)) setErrors(err.details as { path: string; message: string }[]);
      toast.error(errorMessage(err));
      return false;
    }
  };

  const run = async (kind: 'save' | 'publish' | 'discard' | 'preview') => {
    setBusy(kind);
    try {
      if (kind === 'save') {
        if (await saveDraft()) toast.success('Draft saved — not visible on the website until published');
      } else if (kind === 'preview') {
        if (!dirty || (await saveDraft())) await openOnWebsite('/');
      } else if (kind === 'publish') {
        if (dirty && !(await saveDraft())) return;
        if (!(await confirmAction({ title: 'Publish to the website?', message: 'Guests will see the current draft immediately.', confirmLabel: 'Publish' }))) return;
        const next = await api<SiteContentStateDTO>('/admin/content/site/publish', { method: 'POST' });
        qc.setQueryData(['site-content'], next);
        void qc.invalidateQueries({ queryKey: ['brand'] });
        toast.success('Published');
      } else if (kind === 'discard') {
        if (!(await confirmAction({ title: 'Discard draft changes?', message: 'The draft is reset to the published version. Unsaved edits are lost too.', tone: 'danger', confirmLabel: 'Discard' }))) return;
        const next = await api<SiteContentStateDTO>('/admin/content/site/discard', { method: 'POST' });
        qc.setQueryData(['site-content'], next);
        setDraft(normalise(next.draft));
        toast.success('Draft reset to the published version');
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const s = state.data;
  return (
    <div className="space-y-6">
      <div className="sticky top-14 z-10 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {dirty ? <Badge tone="amber">Unsaved changes</Badge> : s.hasUnpublishedChanges ? <Badge tone="indigo">Draft differs from website</Badge> : <Badge tone="emerald">Website is up to date</Badge>}
          <span className="text-xs text-slate-500">{s.publishedAt ? `Published ${fmtDateTime(s.publishedAt)}${s.publishedBy ? ` by ${s.publishedBy.name}` : ''}` : 'Never published'}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={RotateCcw} disabled={!s.published} loading={busy === 'discard'} onClick={() => run('discard')}>
            Discard draft
          </Button>
          <Button size="sm" icon={Eye} loading={busy === 'preview'} onClick={() => run('preview')}>
            Preview
          </Button>
          <Button size="sm" icon={Save} disabled={!dirty} loading={busy === 'save'} onClick={() => run('save')}>
            Save draft
          </Button>
          <Button size="sm" variant="primary" icon={Globe} disabled={!dirty && !s.hasUnpublishedChanges} loading={busy === 'publish'} onClick={() => run('publish')}>
            Publish
          </Button>
        </div>
      </div>

      {errors.length ? (
        <Notice tone="rose">
          <p className="font-medium">Fix these fields before saving:</p>
          <ul className="mt-1 list-disc pl-5">
            {errors.slice(0, 10).map((e, i) => (
              <li key={i}>
                <span className="font-mono text-xs">{e.path}</span>: {e.message}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Brand">
          <div className="space-y-3">
            <Field label="Hotel name">
              <Input value={draft.brand.hotelName} onChange={(e) => set('brand', { ...draft.brand, hotelName: e.target.value })} />
            </Field>
            <Field label="Tagline">
              <Input value={draft.brand.tagline} onChange={(e) => set('brand', { ...draft.brand, tagline: e.target.value })} />
            </Field>
            <Field label="Logo">
              <ImageField value={draft.brand.logoUrl} onChange={(v) => set('brand', { ...draft.brand, logoUrl: v })} label="Logo URL" />
            </Field>
            <Field label="Favicon">
              <ImageField value={draft.brand.faviconUrl} onChange={(v) => set('brand', { ...draft.brand, faviconUrl: v })} label="Favicon URL" />
            </Field>
          </div>
        </Card>

        <Card title="Introduction">
          <div className="space-y-3">
            <Field label="Eyebrow">
              <Input value={draft.intro.eyebrow ?? ''} onChange={(e) => set('intro', { ...draft.intro, eyebrow: e.target.value })} />
            </Field>
            <Field label="Title">
              <Input value={draft.intro.title} onChange={(e) => set('intro', { ...draft.intro, title: e.target.value })} />
            </Field>
            <Field label="Body">
              <Textarea rows={5} value={draft.intro.body} onChange={(e) => set('intro', { ...draft.intro, body: e.target.value })} />
            </Field>
            <Field label="Image">
              <ImageField value={draft.intro.imageUrl} onChange={(v) => set('intro', { ...draft.intro, imageUrl: v })} />
            </Field>
          </div>
        </Card>

        <Card title="Hero banners" description="Shown as a slow cross-fade at the top of the home page (max 8)." className="xl:col-span-2">
          <ListEditor
            items={draft.hero.banners}
            onChange={(banners) => set('hero', { banners })}
            max={8}
            empty="No banners yet — the home page shows the introduction instead."
            addLabel="Add banner"
            onAdd={() => ({ id: crypto.randomUUID().slice(0, 8), imageUrl: '', title: '', subtitle: '', ctaLabel: 'Check availability', ctaLink: '/rooms' })}
            render={(b, update) => (
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Image" className="md:col-span-2">
                  <ImageField value={b.imageUrl} onChange={(v) => update({ imageUrl: v })} />
                </Field>
                <Field label="Title">
                  <Input value={b.title} onChange={(e) => update({ title: e.target.value })} />
                </Field>
                <Field label="Subtitle">
                  <Input value={b.subtitle ?? ''} onChange={(e) => update({ subtitle: e.target.value })} />
                </Field>
                <Field label="Button label">
                  <Input value={b.ctaLabel ?? ''} onChange={(e) => update({ ctaLabel: e.target.value })} />
                </Field>
                <Field label="Button link" hint="e.g. /rooms or /contact">
                  <Input value={b.ctaLink ?? ''} onChange={(e) => update({ ctaLink: e.target.value })} />
                </Field>
              </div>
            )}
          />
        </Card>

        <Card title="Highlights" description="Short feature cards (icon, title, text), max 12.">
          <HighlightIconOptions />
          <ListEditor
            items={draft.highlights}
            onChange={(highlights) => set('highlights', highlights)}
            max={12}
            empty="No highlights yet."
            addLabel="Add highlight"
            onAdd={() => ({ icon: 'Sparkles', title: '', description: '' })}
            render={(h, update) => (
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                <Field label="Icon" hint={ICON_HINT}>
                  <Input list="highlight-icon-names" value={h.icon} onChange={(e) => update({ icon: e.target.value })} />
                </Field>
                <Field label="Title">
                  <Input value={h.title} onChange={(e) => update({ title: e.target.value })} />
                </Field>
                <Field label="Description" className="sm:col-span-2">
                  <Textarea rows={2} value={h.description} onChange={(e) => update({ description: e.target.value })} />
                </Field>
              </div>
            )}
          />
        </Card>

        <div className="space-y-6">
          <Card title="Hotel amenities">
            <TagInput value={draft.amenities} onChange={(v) => set('amenities', v)} placeholder="e.g. Heated pool" />
          </Card>
          <Card title="Featured room categories" description="Shown on the home page in this order.">
            <CategoryPicker categories={categories.data ?? []} value={draft.featuredCategoryIds} onChange={(v) => set('featuredCategoryIds', v)} emptyLabel="Featured flags on categories are used" />
          </Card>
        </div>

        <Card title="Photo gallery" className="xl:col-span-2" actions={<ImageUploadButton size="sm" onUploaded={(m) => set('gallery', [...draft.gallery, ...m.map((x) => ({ url: x.url, alt: x.alt ?? '' }))])} />}>
          {draft.gallery.length ? (
            <ul className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {draft.gallery.map((g, i) => (
                <li key={`${g.url}-${i}`} className="overflow-hidden rounded-md border border-slate-200">
                  <img src={g.url} alt={g.alt ?? ''} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                  <div className="space-y-2 p-2">
                    <Input value={g.alt ?? ''} placeholder="Alt text" onChange={(e) => set('gallery', draft.gallery.map((x, n) => (n === i ? { ...x, alt: e.target.value } : x)))} aria-label={`Alt text ${i + 1}`} />
                    <div className="flex justify-between">
                      <span className="flex gap-1">
                        <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => set('gallery', swap(draft.gallery, i, i - 1))}>
                          ←
                        </Button>
                        <Button size="sm" variant="ghost" disabled={i === draft.gallery.length - 1} onClick={() => set('gallery', swap(draft.gallery, i, i + 1))}>
                          →
                        </Button>
                      </span>
                      <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => set('gallery', draft.gallery.filter((_, n) => n !== i))}>
                        Remove
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No photos yet.</p>
          )}
        </Card>

        <Card title="Contact & location">
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ['phone', 'Phone'],
                ['email', 'Email'],
                ['whatsapp', 'WhatsApp'],
                ['addressLine', 'Address'],
                ['city', 'City'],
                ['state', 'State'],
                ['postalCode', 'PIN code'],
                ['country', 'Country'],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={label}>
                <Input value={(draft.contact[key] as string | undefined) ?? ''} onChange={(e) => set('contact', { ...draft.contact, [key]: e.target.value })} />
              </Field>
            ))}
            <Field label="Google Maps embed URL" hint="Maps → Share → Embed a map → copy the src URL" className="sm:col-span-2">
              <Input value={draft.contact.mapEmbedUrl ?? ''} onChange={(e) => set('contact', { ...draft.contact, mapEmbedUrl: e.target.value })} placeholder="https://www.google.com/maps/embed?pb=…" />
            </Field>
            <Field label="Latitude">
              <Input type="number" step="0.0001" value={draft.contact.latitude ?? ''} onChange={(e) => set('contact', { ...draft.contact, latitude: e.target.value === '' ? null : Number(e.target.value) })} />
            </Field>
            <Field label="Longitude">
              <Input type="number" step="0.0001" value={draft.contact.longitude ?? ''} onChange={(e) => set('contact', { ...draft.contact, longitude: e.target.value === '' ? null : Number(e.target.value) })} />
            </Field>
          </div>
        </Card>

        <div className="space-y-6">
          <Card title="Social links" description="Full https:// links">
            <div className="grid gap-3 sm:grid-cols-2">
              {(['instagram', 'facebook', 'x', 'youtube', 'tripadvisor'] as const).map((k) => (
                <Field key={k} label={k === 'x' ? 'X (Twitter)' : k[0].toUpperCase() + k.slice(1)}>
                  <Input value={draft.social[k] ?? ''} onChange={(e) => set('social', { ...draft.social, [k]: e.target.value })} placeholder="https://" />
                </Field>
              ))}
            </div>
          </Card>
          <Card title="Footer">
            <Field label="About text">
              <Textarea rows={3} value={draft.footer.about} onChange={(e) => set('footer', { about: e.target.value })} />
            </Field>
          </Card>
        </div>

        <Card title="Search engines (SEO)">
          <div className="space-y-3">
            <Field label="Page title" hint={`${draft.seo.title.length}/120`}>
              <Input value={draft.seo.title} maxLength={120} onChange={(e) => set('seo', { ...draft.seo, title: e.target.value })} />
            </Field>
            <Field label="Meta description" hint={`${draft.seo.description.length}/300`}>
              <Textarea rows={3} maxLength={300} value={draft.seo.description} onChange={(e) => set('seo', { ...draft.seo, description: e.target.value })} />
            </Field>
            <Field label="Keywords">
              <TagInput value={draft.seo.keywords} onChange={(v) => set('seo', { ...draft.seo, keywords: v })} />
            </Field>
            <Field label="Social share image">
              <ImageField value={draft.seo.ogImage} onChange={(v) => set('seo', { ...draft.seo, ogImage: v })} />
            </Field>
          </div>
        </Card>

        <Card title="Policies">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Check-in time (display)">
                <Input value={draft.policies.checkInTime} onChange={(e) => set('policies', { ...draft.policies, checkInTime: e.target.value })} />
              </Field>
              <Field label="Check-out time (display)">
                <Input value={draft.policies.checkOutTime} onChange={(e) => set('policies', { ...draft.policies, checkOutTime: e.target.value })} />
              </Field>
            </div>
            <Field label="Cancellation summary" hint="The enforced rules live in Settings → Cancellation">
              <Textarea rows={3} value={draft.policies.cancellationSummary} onChange={(e) => set('policies', { ...draft.policies, cancellationSummary: e.target.value })} />
            </Field>
            <Field label="House rules">
              <ListEditor
                items={draft.policies.houseRules.map((r) => ({ text: r }))}
                onChange={(rules) => set('policies', { ...draft.policies, houseRules: rules.map((r) => r.text) })}
                empty="No house rules."
                addLabel="Add rule"
                onAdd={() => ({ text: '' })}
                render={(r, update) => <Input value={r.text} onChange={(e) => update({ text: e.target.value })} aria-label="House rule" />}
              />
            </Field>
          </div>
        </Card>
      </div>
    </div>
  );
}

function swap<T>(items: T[], a: number, b: number): T[] {
  const next = [...items];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
