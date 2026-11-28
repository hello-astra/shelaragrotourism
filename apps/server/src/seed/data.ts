import type { SiteContentDTO } from '@hms/shared';
import { DEFAULT_SITE_CONTENT } from '@/modules/content/content.defaults';

/*
 * Development seed content for Shelar Agro Tourism and Holiday Homes.
 *
 * The hotel's name, story, contact details, highlights and core amenities come from
 * DEFAULT_SITE_CONTENT and are the hotel's own, as is the room mix (four Valley View, two
 * Table Top). Everything else here (room prices, sizes and beds, the extra amenities,
 * policies, FAQ details, journal posts and testimonials) is illustrative: confirm or replace
 * it from Admin before go-live. The testimonials in particular are invented and must be
 * swapped for real guest reviews.
 *
 * Photographs are Unsplash placeholders (free to use under the Unsplash licence);
 * replace them with the hotel's own photography from Admin → Website / Rooms.
 */

const u = (id: string, w = 1800) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

/** The property's six rooms: four Valley View and two Table Top. Prices, sizes, beds and occupancy are placeholders. */
export const CATEGORY_SEED = [
  {
    name: 'Valley View Room',
    slug: 'valley-view-room',
    shortDescription: 'Our signature lanai rooms, with unmatched views across the Mahabaleshwar–Tapola valleys.',
    description:
      'Step out of bed and onto your lanai, a covered veranda that looks straight across the valleys to the villages of Kotroshi, Kharoshi and Renoshi below. Inside you will find a comfortable king or twin bed, warm bedding for cool hill nights and a tea tray for that first cup at sunrise. There are only four of these rooms, so they are worth booking early.',
    amenities: ['King or twin bed', 'Private lanai with seating', 'Valley view', 'Hot water 24/7', 'Tea & coffee tray', 'TV', 'Wi-Fi', 'Extra blankets'],
    bedType: 'King or twin',
    sizeSqft: 300,
    view: 'Valley',
    baseOccupancy: 2,
    maxAdults: 3,
    maxChildren: 2,
    maxOccupancy: 4,
    basePrice: 450000,
    weekendPrice: 550000,
    extraAdultPrice: 90000,
    extraChildPrice: 45000,
    images: ['photo-1596394516093-501ba68a0ba6', 'photo-1591088398332-8a7791972843', 'photo-1590490360182-c33d57733427', 'photo-1582719478250-c89cae4dc85b'],
    rooms: ['101', '102', '103', '104'],
    floor: '1',
    featured: true,
  },
  {
    name: 'Table Top Room',
    slug: 'table-top-room',
    shortDescription: 'Bright, airy rooms looking out over the flat table top, with open skies and wide sunsets.',
    description:
      'Our two Table Top Rooms face the open, flat-topped tableland, where the sky feels close and the sunsets stretch wide. Each has a comfortable king or twin bed, warm bedding for cool hill nights and a sit-out for slow evenings, ideal for couples and small families.',
    amenities: ['King or twin bed', 'Sit-out', 'Table top view', 'Hot water 24/7', 'Tea & coffee tray', 'TV', 'Wi-Fi', 'Extra blankets'],
    bedType: 'King or twin',
    sizeSqft: 280,
    view: 'Table top',
    baseOccupancy: 2,
    maxAdults: 3,
    maxChildren: 2,
    maxOccupancy: 4,
    basePrice: 380000,
    weekendPrice: 480000,
    extraAdultPrice: 80000,
    extraChildPrice: 40000,
    images: ['photo-1611892440504-42a792e24d32', 'photo-1631049307264-da0ec9d70304', 'photo-1618773928121-c32242e63f39'],
    rooms: ['201', '202'],
    floor: '2',
    featured: true,
  },
];

export const photo = (id: string, w = 1800) => u(id, w);

