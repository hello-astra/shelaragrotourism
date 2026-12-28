import { formatMoney, type BannerDTO } from '@hms/shared';
import { Check, Mail, MapPin, MessageCircle, Pause, Phone, Play, Quote } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { BrandName } from '@/components/layout/Brand';
import { RoomCard } from '@/components/rooms/RoomCard';
import { SearchBar } from '@/components/search/SearchBar';
import { ButtonLink } from '@/components/ui/Button';
import { Lightbox } from '@/components/ui/Media';
import { Reveal, SectionHeading } from '@/components/ui/Reveal';
import { Stars } from '@/components/ui/Stepper';
import { cn, sized } from '@/lib/format';
import { HighlightIcon } from '@/lib/icons';
import { useCategories, usePromotions, useSite, useTestimonials } from '@/lib/queries';
import { usePageMeta } from '@/lib/seo';

function Hero({ banners, hotelName, tagline }: { banners: BannerDTO[]; hotelName: string; tagline: string }) {
  const reduce = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = banners.length;
  useEffect(() => {
    if (paused || reduce || count < 2) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % count), 7000);
    return () => clearInterval(t);
  }, [paused, reduce, count]);
  const banner = banners[index];
  const showsName = !banner || banner.title === hotelName;

  return (
    <section aria-roledescription="carousel" aria-label="Welcome" className="relative flex min-h-[100svh] flex-col justify-end overflow-hidden bg-forest-dark text-white">
      <AnimatePresence initial={false}>
        {banner && (
          <motion.img
            key={banner.id + index}
            src={sized(banner.imageUrl, 2400)}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            initial={{ opacity: 0, scale: reduce ? 1 : 1.08 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ opacity: { duration: 1.4, ease: 'easeOut' }, scale: { duration: 9, ease: 'linear' } }}
            fetchPriority={index === 0 ? 'high' : 'auto'}
          />
        )}
      </AnimatePresence>
      <div className="absolute inset-0 bg-gradient-to-b from-ink/45 via-ink/15 to-ink/65" aria-hidden="true" />

      <div className="container-page relative z-10 pb-10 pt-40 md:pb-14">
        <AnimatePresence mode="wait">
          <motion.div key={index} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} className="max-w-3xl">
            {/* The hotel's own name is laid out like the logo, subtitle underneath; a banner's title has it above. */}
            {showsName ? (
              <>
                <h1>
                  <BrandName name={hotelName} className="block text-[5rem] leading-[0.75] tracking-normal sm:text-[7rem] lg:text-[8.5rem]" />
                </h1>
                {tagline && <p className="eyebrow mt-4 text-white/85">{tagline}</p>}
              </>
            ) : (
              <>
                <p className="eyebrow mb-5 text-white/85">{tagline || hotelName}</p>
                <h1 className="text-5xl leading-[0.98] sm:text-6xl lg:text-7xl">{banner.title}</h1>
              </>
            )}
            {banner?.subtitle && !(showsName && banner.subtitle === tagline) && <p className="mt-6 max-w-xl text-lg leading-relaxed text-white/85">{banner.subtitle}</p>}
            {banner?.ctaLabel && banner.ctaLink && (
              <Link to={banner.ctaLink} className="eyebrow mt-7 inline-flex items-center gap-2 border-b border-white/60 pb-1 text-white transition-colors hover:border-white">
                {banner.ctaLabel} <span aria-hidden="true">→</span>
              </Link>
            )}
          </motion.div>
        </AnimatePresence>

        <SearchBar className="mt-12 max-w-4xl text-ink" />

        {count > 1 && (
          <div className="mt-8 flex items-center gap-4">
            <button type="button" onClick={() => setPaused((p) => !p)} className="grid h-9 w-9 place-items-center rounded-full border border-white/50 hover:bg-white/10" aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}>
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
            <div className="flex gap-2">
              {banners.map((b, i) => (
                <button key={b.id} type="button" onClick={() => setIndex(i)} aria-label={`Show slide ${i + 1}: ${b.title}`} aria-current={i === index} className={cn('h-0.5 transition-all duration-500', i === index ? 'w-12 bg-white' : 'w-6 bg-white/45 hover:bg-white/70')} />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default function HomePage() {
  const { data: site } = useSite();
  const categories = useCategories();
  const promotions = usePromotions();
  const testimonials = useTestimonials();
  const location = useLocation();
  const [lightbox, setLightbox] = useState<number | null>(null);
  usePageMeta();

  useEffect(() => {
    if (!location.hash) return;
    const el = document.getElementById(location.hash.slice(1));
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }, [location.hash]);

  const content = site!.content;
  const featured = useMemo(() => {
    const all = categories.data ?? [];
    const ids = content.featuredCategoryIds;
    const picked = ids.map((id) => all.find((c) => c._id === id)).filter((c): c is NonNullable<typeof c> => !!c);
    return (picked.length ? picked : all).slice(0, 3);
  }, [categories.data, content.featuredCategoryIds]);

  const banners = content.hero.banners.length
    ? content.hero.banners
    : content.gallery.slice(0, 1).map((g, i) => ({ id: `g${i}`, imageUrl: g.url, title: content.brand.hotelName, subtitle: content.brand.tagline }));
  const contact = content.contact;
  const mapUrl = contact.mapEmbedUrl || (contact.latitude != null && contact.longitude != null ? `https://maps.google.com/maps?q=${contact.latitude},${contact.longitude}&z=14&output=embed` : '');
  const address = [contact.addressLine, contact.city, contact.state, contact.postalCode, contact.country].filter(Boolean).join(', ');
  const whatsapp = contact.whatsapp?.replace(/\D/g, '');

  return (
    <>
      <Hero banners={banners} hotelName={content.brand.hotelName} tagline={content.brand.tagline} />

      {/* Introduction */}
      {(content.intro.title || content.intro.body) && (
        <section className="container-page grid items-center gap-14 py-24 md:py-32 lg:grid-cols-[1.1fr_1fr] lg:gap-24">
          <div>
            <SectionHeading eyebrow={content.intro.eyebrow} title={content.intro.title} />
            <Reveal delay={0.1}>
              <p className="mt-8 max-w-xl text-lg leading-[1.9] text-ink-soft">{content.intro.body}</p>
              <div className="mt-10 flex flex-wrap gap-4">
                <ButtonLink to="/rooms">Explore rooms</ButtonLink>
                <ButtonLink to="/contact" variant="outline">
                  Plan your visit
                </ButtonLink>
              </div>
            </Reveal>
          </div>
          {content.intro.imageUrl && (
            <Reveal delay={0.15} className="relative">
              <div className="absolute -bottom-5 -left-5 hidden h-full w-full border border-brass/50 md:block" aria-hidden="true" />
              <img src={sized(content.intro.imageUrl, 1200)} alt="" loading="lazy" className="relative aspect-[4/5] w-full object-cover" />
            </Reveal>
          )}
        </section>
      )}

      {/* Rooms */}
      {featured.length > 0 && (
        <section className="bg-ivory-deep py-24 md:py-32">
          <div className="container-page">
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <SectionHeading eyebrow="Stay" title="Our rooms" intro="Six rooms, two views: wake up to the valley from your lanai, or look out over the table top." />
              <Reveal>
                <Link to="/rooms" className="eyebrow text-brass-dark hover:underline">
                  View all rooms
                </Link>
              </Reveal>
            </div>
            <div className="mt-14 grid gap-12 md:grid-cols-2 lg:grid-cols-3 lg:gap-10">
              {featured.map((c, i) => (
                <Reveal key={c._id} delay={i * 0.08}>
                  <RoomCard category={c} />
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Highlights */}
      {content.highlights.length > 0 && (
        <section className="bg-forest py-24 text-ivory md:py-32">
          <div className="container-page">
            <SectionHeading eyebrow="Experiences" title="The little things, done properly" light align="center" />
            <div className="mt-16 grid gap-px bg-ivory/10 sm:grid-cols-2 lg:grid-cols-3">
              {content.highlights.map((h, i) => (
                <Reveal key={h.title} delay={(i % 3) * 0.08} className="bg-forest p-8 md:p-10">
                  <HighlightIcon name={h.icon} className="h-9 w-9 text-brass-light" />
                  <h3 className="mt-6 text-2xl text-ivory">{h.title}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-ivory/70">{h.description}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Amenities */}
      {content.amenities.length > 0 && (
        <section className="container-page grid gap-12 py-24 md:py-32 lg:grid-cols-[1fr_2fr]">
          <SectionHeading eyebrow="Amenities" title="Everything you need, nothing you don’t" />
          <Reveal>
            <ul className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
              {content.amenities.map((a) => (
                <li key={a} className="flex items-center gap-3 border-b border-sand pb-4 text-[0.98rem]">
                  <Check className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  {a}
                </li>
              ))}
            </ul>
          </Reveal>
        </section>
      )}

      {/* Gallery */}
      {content.gallery.length > 0 && (
        <section id="gallery" className="scroll-mt-24 bg-ivory-deep py-24 md:py-32">
          <div className="container-page">
            <SectionHeading eyebrow="Gallery" title="A look around" align="center" />
            <div className="mt-14 columns-2 gap-3 md:columns-3 md:gap-4">
              {content.gallery.map((img, i) => (
                <Reveal key={img.url + i} delay={(i % 3) * 0.05} className="mb-3 break-inside-avoid md:mb-4">
                  <button type="button" onClick={() => setLightbox(i)} className="group block w-full overflow-hidden" aria-label={`Open photo: ${img.alt ?? `photo ${i + 1}`}`}>
                    <img src={sized(img.url, 800)} alt={img.alt ?? ''} loading="lazy" className={cn('w-full object-cover transition-transform duration-[1.2s] ease-[var(--ease-luxe)] group-hover:scale-105', i % 3 === 0 ? 'aspect-[4/5]' : 'aspect-[3/2]')} />
                  </button>
                </Reveal>
              ))}
            </div>
          </div>
          <Lightbox images={content.gallery} index={lightbox} onClose={() => setLightbox(null)} onIndex={setLightbox} />
        </section>
      )}

      {/* Offers */}
      {(promotions.data?.length ?? 0) > 0 && (
        <section className="container-page py-24 md:py-32">
          <SectionHeading eyebrow="Offers" title="Reasons to book direct" />
          <div className="mt-14 grid gap-10 md:grid-cols-2">
            {promotions.data!.slice(0, 2).map((p, i) => (
              <Reveal key={p._id} delay={i * 0.08}>
                <article className="group grid h-full overflow-hidden bg-white/70 sm:grid-cols-[2fr_3fr]">
                  {p.image && <img src={sized(p.image, 700)} alt="" loading="lazy" className="aspect-[4/3] h-full w-full object-cover sm:aspect-auto" />}
                  <div className="flex flex-col p-7">
                    <p className="eyebrow text-brass-dark">{p.discount.kind === 'PERCENT' ? `${p.discount.value}% off` : `${formatMoney(p.discount.value)} off`}</p>
                    <h3 className="mt-3 text-2xl">{p.name}</h3>
                    {p.description && <p className="mt-3 text-sm leading-relaxed text-ink-soft">{p.description}</p>}
                    <Link to="/rooms" className="eyebrow mt-auto pt-6 text-ink hover:text-brass-dark">
                      Book this offer →
                    </Link>
                  </div>
                </article>
              </Reveal>
            ))}
          </div>
        </section>
      )}

      {/* Testimonials */}
      {(testimonials.data?.length ?? 0) > 0 && (
        <section className="overflow-hidden bg-forest-dark py-24 text-ivory md:py-32">
          <div className="container-page">
            <SectionHeading eyebrow="Guest stories" title="In their words" light />
            <ul className="no-scrollbar mt-14 flex snap-x snap-mandatory gap-6 overflow-x-auto pb-4" aria-label="Guest testimonials">
              {testimonials.data!.map((t) => (
                <li key={t._id} className="w-[85%] shrink-0 snap-start border border-ivory/15 p-8 sm:w-[46%] lg:w-[32%]">
                  <Quote className="h-7 w-7 text-brass-light" strokeWidth={1.2} aria-hidden="true" />
                  <blockquote className="mt-5 font-display text-2xl leading-snug text-ivory">“{t.text}”</blockquote>
                  <div className="mt-6 flex items-center justify-between gap-4">
                    <p className="text-sm">
                      <span className="font-semibold text-ivory">{t.name}</span>
                      {t.location && <span className="text-ivory/60"> · {t.location}</span>}
                    </p>
                    <Stars rating={t.rating} className="text-brass-light" />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Location */}
      {(mapUrl || address) && (
        <section className="container-page grid gap-12 py-24 md:py-32 lg:grid-cols-[1fr_1.5fr]">
          <div>
            <SectionHeading eyebrow="Location" title="Finding us" />
            <Reveal>
              <ul className="mt-8 space-y-4 text-[0.98rem]">
                {address && (
                  <li className="flex gap-3">
                    <MapPin className="mt-1 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                    {address}
                  </li>
                )}
                {contact.phone && (
                  <li className="flex gap-3">
                    <Phone className="mt-1 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                    <a href={`tel:${contact.phone.replace(/\s/g, '')}`} className="hover:underline">
                      {contact.phone}
                    </a>
                  </li>
                )}
                {contact.email && (
                  <li className="flex gap-3">
                    <Mail className="mt-1 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                    <a href={`mailto:${contact.email}`} className="hover:underline">
                      {contact.email}
                    </a>
                  </li>
                )}
                {whatsapp && (
                  <li className="flex gap-3">
                    <MessageCircle className="mt-1 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                    <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      Message us on WhatsApp
                    </a>
                  </li>
                )}
              </ul>
              <ButtonLink to="/contact" variant="outline" className="mt-10">
                Get in touch
              </ButtonLink>
            </Reveal>
          </div>
          {mapUrl && (
            <Reveal className="min-h-[360px] overflow-hidden bg-sand">
              <iframe title={`Map showing ${content.brand.hotelName}`} src={mapUrl} className="h-full min-h-[360px] w-full border-0 grayscale-[30%]" loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
            </Reveal>
          )}
        </section>
      )}

      {/* Closing call to action */}
      <section className="relative overflow-hidden bg-forest py-28 text-center text-ivory">
        {content.gallery[0] && <img src={sized(content.gallery[0].url, 2000)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover opacity-30" />}
        <div className="container-page relative">
          <Reveal>
            <p className="eyebrow text-brass-light">Your stay awaits</p>
            <h2 className="mx-auto mt-5 max-w-2xl text-5xl leading-tight md:text-6xl">Book directly for our best rate</h2>
            <ButtonLink to="/rooms" variant="light" size="lg" className="mt-10">
              Check availability
            </ButtonLink>
          </Reveal>
        </div>
      </section>
    </>
  );
}
