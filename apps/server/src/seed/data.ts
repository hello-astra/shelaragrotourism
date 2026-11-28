import type { SiteContentDTO } from '@hms/shared';

/*
 * Development seed content for a fictional boutique hill-station hotel.
 * Photographs are Unsplash placeholders (free to use under the Unsplash licence);
 * replace them with the hotel's own photography from Admin → Website / Rooms.
 */

const u = (id: string, w = 1800) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

export const CATEGORY_SEED = [
  {
    name: 'Garden Deluxe',
    slug: 'garden-deluxe',
    shortDescription: 'Light-filled rooms opening onto the lower gardens, ideal for couples.',
    description:
      'Our Garden Deluxe rooms open onto the terraced lower gardens. Expect a king or twin bed with crisp cotton linen, a reading nook by the window, a rain shower and tea service with local honey. Mornings here begin with birdsong and mist lifting off the hills.',
    amenities: ['King or twin bed', 'Garden-facing window seat', 'Rain shower', 'Tea & coffee tray', 'Smart TV', 'High-speed Wi-Fi', 'Work desk', 'In-room safe'],
    bedType: 'King or twin',
    sizeSqft: 280,
    view: 'Garden',
    baseOccupancy: 2,
    maxAdults: 3,
    maxChildren: 1,
    maxOccupancy: 3,
    basePrice: 420000,
    weekendPrice: 520000,
    extraAdultPrice: 120000,
    extraChildPrice: 60000,
    images: ['photo-1631049307264-da0ec9d70304', 'photo-1522771739844-6a9f6d5f14af', 'photo-1618773928121-c32242e63f39', 'photo-1507652313519-d4e9174996dd'],
    rooms: ['101', '102', '103', '104', '105', '106'],
    floor: '1',
    featured: true,
  },
  {
    name: 'Valley View Premium',
    slug: 'valley-view-premium',
    shortDescription: 'Floor-to-ceiling views across the valley with a private sit-out.',
    description:
      'Set on the upper floor, Valley View Premium rooms frame the valley through floor-to-ceiling glass. Each has a private sit-out for sunset chai, a plush king bed, a lounge chair and a deep bathtub. Ask for a room at the end of the corridor for the widest views.',
    amenities: ['King bed', 'Private sit-out', 'Valley view', 'Bathtub & rain shower', 'Nespresso machine', 'Smart TV', 'High-speed Wi-Fi', 'Bathrobes & slippers'],
    bedType: 'King',
    sizeSqft: 360,
    view: 'Valley',
    baseOccupancy: 2,
    maxAdults: 3,
    maxChildren: 1,
    maxOccupancy: 3,
    basePrice: 580000,
    weekendPrice: 690000,
    extraAdultPrice: 150000,
    extraChildPrice: 75000,
    images: ['photo-1591088398332-8a7791972843', 'photo-1590490360182-c33d57733427', 'photo-1582719478250-c89cae4dc85b', 'photo-1596394516093-501ba68a0ba6'],
    rooms: ['201', '202', '203', '204', '205'],
    floor: '2',
    featured: true,
  },
  {
    name: 'Family Suite',
    slug: 'family-suite',
    shortDescription: 'Two connected spaces with room for the whole family.',
    description:
      'A bedroom with a king bed and a separate living room with a sofa-bed, so families can spread out. Children are welcome with cots, story books and a small board-game library on request. The suite overlooks the orchard and the children’s play lawn.',
    amenities: ['King bed + sofa-bed', 'Separate living room', 'Orchard view', 'Two TVs', 'Mini fridge', 'Cot on request', 'High-speed Wi-Fi', 'Board games'],
    bedType: 'King + sofa-bed',
    sizeSqft: 520,
    view: 'Orchard',
    baseOccupancy: 2,
    maxAdults: 4,
    maxChildren: 2,
    maxOccupancy: 5,
    basePrice: 850000,
    weekendPrice: 990000,
    extraAdultPrice: 150000,
    extraChildPrice: 75000,
    images: ['photo-1505693416388-ac5ce068fe85', 'photo-1582719478250-c89cae4dc85b', 'photo-1618773928121-c32242e63f39'],
    rooms: ['301', '302', '303'],
    floor: '3',
    featured: false,
  },
  {
    name: 'Heritage Suite',
    slug: 'heritage-suite',
    shortDescription: 'Teak, stone and old-world calm in our most private suites.',
    description:
      'Our two Heritage Suites are crafted with reclaimed teak and local basalt. A four-poster bed, a glass-walled bath that looks out over the ridge, a writing desk and a private terrace make them the most secluded spaces in the house. Includes evening turndown with a small treat.',
    amenities: ['Four-poster king bed', 'Private terrace', 'Glass-walled bath', 'Ridge view', 'Turndown service', 'Bluetooth speaker', 'Minibar', 'Bathrobes & slippers'],
    bedType: 'Four-poster king',
    sizeSqft: 640,
    view: 'Ridge',
    baseOccupancy: 2,
    maxAdults: 3,
    maxChildren: 1,
    maxOccupancy: 3,
    basePrice: 1250000,
    weekendPrice: 1450000,
    extraAdultPrice: 200000,
    extraChildPrice: 100000,
    images: ['photo-1611892440504-42a792e24d32', 'photo-1578683010236-d716f9a3f461', 'photo-1507652313519-d4e9174996dd'],
    rooms: ['401', '402'],
    floor: '4',
    featured: true,
  },
];