export function siteContent(featuredCategoryIds: string[]): SiteContentDTO {
  const base = DEFAULT_SITE_CONTENT;
  return {
    ...base,
    hero: {
      banners: [
        {
          id: 'valleys',
          imageUrl: u('photo-1470071459604-3b5ec3a7fe05', 2400),
          title: 'Wake up in the valleys of Mahabaleshwar–Tapola',
          subtitle: 'Birdsong for an alarm clock, mist over the hills and views to last a lifetime, 12 km from Mahabaleshwar’s main market.',
          ctaLabel: 'Check availability',
          ctaLink: '/rooms',
        },
        {
          id: 'lanai',
          imageUrl: u('photo-1596394516093-501ba68a0ba6', 2400),
          title: 'Valley View rooms with unmatched views',
          subtitle: 'Step out onto your lanai and look across the valleys to Kotroshi, Kharoshi and Renoshi.',
          ctaLabel: 'Explore rooms',
          ctaLink: '/rooms',
        },
        {
          id: 'pools',
          imageUrl: u('photo-1566073771259-6a8506099945', 2400),
          title: 'Two pools and a play area for the kids',
          subtitle: 'An adult pool, a separate baby pool and a children’s play area: plenty to keep the whole family happy.',
          ctaLabel: 'Plan a family stay',
          ctaLink: '/rooms',
        },
        {
          id: 'strawberries',
          imageUrl: u('photo-1464965911861-746a04b4bca6', 2400),
          title: 'Strawberries, straight from the farm',
          subtitle: 'Visit real strawberry farms in season and pick a handful yourself. Book direct for our best rate.',
          ctaLabel: 'See offers',
          ctaLink: '/offers',
        },
      ],
    },
    intro: { ...base.intro, imageUrl: u('photo-1625246333195-78d9c38ad449', 1600) },
    amenities: [...base.amenities, 'Village & nature walks', 'Bonfire evenings', 'Free parking', 'Wi-Fi', 'Hot water 24/7', 'Power back-up'],
    gallery: [
      { url: u('photo-1470071459604-3b5ec3a7fe05', 1600), alt: 'Morning mist rolling over the valley' },
      { url: u('photo-1596394516093-501ba68a0ba6', 1600), alt: 'A bed on the deck overlooking the valley' },
      { url: u('photo-1566073771259-6a8506099945', 1600), alt: 'Pool deck with loungers' },
      { url: u('photo-1464965911861-746a04b4bca6', 1600), alt: 'Freshly picked strawberries' },
      { url: u('photo-1625246333195-78d9c38ad449', 1600), alt: 'Young crops growing on the farm' },
      { url: u('photo-1546833999-b9f581a1996d', 1600), alt: 'A thali with rotis, sabzi and dal' },
      { url: u('photo-1591088398332-8a7791972843', 1600), alt: 'Valley View Room' },
      { url: u('photo-1567188040759-fb8a883dc6d8', 1600), alt: 'Paneer tikka on a sizzler' },
      { url: u('photo-1587393855524-087f83d95bc9', 1600), alt: 'Strawberries from the farm' },
      { url: u('photo-1585937421612-70a008356fbe', 1600), alt: 'Curries served with steamed rice' },
    ],
    featuredCategoryIds,
    seo: { ...base.seo, ogImage: u('photo-1470071459604-3b5ec3a7fe05', 1200) },
    policies: {
      checkInTime: '1:00 pm',
      checkOutTime: '11:00 am',
      houseRules: [
        'Government-issued photo ID is required for every adult at check-in.',
        'Quiet hours are from 10 pm to 7 am.',
        'Smoking is allowed only in designated outdoor areas.',
        'Children must be accompanied by an adult at the pools and the play area at all times.',
        'Pets are welcome with prior notice.',
        'Please do not pick fruit on farm visits without the farmer’s permission.',
      ],
      cancellationSummary: 'Free cancellation up to 7 days before arrival; 50% charge 2–6 days before; no refund within 48 hours.',
    },
  };
}

