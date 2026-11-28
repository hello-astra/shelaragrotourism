import type { SiteContentDTO } from '@hms/shared';

/**
 * Starting point for a fresh installation; every field is editable in Admin → Website.
 * The name, story, highlights, amenities and contact details are the hotel's own; photos,
 * social links and policies are left for the hotel to fill in.
 */
export const DEFAULT_SITE_CONTENT: SiteContentDTO = {
  brand: { hotelName: 'Shelar Agro Tourism', tagline: 'Heaven on earth in Mahabaleshwar', logoUrl: '', faviconUrl: '' },
  hero: { banners: [] },
  intro: {
    eyebrow: 'Welcome to Shelar Agro Tourism',
    title: 'A comfortable, affordable stay, close to nature',
    body:
      'Shelar Agro Tourism and Holiday Homes sits in the heart of the beautiful Mahabaleshwar–Tapola valleys, about 12 km from Mahabaleshwar’s main market. Here nature is your alarm clock: you wake to birdsong and mist drifting over the quiet villages of Kotroshi, Kharoshi and Renoshi below. We opened our doors to make a Mahabaleshwar holiday comfortable and affordable for everyone. With just six rooms, four valley-view lanai rooms and two Table Top rooms, every stay feels personal. Our glass-view restaurant serves multi-cuisine meals with the valley all around you, there is an adult pool, a baby pool and a play area for the children, and you can visit real strawberry farms and pick a handful for yourself. Leave the hustle and bustle of the city behind; we hope to see you soon!',
    imageUrl: '',
  },
  highlights: [
    { icon: 'Mountain', title: 'Valley views', description: 'Wide views across the Mahabaleshwar–Tapola valleys and the villages of Kotroshi, Kharoshi and Renoshi.' },
    { icon: 'BedDouble', title: 'Six rooms, two views', description: 'Four Valley View lanai rooms and two Table Top rooms: small enough that every stay feels personal.' },
    { icon: 'UtensilsCrossed', title: 'Glass-view restaurant', description: 'A multi-cuisine restaurant wrapped in glass, so the valley stays in view at every meal.' },
    { icon: 'Waves', title: 'Pools & play area', description: 'An adult pool, a separate baby pool and a children’s play area to keep the little ones busy.' },
    { icon: 'Leaf', title: 'Strawberry farms', description: 'Walk through real strawberry farms and pick a handful of Mahabaleshwar’s most famous fruit yourself.' },
    { icon: 'MapPin', title: '12 km from the market', description: 'Close to Mahabaleshwar’s main market and Tapola for easy day trips, and far enough away for real quiet.' },
  ],
  amenities: [
    'Valley-view lanai rooms',
    'Table Top rooms',
    'Glass-view multi-cuisine restaurant',
    'Adult swimming pool',
    'Baby pool',
    'Children’s play area',
    'Strawberry farm visits',
  ],
  gallery: [],
  featuredCategoryIds: [],
  contact: {
    phone: '+91 93236 26381',
    email: 'shelaragrotourism@gmail.com',
    whatsapp: '+91 93236 26381',
    addressLine: 'Village Burdani, Mahabaleshwar-Tapola Road',
    city: 'Mahabaleshwar',
    state: 'Maharashtra',
    postalCode: '',
    country: 'India',
    mapEmbedUrl: 'https://maps.google.com/maps?q=Shelar+Agro+Tourism,+Burdani,+Mahabaleshwar,+Maharashtra&z=13&output=embed',
    latitude: null,
    longitude: null,
  },
  social: {},
  seo: {
    title: 'Shelar Agro Tourism: farm stay & holiday homes near Mahabaleshwar',
    description:
      'Agro tourism and holiday homes in the Mahabaleshwar–Tapola valleys, 12 km from the main market. Valley-view lanai rooms, a glass-view restaurant, two pools, a children’s play area and strawberry farm visits. Book direct.',
    keywords: [
      'Mahabaleshwar agro tourism',
      'Tapola stay',
      'Mahabaleshwar farm stay',
      'holiday homes Mahabaleshwar',
      'Mahabaleshwar stay with pool',
      'strawberry farm Mahabaleshwar',
      'valley view rooms',
    ],
    ogImage: '',
  },
  policies: { checkInTime: '13:00', checkOutTime: '11:00', houseRules: [], cancellationSummary: '' },
  footer: {
    about: 'Six rooms, a glass-view restaurant, two pools and a children’s play area in the heart of the Mahabaleshwar–Tapola valleys, with strawberries straight from the farm.',
  },
};