export const photo = (id: string, w = 1800) => u(id, w);

export function siteContent(featuredCategoryIds: string[]): SiteContentDTO {
  return {
    brand: { hotelName: 'Aranya Residency', tagline: 'A quiet retreat in the hills', logoUrl: '', faviconUrl: '' },
    hero: {
      banners: [
        {
          id: 'valley',
          imageUrl: u('photo-1596394516093-501ba68a0ba6', 2400),
          title: 'Wake up above the clouds',
          subtitle: 'Sixteen rooms and suites on a quiet ridge, two hours from the city.',
          ctaLabel: 'Check availability',
          ctaLink: '/rooms',
        },
        {
          id: 'terrace',
          imageUrl: u('photo-1445019980597-93fa8acb246c', 2400),
          title: 'Slow mornings, long views',
          subtitle: 'Breakfast on the terrace, walks through the orchard, sunsets from your sit-out.',
          ctaLabel: 'Explore rooms',
          ctaLink: '/rooms',
        },
        {
          id: 'pool',
          imageUrl: u('photo-1520250497591-112f2f40a3f4', 2400),
          title: 'Book direct, stay better',
          subtitle: 'Our best available rate, flexible cancellation and a welcome treat when you book with us.',
          ctaLabel: 'See offers',
          ctaLink: '/offers',
        },
      ],
    },
    intro: {
      eyebrow: 'Welcome to Aranya',
      title: 'An unhurried stay, thoughtfully hosted',
      body:
        'Aranya Residency sits on a quiet ridge among orchards and old trees. We are a family-run hotel of sixteen rooms, which means we know our guests by name, cook with produce from nearby farms and keep the evenings peaceful. Come for the views; stay for the slower pace.',
      imageUrl: u('photo-1445019980597-93fa8acb246c', 1600),
    },
    highlights: [
      { icon: 'Mountain', title: 'Ridge-top setting', description: 'Panoramic valley views from the terraces, the pool and most rooms.' },
      { icon: 'UtensilsCrossed', title: 'Farm-to-table kitchen', description: 'Seasonal Maharashtrian and continental menus, breakfast included on direct bookings.' },
      { icon: 'Waves', title: 'Heated pool', description: 'An infinity-edge pool open from 7 am to 9 pm, with loungers and towels.' },
      { icon: 'Sparkles', title: 'Spa rituals', description: 'Ayurvedic massages and foot rituals in our two-room spa.' },
      { icon: 'Trees', title: 'Guided walks', description: 'Morning nature walks to the strawberry farms and sunrise point.' },
      { icon: 'Car', title: 'Easy arrival', description: 'Free parking and station pick-ups on request.' },
    ],
    amenities: ['Free high-speed Wi-Fi', 'Heated infinity pool', 'Spa & wellness', 'Restaurant & terrace café', 'Room service until 11 pm', 'Free parking', 'Children’s play lawn', 'Bonfire evenings', 'Laundry service', 'Power back-up', 'Doctor on call', 'Pet-friendly garden rooms'],
    gallery: [
      { url: u('photo-1566073771259-6a8506099945', 1600), alt: 'Pool deck at the resort' },
      { url: u('photo-1596394516093-501ba68a0ba6', 1600), alt: 'A bed on the deck overlooking the valley' },
      { url: u('photo-1520250497591-112f2f40a3f4', 1600), alt: 'Pool among palms and mountains' },
      { url: u('photo-1544161515-4ab6ce6db874', 1600), alt: 'Spa massage' },
      { url: u('photo-1507652313519-d4e9174996dd', 1600), alt: 'Freestanding bathtub' },
      { url: u('photo-1445019980597-93fa8acb246c', 1600), alt: 'Terrace loungers facing the hills' },
      { url: u('photo-1414235077428-338989a2e8c0', 1600), alt: 'Dinner at the terrace restaurant' },
      { url: u('photo-1542314831-068cd1dbfeeb', 1600), alt: 'The hotel at dusk' },
      { url: u('photo-1591088398332-8a7791972843', 1600), alt: 'Valley View Premium room' },
    ],
    featuredCategoryIds,
    contact: {
      phone: '+91 20 4000 0000',
      email: 'reservations@aranya.example',
      whatsapp: '+91 90000 00000',
      addressLine: 'Tableland Road, near Sydney Point',
      city: 'Panchgani',
      state: 'Maharashtra',
      postalCode: '412805',
      country: 'India',
      mapEmbedUrl: 'https://maps.google.com/maps?q=17.9244,73.8008&z=14&output=embed',
      latitude: 17.9244,
      longitude: 73.8008,
    },
    social: { instagram: 'https://www.instagram.com/', facebook: 'https://www.facebook.com/' },
    seo: {
      title: 'Aranya Residency — Boutique hill retreat in Panchgani',
      description: 'Sixteen rooms and suites on a quiet ridge with valley views, a heated pool and a farm-to-table kitchen. Book direct for the best rate.',
      keywords: ['Panchgani hotel', 'Mahabaleshwar resort', 'boutique hotel', 'valley view rooms'],
      ogImage: u('photo-1596394516093-501ba68a0ba6', 1200),
    },
    policies: {
      checkInTime: '1:00 pm',
      checkOutTime: '11:00 am',
      houseRules: [
        'Government-issued photo ID is required for every adult at check-in.',
        'Quiet hours are from 10 pm to 7 am.',
        'Smoking is allowed only in designated outdoor areas.',
        'Pets are welcome in Garden Deluxe rooms with prior notice.',
      ],
      cancellationSummary: 'Free cancellation up to 7 days before arrival; 50% charge 2–6 days before; no refund within 48 hours.',
    },
    footer: { about: 'A family-run boutique hotel on the Panchgani tableland. Sixteen rooms, one view, and all the time in the world.' },
  };
}