export const POSTS = [
  {
    title: 'A slow weekend in Mahabaleshwar–Tapola: our 48-hour itinerary',
    slug: 'weekend-mahabaleshwar-tapola',
    excerpt: 'Sunrise from the lanai, strawberries by the handful and an afternoon on the water at Tapola: how we would spend two days in the valley.',
    tags: ['guides', 'weekend'],
    coverImage: u('photo-1470071459604-3b5ec3a7fe05', 1600),
    body: `## Day one\n\nArrive by lunch, drop your bags and settle in with a meal at our glass-view restaurant, looking out over the valley. Spend the afternoon by the pool while the little ones splash in the baby pool, then take a slow walk along the village road towards Kotroshi and Kharoshi. The light over the hills turns golden from about five o’clock.\n\n![Morning mist rolling over the valley](${u('photo-1470071459604-3b5ec3a7fe05', 1600)} "Mist over the valley")\n\n## Day two\n\nStart early: the strawberry farms are at their best in the cool of the morning, and the ripest fruit goes first. After breakfast, head to Tapola for boating on Shivsagar lake, or drive the 12 km into Mahabaleshwar for the main market, chikki and fudge.\n\n> Tip: ask the front desk for a flask of tea and watch the sunrise from your lanai before you set out.`,
  },
  {
    title: 'Strawberry season at Shelar: a picker’s guide',
    slug: 'strawberry-season-guide',
    excerpt: 'When to come, how to pick and what to do with a basket full of Mahabaleshwar’s most famous fruit.',
    tags: ['farm', 'guides'],
    coverImage: u('photo-1464965911861-746a04b4bca6', 1600),
    body: `Mahabaleshwar’s strawberry season runs roughly from November to April, with the sweetest fruit in the cool months of December to February. The farms around us welcome visitors, and picking your own is the best way to taste them.\n\n- **Go early:** mornings are cool and the fruit is firm.\n- **Pick ripe:** look for berries that are red all the way to the stem.\n- **Handle gently:** hold the stem, not the fruit, and twist.\n\n![Strawberries from the farm](${u('photo-1587393855524-087f83d95bc9', 1600)} "Fresh from the field")\n\nBack at Shelar, ask our kitchen for a bowl of strawberries and cream, or a strawberry milkshake on a warm afternoon.`,
  },
  {
    title: 'From our kitchen: a multi-cuisine menu with a view',
    slug: 'kitchen-menu-with-a-view',
    excerpt: 'Home-style thalis, sizzling paneer and hot bhajis on a misty evening: what is cooking at our restaurant.',
    tags: ['food'],
    coverImage: u('photo-1546833999-b9f581a1996d', 1600),
    body: `Our glass-view restaurant serves a little of everything, with the valley in view from every table. Guests keep coming back for:\n\n- **Local favourites:** a home-style Maharashtrian thali, pithla bhakri and misal pav\n- **Comfort classics:** paneer tikka, dal tadka and fresh rotis\n- **Monsoon specials:** kanda bhaji with hot ginger tea\n- **Dessert:** strawberry shrikhand when the fruit is in season\n\n![Paneer tikka on a sizzler](${u('photo-1567188040759-fb8a883dc6d8', 1600)} "Sizzling paneer tikka")`,
  },
];

