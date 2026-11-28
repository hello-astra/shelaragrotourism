import { useEffect } from 'react';
import { useSite } from './queries';

function setMeta(selector: string, attr: 'name' | 'property', key: string, content: string | undefined) {
  if (!content) return;
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/** Sets the document title and social/meta description from page data and the site's SEO settings. */
export function usePageMeta(meta: { title?: string; description?: string; image?: string } = {}) {
  const { data } = useSite();
  const seo = data?.content.seo;
  const hotel = data?.content.brand.hotelName;
  useEffect(() => {
    if (!seo) return;
    const title = meta.title ? `${meta.title} · ${hotel}` : seo.title || hotel || '';
    document.title = title;
    const description = meta.description || seo.description;
    setMeta('meta[name="description"]', 'name', 'description', description);
    setMeta('meta[property="og:title"]', 'property', 'og:title', title);
    setMeta('meta[property="og:description"]', 'property', 'og:description', description);
    setMeta('meta[property="og:image"]', 'property', 'og:image', meta.image || seo.ogImage);
    if (seo.keywords?.length) setMeta('meta[name="keywords"]', 'name', 'keywords', seo.keywords.join(', '));
  }, [seo, hotel, meta.title, meta.description, meta.image]);
}