export const POSTS = [
  {
    title: 'A slow weekend in Panchgani: our 48-hour itinerary',
    slug: 'slow-weekend-panchgani',
    excerpt: 'Sunrise at the tableland, strawberries by the crate and long lunches — how we would spend two days in the hills.',
    tags: ['guides', 'weekend'],
    coverImage: u('photo-1445019980597-93fa8acb246c', 1600),
    body: `## Day one\n\nArrive by lunch, drop your bags and take the orchard path down to the terrace café. In the afternoon, walk to the tableland for the sunset — it is a twenty-minute stroll from the hotel.\n\n![Loungers on the terrace facing the hills](${u('photo-1445019980597-93fa8acb246c', 1600)} "The terrace at golden hour")\n\n## Day two\n\nStart early: the strawberry farms open at eight and the best fruit goes first. Back at Aranya, book a foot ritual at the spa before a long, lazy lunch.\n\n> Tip: ask the front desk for a packed breakfast if you want to catch the sunrise point.`,
  },
  {
    title: 'From our kitchen: what is on the monsoon menu',
    slug: 'monsoon-menu',
    excerpt: 'Hot bhajjis, a slow-cooked kolhapuri and the chikki our pastry chef will not share the recipe for.',
    tags: ['food'],
    coverImage: u('photo-1414235077428-338989a2e8c0', 1600),
    body: `Our chef cooks with what the season brings. This monsoon that means corn from the valley farms, wild mushrooms and plenty of ginger tea.\n\n- **Starters:** kanda bhajji, corn chaat\n- **Mains:** kolhapuri mutton, a mushroom pulao\n- **Dessert:** strawberry shrikhand and our house chikki`,
  },
  {
    title: 'Why we built a two-room spa',
    slug: 'two-room-spa',
    excerpt: 'Small by design: how we think about rest, rituals and not rushing.',
    tags: ['wellness'],
    coverImage: u('photo-1544161515-4ab6ce6db874', 1600),
    body: `When we planned the spa we kept it to two rooms on purpose. Fewer guests means no waiting, no hurry and therapists who have time to talk to you before a treatment.\n\nOur signature is a 90-minute Abhyanga with warm sesame oil — best booked for the late afternoon.`,
  },
];