/** Illustrative only: replace with real guest reviews before go-live. */
export const TESTIMONIALS = [
  { name: 'Ananya & Rohit', location: 'Pune', rating: 5, text: 'We sat on our lanai every evening watching the mist roll over the valley. Peaceful, clean, and the staff made us feel at home. Already planning our next visit.' },
  { name: 'Farah Siddiqui', location: 'Mumbai', rating: 5, text: 'Picking strawberries straight from the farm was the highlight for our kids. Breakfast in the glass-view restaurant is worth the trip on its own.' },
  { name: 'The Kulkarni family', location: 'Nashik', rating: 5, text: 'The kids spent hours between the baby pool and the play area while we relaxed. Evenings by the bonfire and the quiet of the village were exactly what we needed.' },
  { name: 'Vikram Rao', location: 'Bengaluru', rating: 4, text: 'Booked direct and paid by UPI without any fuss. Great value for Mahabaleshwar, and only 12 km from the market when we wanted a day out.' },
  { name: 'Meenal Joshi', location: 'Satara', rating: 5, text: 'Nature really is your alarm clock here. We woke up to birdsong and a view of the villages below. Heaven on earth!' },
  { name: 'David & Claire', location: 'London', rating: 5, text: 'Warm hosts, honest home-style food and the most beautiful sunsets over the valleys. A true taste of rural Maharashtra.' },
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
    answer: 'You can pay at the property in cash, or by UPI. After booking you will see our UPI ID and a QR code; once you pay, enter the UPI transaction reference and we will confirm receipt.',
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
    answer: 'Breakfast is included on all bookings made directly with us on our website, served at our glass-view multi-cuisine restaurant overlooking the valley.',
    utterances: ['Do you serve breakfast?', 'Is breakfast free?', 'Does the room rate include breakfast?', 'Do you provide complimentary breakfast?', 'Are meals included in the price?'],
    keywords: ['breakfast', 'meal', 'complimentary', 'food'],
    isQuickReply: true,
  },
  {
    category: 'Stay',
    intent: 'stay.pets',
    question: 'Do you allow pets?',
    answer: 'Well-behaved pets are welcome with prior notice. Please mention it in your special requests.',
    utterances: ['Are pets allowed?', 'Can I bring my dog?', 'Is the hotel pet friendly?', 'Can I bring my cat along?'],
    keywords: ['pet', 'pets', 'dog', 'cat', 'puppy', 'animal'],
    isQuickReply: false,
  },
  {
    category: 'Getting here',
    intent: 'getting-here.directions',
    question: 'How do I reach Shelar Agro Tourism?',
    answer:
      'We are at Village Burdani on the Mahabaleshwar-Tapola road, about 12 km from Mahabaleshwar’s main market. Mahabaleshwar is roughly a 3½-hour drive from Pune and 6 hours from Mumbai; the nearest railway stations are Satara and Wathar. Call us on +91 93236 26381 and we will guide you in.',
    utterances: [
      'Where is the hotel located?',
      'How far is the hotel from Pune?',
      'How far is it from Mumbai?',
      'How far are you from Mahabaleshwar market?',
      'How far is Tapola from here?',
      'What is the nearest railway station?',
      'How do I get there?',
    ],
    keywords: ['directions', 'location', 'address', 'distance', 'railway', 'wathar', 'satara', 'burdani', 'tapola', 'taxi', 'cab'],
    isQuickReply: false,
  },
  {
    category: 'Experiences',
    intent: 'experiences.strawberry-farms',
    question: 'Can we visit the strawberry farms?',
    answer:
      'Yes! There are strawberry farms right around us, and in season (roughly November to April) you can walk through the fields and pick a handful yourself. Ask at the front desk and we will point you to the best farm that day.',
    utterances: ['Is there a strawberry farm nearby?', 'Can we pick strawberries?', 'When is strawberry season?', 'Can we see the farm?', 'Where can I buy fresh strawberries?'],
    keywords: ['strawberry', 'strawberries', 'farm', 'farms', 'agro', 'picking'],
    isQuickReply: false,
  },
  {
    category: 'Stay',
    intent: 'stay.pools',
    question: 'Is there a swimming pool?',
    answer:
      'Yes, two! An adult pool and a separate baby pool for the little ones, plus a children’s play area. Children must be accompanied by an adult at all times; ask the front desk for today’s pool timings.',
    utterances: ['Is there a pool for kids?', 'Can children use the pool?', 'Is there a baby pool?', 'Can we go swimming?', 'Is there a children’s play area?', 'Where can the kids play?'],
    keywords: ['pool', 'pools', 'swimming', 'swim', 'playground'],
    isQuickReply: false,
  },
  {
    category: 'Stay',
    intent: 'stay.parking',
    question: 'Is there parking?',
    answer: 'Yes, free parking on the property for one car per room.',
    utterances: ['Do you have parking?', 'Is parking free?', 'Where can I park my car?', 'Do you have car parking?'],
    keywords: ['parking', 'car', 'vehicle', 'valet', 'garage'],
    isQuickReply: false,
  },
  {
    category: 'Booking',
    intent: 'booking.groups',
    question: 'Can I book for a group?',
    answer: 'With six rooms we are just right for a family get-together or a small group: you can book the whole property! Write to us through the contact page or at shelaragrotourism@gmail.com and we will send a group quote.',
    utterances: ['Do you take group bookings?', 'I want to book several rooms', 'Can we book the whole property?', 'Do you host corporate offsites?', 'Is there a group discount?'],
    keywords: ['group', 'bulk', 'corporate', 'offsite', 'wedding', 'quote'],
    isQuickReply: false,
  },
];
