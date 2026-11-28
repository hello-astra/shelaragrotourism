import type { SiteContentDTO } from '@hms/shared';

/** Starting point for a fresh installation; every field is editable in Admin → Website. */
export const DEFAULT_SITE_CONTENT: SiteContentDTO = {
  brand: { hotelName: 'Aranya Residency', tagline: 'A quiet retreat in the hills', logoUrl: '', faviconUrl: '' },
  hero: { banners: [] },
  intro: {
    eyebrow: 'Welcome',
    title: 'Unhurried stays, thoughtfully hosted',
    body: 'Describe the hotel here: its setting, its story and what makes a stay memorable.',
    imageUrl: '',
  },
  highlights: [],
  amenities: [],
  gallery: [],
  featuredCategoryIds: [],
  contact: {
    phone: '',
    email: '',
    whatsapp: '',
    addressLine: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'India',
    mapEmbedUrl: '',
    latitude: null,
    longitude: null,
  },
  social: {},
  seo: { title: 'Aranya Residency', description: 'Book your stay directly for the best rates.', keywords: [], ogImage: '' },
  policies: { checkInTime: '13:00', checkOutTime: '11:00', houseRules: [], cancellationSummary: '' },
  footer: { about: '' },
};