export const TESTIMONIALS = [
  { name: 'Ananya & Rohit', location: 'Pune', rating: 5, text: 'We woke up to clouds floating below our sit-out. The staff remembered our anniversary and left a cake in the room. Already planning our next visit.' },
  { name: 'Farah Siddiqui', location: 'Mumbai', rating: 5, text: 'Peaceful, spotless and the food is outstanding. The Heritage Suite bath with the ridge view is worth every rupee.' },
  { name: 'The Kulkarni family', location: 'Nashik', rating: 5, text: 'The kids loved the play lawn and the board games; we loved the quiet evenings and the bonfire. Family Suite had plenty of space for five.' },
  { name: 'Vikram Rao', location: 'Bengaluru', rating: 4, text: 'Booked direct and got a better rate than the OTAs, plus a smooth UPI payment. The Wi-Fi was strong enough for two work calls.' },
  { name: 'Meenal Joshi', location: 'Satara', rating: 5, text: 'The morning walk to the strawberry farms was the highlight. Thank you to Ganesh for the stories along the way!' },
  { name: 'David & Claire', location: 'London', rating: 5, text: 'A gem of a hotel. Warm hosts, honest food and the most beautiful sunsets from the terrace.' },
];

/**
 * Website FAQs. `intent`, `utterances`, `keywords` and `isQuickReply` train the FAQ assistant
 * (chat widget): utterances are other ways guests ask, keywords are single terms worth an
 * answer on their own (text search), and quick replies are offered as one-tap questions.
 * `npm run seed:chatbot` applies this list to an existing database without a reset.
 */
export const FAQS = [
  {
    category: 'Stay',
    intent: 'stay.check-in-out',
    question: 'What are the check-in and check-out times?',
    answer: 'Check-in is from 1:00 pm and check-out is until 11:00 am. Early check-in and late check-out are subject to availability.',
    utterances: ['What time is check-in?', 'When can I check in?', 'What time do I have to check out?', 'When is checkout?', 'Can I check in early?', 'Is late check-out possible?', 'What time should we arrive?'],
    keywords: ['check-in', 'checkin', 'check-out', 'checkout', 'arrival', 'departure', 'timings'],
    isQuickReply: true,
  },
  {
    category: 'Booking',
    intent: 'booking.payment',
    question: 'How do I pay for my booking?',
    answer: 'You can pay at the hotel in cash, or by UPI. After booking you will see our UPI ID and a QR code; once you pay, enter the UPI transaction reference and we will confirm receipt.',
    utterances: ['What payment methods do you accept?', 'Can I pay by UPI?', 'Do you accept cash?', 'How can I make the payment?', 'Where do I enter my UPI transaction reference?', 'Can I pay at the hotel?'],
    keywords: ['payment', 'upi', 'cash', 'gpay', 'phonepe', 'paytm', 'qr', 'utr', 'card'],
    isQuickReply: true,
  },
  {
    category: 'Booking',
    intent: 'booking.cancellation',
    question: 'What is your cancellation policy?',
    answer: 'Free cancellation up to 7 days before arrival. Cancellations 2–6 days before arrival are charged 50% of the booking amount, and within 48 hours of arrival the full amount is charged.',
    utterances: ['How do I cancel my booking?', 'Can I cancel my reservation?', 'Will I get a refund if I cancel?', 'Is there a cancellation fee?', 'What happens if I cancel?'],
    keywords: ['cancel', 'cancellation', 'refund', 'refundable'],
    isQuickReply: true,
  },
  {
    category: 'Stay',
    intent: 'stay.breakfast',
    question: 'Is breakfast included?',
    answer: 'Breakfast is included on all bookings made directly with us on our website.',
    utterances: ['Do you serve breakfast?', 'Is breakfast free?', 'Does the room rate include breakfast?', 'Do you provide complimentary breakfast?', 'Are meals included in the price?'],
    keywords: ['breakfast', 'meal', 'complimentary', 'food'],
    isQuickReply: true,
  },
  {
    category: 'Stay',
    intent: 'stay.pets',
    question: 'Do you allow pets?',
    answer: 'Well-behaved pets are welcome in Garden Deluxe rooms with prior notice. Please mention it in your special requests.',
    utterances: ['Are pets allowed?', 'Can I bring my dog?', 'Is the hotel pet friendly?', 'Can I bring my cat along?'],
    keywords: ['pet', 'pets', 'dog', 'cat', 'puppy', 'animal'],
    isQuickReply: false,
  },
  {
    category: 'Getting here',
    intent: 'getting-here.directions',
    question: 'How do I reach the hotel?',
    answer: 'We are a 2-hour drive from Pune and about 5 hours from Mumbai. The nearest railway station is Wathar; we arrange pick-ups on request.',
    utterances: ['Where is the hotel located?', 'How far is the hotel from Pune?', 'How far is it from Mumbai?', 'What is the nearest railway station?', 'Can you arrange a pick-up from the station?', 'How do I get there?'],
    keywords: ['directions', 'location', 'address', 'distance', 'railway', 'wathar', 'pickup', 'taxi', 'cab'],
    isQuickReply: false,
  },
  {
    category: 'Stay',
    intent: 'stay.parking',
    question: 'Is there parking?',
    answer: 'Yes, free covered parking for one car per room.',
    utterances: ['Do you have parking?', 'Is parking free?', 'Where can I park my car?', 'Do you have car parking?'],
    keywords: ['parking', 'car', 'vehicle', 'valet', 'garage'],
    isQuickReply: false,
  },
  {
    category: 'Booking',
    intent: 'booking.groups',
    question: 'Can I book for a group?',
    answer: 'For more than six rooms please write to us through the contact page and we will send a group quote.',
    utterances: ['Do you take group bookings?', 'I want to book several rooms', 'Can I book more than six rooms?', 'Do you host corporate offsites?', 'Is there a group discount?'],
    keywords: ['group', 'bulk', 'corporate', 'offsite', 'wedding', 'quote'],
    isQuickReply: false,
  },
];
