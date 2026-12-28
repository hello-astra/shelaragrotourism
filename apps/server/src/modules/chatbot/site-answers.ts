import { formatMoney, type SettingsDTO, type SiteContentDTO } from '@hms/shared';
import { DEFAULT_SITE_CONTENT } from '@/modules/content/content.defaults';
import { SiteContent, Testimonial, type TestimonialDoc } from '@/modules/content/content.models';
import { Promotion, type PromotionDoc } from '@/modules/pricing/pricing.models';
import { RoomCategory, type RoomCategoryDoc } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { TopicMatcher, type TopicWords } from './topic-matcher';

/*
 * Answers put together from what the website already says: contact details, published content,
 * room categories, offers and booking settings. They are written at the moment of asking, so an
 * edit in the admin shows in the next answer, and the assistant is useful before any FAQ exists.
 *
 * Nothing here states a fact the website doesn't. A topic the website is silent on (parking,
 * Wi-Fi…) gets an honest "I don't have confirmed details" with the hotel's number, and the
 * question is logged so staff can add an FAQ, which then takes priority.
 */

type Room = Pick<
  RoomCategoryDoc,
  'name' | 'slug' | 'shortDescription' | 'description' | 'amenities' | 'bedType' | 'sizeSqft' | 'view' | 'baseOccupancy' | 'maxAdults' | 'maxChildren' | 'maxOccupancy' | 'basePrice' | 'weekendPrice' | 'extraAdultPrice' | 'extraChildPrice'
>;

export interface SiteFacts {
  content: SiteContentDTO;
  settings: SettingsDTO;
  rooms: Room[];
  offers: Pick<PromotionDoc, 'name' | 'description' | 'discount' | 'minNights'>[];
  reviews: Pick<TestimonialDoc, 'name' | 'rating' | 'text'>[];
}

export interface SiteLink {
  label: string;
  to: string;
}

/** `known` is false when the website has nothing on the subject; `text` then holds whatever is close to it, if anything. */
interface TopicAnswer {
  known: boolean;
  text: string;
  link?: SiteLink;
}

interface SiteTopic extends TopicWords {
  /** How the assistant offers this topic as a tappable question. */
  question?: string;
  /** Completes "I don't have confirmed details about …". */
  label: string;
  /** Intents suggested after this answer. */
  related?: string[];
  answer(facts: SiteFacts): TopicAnswer;
}

export async function loadSiteFacts(): Promise<SiteFacts> {
  const [settings, site, rooms, promotions, reviews, today] = await Promise.all([
    getSettings(),
    SiteContent.findById('site').lean(),
    RoomCategory.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean<Room[]>(),
    Promotion.find({ isActive: true, showOnWebsite: true, channels: 'WEBSITE' }).sort({ priority: -1 }).lean(),
    Testimonial.find({ isPublished: true }).sort({ sortOrder: 1, createdAt: -1 }).limit(2).lean(),
    hotelToday(),
  ]);
  return {
    settings,
    content: site?.published ?? site?.draft ?? DEFAULT_SITE_CONTENT,
    rooms,
    offers: promotions.filter((p) => (!p.bookFrom || p.bookFrom <= today) && (!p.bookTo || p.bookTo >= today)),
    reviews,
  };
}

/* ───────── Wording helpers ───────── */

const LINKS = {
  rooms: { label: 'See rooms and prices', to: '/rooms' },
  contact: { label: 'Contact the hotel', to: '/contact' },
  map: { label: 'See the map', to: '/contact' },
  findBooking: { label: 'Find my booking', to: '/find-booking' },
} satisfies Record<string, SiteLink>;

const known = (text: string, link?: SiteLink): TopicAnswer => ({ known: true, text, link });
const unknown = (text = ''): TopicAnswer => ({ known: false, text });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

function listOf(items: string[], word = 'and'): string {
  if (items.length < 2) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`;
}

/** "13:00" → "1:00 pm"; anything already written out is left as it is. */
function clock(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return time.trim();
  const hour = Number(m[1]);
  return `${hour % 12 || 12}:${m[2]} ${hour < 12 ? 'am' : 'pm'}`;
}

/** "call or WhatsApp +91 …" from whichever contact details are filled in. */
export function howToReachStaff({ content }: SiteFacts): string {
  const { phone, whatsapp, email } = content.contact;
  const digits = (v?: string) => (v ?? '').replace(/\D/g, '');
  if (phone && digits(phone) === digits(whatsapp)) return `call or WhatsApp ${phone}`;
  if (phone && whatsapp) return `call ${phone} or WhatsApp ${whatsapp}`;
  if (phone) return `call ${phone}`;
  if (whatsapp) return `WhatsApp ${whatsapp}`;
  return email ? `write to ${email}` : 'use the form on our Contact page';
}

function address({ content }: SiteFacts): string {
  const { addressLine, city, state, postalCode } = content.contact;
  return [addressLine, city, [state, postalCode].filter(Boolean).join(' ')].map((s) => s.trim()).filter(Boolean).join(', ');
}

interface Statement {
  title?: string;
  text: string;
}

/** What the website states about the property: highlights first (short and to the point), then the introduction and the rooms, sentence by sentence. */
function statements({ content, rooms }: SiteFacts): Statement[] {
  const split = (text: string) => text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  return [
    ...content.highlights.map((h) => ({ title: h.title, text: h.description })),
    ...split(content.intro.body).map((text) => ({ text })),
    ...rooms.flatMap((r) => [...split(r.shortDescription), ...split(r.description)].map((s) => ({ text: `${r.name}: ${s}` }))),
  ];
}

const titled = (s: Statement) => sentence(s.title ? `${s.title}: ${s.text}` : s.text);

/** The first statement about something; one that only has it in its title is quoted with the title. */
function mention(facts: SiteFacts, about: RegExp): string {
  const all = statements(facts);
  const inText = all.find((s) => about.test(s.text));
  if (inText) return sentence(inText.text);
  const inTitle = all.find((s) => s.title && about.test(s.title));
  return inTitle ? titled(inTitle) : '';
}

const mentions = (facts: SiteFacts, about: RegExp, limit: number) => statements(facts).filter((s) => about.test(`${s.title ?? ''} ${s.text}`)).slice(0, limit).map(titled);

/** Everything the website says about one facility or rule, quoted rather than interpreted ("No pets" must not become "yes"). */
function whatTheSiteSays(facts: SiteFacts, about: RegExp): string {
  const amenities = facts.content.amenities.filter((a) => about.test(a));
  const inRooms = facts.rooms.map((r) => ({ name: r.name, items: r.amenities.filter((a) => about.test(a)) })).filter((r) => r.items.length);
  const rules = facts.content.policies.houseRules.filter((r) => about.test(r));
  return join(
    amenities.length > 0 && `At the property: ${listOf(amenities)}.`,
    inRooms.length > 0 && `In the rooms: ${inRooms.map((r) => `${listOf(r.items)} (${r.name})`).join('; ')}.`,
    rules.length > 0 && `House rules: ${rules.map(sentence).join(' ')}`,
    mention(facts, about),
  );
}

/* ───────── Rooms and prices ───────── */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function roomPrice(room: Room, { settings }: SiteFacts): string {
  const nights = settings.booking.weekendNights;
  const weekend = room.weekendPrice && room.weekendPrice !== room.basePrice && nights.length ? `, ${formatMoney(room.weekendPrice)} on ${listOf(nights.map((d) => DAY_NAMES[d]))} nights` : '';
  return `${formatMoney(room.basePrice)} a night${weekend}`;
}

function extraGuests(room: Room): string {
  const extra = [room.extraAdultPrice > 0 && `${formatMoney(room.extraAdultPrice)} a night per extra adult`, room.extraChildPrice > 0 && `${formatMoney(room.extraChildPrice)} a night per extra child`].filter((v): v is string => Boolean(v));
  return extra.length ? `, then ${listOf(extra)}` : '';
}

const sleeps = (room: Room) =>
  `${room.name}: up to ${plural(room.maxOccupancy, 'guest')} (at most ${plural(room.maxAdults, 'adult')}${room.maxChildren ? `, ${plural(room.maxChildren, 'child', 'children')}` : ''}). The price covers ${plural(room.baseOccupancy, 'guest')}${extraGuests(room)}.`;

const bullets = (lines: string[]) => lines.map((l) => `• ${l}`).join('\n');

function roomDetails(room: Room, facts: SiteFacts): TopicAnswer {
  const about = room.shortDescription || room.description.split(/\n{2,}/)[0];
  const lines = [
    `Price: ${roomPrice(room, facts)}`,
    `Sleeps up to ${plural(room.maxOccupancy, 'guest')}; the price covers ${plural(room.baseOccupancy, 'guest')}${extraGuests(room)}`,
    room.bedType && `Bed: ${room.bedType}`,
    room.view && `View: ${room.view}`,
    room.sizeSqft && `Size: ${room.sizeSqft} sq ft`,
    room.amenities.length > 0 && `In the room: ${room.amenities.join(', ')}`,
  ].filter((l): l is string => Boolean(l));
  return known(`${room.name}${about ? `: ${sentence(about)}` : ''}\n${bullets(lines)}`, { label: `See ${room.name}`, to: `/rooms/${room.slug}` });
}

/* ───────── Topics ───────── */

/** Facilities and policies the website may or may not mention. The words after `about` decide what counts as a mention. */
function facility(intent: string, label: string, about: RegExp, keywords: string[], opts: { question?: string; hints?: string[]; related?: string[]; boost?: number; also?: RegExp; note?: string } = {}): SiteTopic {
  return {
    intent: `site.${intent}`,
    label,
    keywords,
    hints: opts.hints,
    related: opts.related ?? ['site.facilities', 'site.contact'],
    question: opts.question,
    boost: opts.boost ?? 5,
    answer(facts) {
      const says = whatTheSiteSays(facts, about);
      if (says) return known(join(says, opts.note && `${opts.note}, please ${howToReachStaff(facts)}.`));
      return unknown(opts.also ? mention(facts, opts.also) : '');
    },
  };
}

/** Narrow topics first: earlier ones win ties. */
const TOPICS: SiteTopic[] = [
  /* ── Trouble with a payment or booking: people first ── */
  {
    intent: 'site.payment-problem',
    label: 'your payment',
    keywords: ['payment failed', 'payment fail', 'payment not', 'payment pending', 'payment stuck', 'payment problem', 'payment issue', 'payment error', 'transaction failed', 'transaction fail', 'money deducted', 'amount deducted', 'deducted', 'debited', 'paid but', 'paid twice', 'double payment', 'wrong upi', 'wrong amount', 'wrong utr', 'upi not', 'upi fail', 'upi failed', 'unable to pay', 'not able to pay', 'cannot pay', 'cant pay', 'payment declined'],
    boost: 8,
    related: ['site.manage-booking', 'site.contact'],
    answer: (f) =>
      known(`Sorry about that. Please don't pay again yet. Keep the UPI transaction number (UTR) from your payment app and ${howToReachStaff(f)}, so our team can check it against the bank statement. If you already have a booking reference, you can see its status under Find booking.`, LINKS.findBooking),
  },

  /* ── Facilities and house policies ── */
  facility('pool', 'a swimming pool', /\bpools?\b|swimming/i, ['pool', 'swimming', 'swim', 'swimming pool', 'baby pool', 'kid pool'], { question: 'Is there a swimming pool?', related: ['site.play-area', 'site.facilities'], note: 'For timings' }),
  facility('play-area', 'a play area', /\bplay\b|playground/i, ['play area', 'playground', 'play ground', 'kid play', 'child play', 'children play', 'play', 'swing', 'slide'], { boost: 4, related: ['site.pool', 'site.children'] }),
  facility('breakfast', 'breakfast or meals being included in the price', /breakfast|meal plan|half.?board|full.?board/i, ['breakfast', 'nashta', 'meal plan', 'meal included', 'food included', 'include food', 'include meal', 'cp plan', 'map plan', 'ep plan', 'ap plan'], { boost: 6, also: /restaurant|cuisine/i, related: ['site.food', 'site.price'] }),
  facility('room-service', 'room service', /room service|in-room dining/i, ['room service', 'in room dining', 'food in room', 'order food'], { boost: 6, also: /restaurant|cuisine/i, related: ['site.food', 'site.contact'] }),
  facility('kitchen', 'cooking your own food', /kitchen(?:ette)?|self.?cook|barbe?que|\bbbq\b/i, ['kitchen', 'self cook', 'self cooking', 'cook own', 'cook our own', 'cook ourselve', 'barbecue', 'barbeque', 'bbq', 'gas stove', 'stove'], { also: /restaurant|cuisine/i, related: ['site.food', 'site.contact'] }),
  facility('food', 'food', /restaurant|cuisine|dining|\bmeals?\b|\bfood\b|\bveg/i, ['food', 'restaurant', 'meal', 'lunch', 'dinner', 'menu', 'cuisine', 'dining', 'dine', 'eat', 'eating', 'veg', 'vegetarian', 'vegan', 'nonveg', 'non veg', 'jain', 'chicken', 'mutton', 'fish', 'snack', 'tea', 'coffee', 'thali', 'khana', 'jevan', 'canteen', 'cafe'], { question: 'Is there a restaurant?', related: ['site.breakfast', 'site.facilities'], note: 'For the menu, meal prices or a special diet' }),
  facility('parking', 'parking', /\bparking\b|car park|garage/i, ['parking', 'park my car', 'park our car', 'park car', 'park the car', 'park vehicle', 'park bike', 'car park', 'park', 'valet', 'garage', 'gadi', 'gaadi'], { related: ['site.directions', 'site.contact'] }),
  facility('ev-charging', 'charging electric vehicles', /\bev\b|electric (?:car|vehicle)|charging/i, ['ev', 'ev charging', 'ev charger', 'charging station', 'charging point', 'electric car', 'electric vehicle', 'charge my car'], { boost: 6 }),
  facility('wifi', 'Wi-Fi', /wi-?\s?fi|internet/i, ['wifi', 'wi fi', 'wify', 'internet', 'broadband', 'work from home', 'workation']),
  facility('network', 'mobile network coverage', /mobile (?:network|signal)|\bjio\b|\bairtel\b/i, ['mobile network', 'network', 'signal', 'mobile signal', 'jio', 'airtel', 'vodafone', 'mobile coverage']),
  facility('air-conditioning', 'air conditioning', /\ba\/?c\b|air.?condition/i, ['ac', 'a c', 'air conditioner', 'air conditioning', 'air conditioned', 'air condition', 'aircon', 'non ac', 'cooler', 'fan'], { related: ['site.rooms', 'site.price'] }),
  facility('heater', 'room heaters', /\bheaters?\b|heating/i, ['heater', 'room heater', 'heating', 'blanket'], { related: ['site.rooms', 'site.contact'] }),
  facility('hot-water', 'hot water', /hot water|geyser|water heater/i, ['hot water', 'geyser', 'water heater', 'garam pani', 'hot shower', 'solar water', '24 hour water', 'running water'], { boost: 7, related: ['site.rooms', 'site.contact'] }),
  facility('tv', 'a television', /\btv\b|television/i, ['tv', 'television', 'smart tv', 'netflix', 'cable'], { related: ['site.rooms', 'site.contact'] }),
  facility('balcony', 'a balcony or sit-out', /balcon|terrace|sit.?out|lanai|veranda/i, ['balcony', 'terrace', 'sit out', 'sitout', 'lanai', 'verandah', 'veranda', 'private balcony'], { related: ['site.view', 'site.rooms'] }),
  facility('fridge-kettle', 'a fridge or kettle in the room', /fridge|refrigerator|kettle|mini.?bar/i, ['fridge', 'refrigerator', 'kettle', 'mini bar', 'minibar', 'microwave'], { related: ['site.rooms', 'site.contact'] }),
  facility('toiletries', 'towels and toiletries', /towels?|toiletr|\bsoap\b|shampoo|hair.?dryer/i, ['towel', 'toiletry', 'soap', 'shampoo', 'toothbrush', 'hair dryer', 'hairdryer', 'iron', 'slipper', 'bedsheet'], { related: ['site.rooms', 'site.contact'] }),
  facility('bathroom', 'the bathrooms', /bath(?:room|tub)|washroom|toilet|en.?suite|jacuzzi/i, ['bathroom', 'washroom', 'toilet', 'attached bathroom', 'private bathroom', 'bathtub', 'bath tub', 'jacuzzi', 'western toilet', 'commode', 'shower'], { related: ['site.rooms', 'site.contact'] }),
  facility('power', 'power backup', /power (?:back.?up|cut)|generator|inverter|electricity/i, ['power backup', 'power cut', 'generator', 'inverter', 'electricity', 'light cut', 'power', 'load shedding', 'backup']),
  facility('laundry', 'laundry', /laundry|washing|ironing/i, ['laundry', 'washing machine', 'wash clothe', 'dry clean']),
  facility('gym', 'a gym', /\bgym\b|fitness/i, ['gym', 'fitness', 'workout', 'exercise', 'yoga', 'treadmill']),
  facility('spa', 'a spa or massage', /\bspa\b|massage|sauna/i, ['spa', 'massage', 'sauna', 'steam bath', 'wellness', 'ayurveda']),
  facility('bonfire', 'bonfires', /bon.?fire|camp.?fire/i, ['bonfire', 'bon fire', 'campfire', 'camp fire', 'shekoti']),
  facility('music', 'music or DJ nights', /\bmusic\b|\bdj\b|karaoke|live band/i, ['music', 'dj', 'karaoke', 'loud music', 'speaker', 'live band', 'dance']),
  facility('games', 'games', /\bgames?\b|carrom|table tennis|cricket|badminton|cycling|bicycle/i, ['game', 'indoor game', 'outdoor game', 'carrom', 'table tennis', 'badminton', 'cricket', 'chess', 'cycling', 'cycle', 'bicycle', 'sport'], { also: /pool|play/i, related: ['site.activities', 'site.play-area'] }),
  facility('camping', 'camping or tents', /\bcamping\b|\btents?\b/i, ['camping', 'tent', 'tent stay'], { related: ['site.rooms', 'site.contact'] }),
  facility('strawberry', 'strawberry farm visits', /strawberr/i, ['strawberry', 'farm visit', 'farm tour', 'fruit picking', 'visit farm', 'visit the farm', 'visit a farm', 'mulberry', 'raspberry'], { question: 'Can we visit a strawberry farm?', related: ['site.nearby', 'site.activities'], note: 'For the season and timings' }),
  facility('pets', 'bringing pets', /\bpets?\b|\bdogs?\b/i, ['pet', 'dog', 'cat', 'puppy', 'animal', 'pet friendly', 'pet allowed', 'kutta'], { related: ['site.house-rules', 'site.contact'] }),
  facility('smoking', 'smoking', /smok/i, ['smoke', 'smoking', 'cigarette', 'hookah', 'vape', 'non smoking', 'smoking room'], { related: ['site.house-rules', 'site.contact'] }),
  facility('alcohol', 'alcohol', /alcohol|liquor|\bbar\b|\bbeer\b|\bwine\b/i, ['alcohol', 'liquor', 'beer', 'wine', 'whisky', 'whiskey', 'bar', 'daru', 'drinking', 'drink allowed', 'hard drink', 'byob'], { related: ['site.house-rules', 'site.contact'] }),
  facility('couples', 'our policy for couples', /couple/i, ['unmarried couple', 'unmarried', 'couple friendly', 'couple allowed', 'couple', 'boyfriend', 'girlfriend', 'honeymoon', 'local id', 'live in'], { related: ['site.rooms', 'site.contact'] }),
  facility('id-proof', 'which ID to bring', /\bid\b|aadhaa?r|passport|identity/i, ['id proof', 'id card', 'aadhar', 'aadhaar', 'adhar', 'pan card', 'passport', 'identity', 'identity proof', 'driving licence', 'driving license', 'document', 'what id', 'which id', 'foreigner'], { boost: 6, related: ['site.check-in-out', 'site.contact'] }),
  facility('visitors', 'visitors who are not staying', /visitors? (?:are|is|not|must|may)|day guests?|outside guests?/i, ['visitor', 'friend visit', 'outside guest', 'non staying'], { related: ['site.house-rules', 'site.contact'] }),
  facility('day-visit', 'day visits without a room', /day (?:visit|picnic|outing|use)|picnic/i, ['day visit', 'day use', 'day picnic', 'day outing', 'one day visit', 'picnic', 'few hour', 'hourly', 'hour stay', 'without stay', 'without staying', 'only pool', 'entry fee', 'entry ticket', 'entry charge'], { boost: 6, related: ['site.facilities', 'site.contact'] }),
  facility('accessibility', 'step-free access', /wheel.?chair|step.?free|ramp|\blift\b|elevator|ground.?floor/i, ['wheelchair', 'wheel chair', 'lift', 'elevator', 'ramp', 'disabled', 'handicapped', 'stair', 'ground floor', 'suitable for senior', 'for elderly', 'for old parent']),
  facility('garden', 'a garden or lawn', /\bgardens?\b|\blawns?\b/i, ['garden', 'lawn', 'outdoor seating', 'open space']),
  facility('insects', 'mosquitoes or insects', /mosquito|insect/i, ['mosquito', 'mosquitoe', 'insect', 'snake', 'mosquito net', 'machhar']),
  facility('bachelors', 'bachelor or stag groups', /bachelor|\bstag\b/i, ['bachelor', 'stag', 'bachelorette', 'only boy', 'boy group', 'group of boy', 'group of friend'], { related: ['site.house-rules', 'site.contact'] }),
  facility('medical', 'medical help nearby', /doctor|hospital|first.?aid|medical/i, ['doctor', 'hospital', 'medical', 'first aid', 'medicine', 'pharmacy', 'chemist', 'clinic', 'ambulance']),
  facility('safety', 'safety and security', /cctv|security|\bguard\b|\bsafe\b/i, ['safe', 'safety', 'security', 'secure', 'cctv', 'guard', 'locker', 'solo female', 'solo traveller', 'solo traveler', 'girl alone', 'lady alone'], { boost: 4 }),
  facility('reception-hours', 'reception hours', /24.?(?:x|\/)?.?7|24.?hours?|reception/i, ['reception', 'front desk', 'caretaker', '24 7', '24x7', '24 hour', 'late night arrival', 'midnight', 'gate close', 'gate timing'], { related: ['site.check-in-out', 'site.contact'] }),
  facility('driver', 'rooms for drivers', /\bdrivers?\b/i, ['driver', 'driver room', 'driver accommodation', 'driver stay'], { related: ['site.contact', 'site.price'] }),
  facility('luggage', 'keeping luggage', /luggage|baggage|cloak/i, ['luggage', 'baggage', 'bag', 'cloak room', 'store bag']),
  facility('atm', 'an ATM or fuel nearby', /\batm\b|petrol|fuel/i, ['atm', 'petrol', 'petrol pump', 'fuel', 'diesel', 'cng']),
  facility('transfer', 'pick-up or taxis', /pick.?up|transfer|\btaxi\b|\bcabs?\b|shuttle/i, ['pickup', 'pick up', 'pick us up', 'pick me up', 'drop off', 'drop facility', 'pick and drop', 'taxi', 'cab', 'transfer', 'shuttle', 'rickshaw', 'car rental', 'rent a car', 'bike rental', 'rent a bike', 'local transport'], { boost: 7, related: ['site.directions', 'site.contact'] }),

  /* ── Your booking ── */
  {
    intent: 'site.cancellation',
    question: 'What is your cancellation policy?',
    label: 'cancellations',
    keywords: ['cancel', 'cancellation', 'cancelling', 'canceling', 'cancelled', 'refund', 'refundable', 'non refundable', 'money back', 'no show', 'cancellation policy', 'cancellation charge', 'cancellation fee', 'refund policy'],
    boost: 3,
    related: ['site.manage-booking', 'site.payment'],
    answer(f) {
      const policy = f.settings.cancellation.policyText || f.content.policies.cancellationSummary;
      if (!policy) return unknown();
      if (!f.settings.cancellation.allowGuestCancellation) return known(`${sentence(policy)} To cancel, please ${howToReachStaff(f)}.`);
      return known(`${sentence(policy)} To cancel, open your booking under Find booking with your booking reference and your email or phone number.`, LINKS.findBooking);
    },
  },
  {
    intent: 'site.change-booking',
    label: 'changing a booking',
    keywords: ['change date', 'change my date', 'change the date', 'date change', 'change booking', 'change my booking', 'change the booking', 'modify', 'modification', 'reschedule', 'postpone', 'prepone', 'shift date', 'shift my booking', 'extend my stay', 'extend stay', 'extend booking', 'add a room to my booking', 'edit booking', 'change room', 'change guest name', 'change my name'],
    boost: 4,
    related: ['site.cancellation', 'site.manage-booking'],
    answer: (f) => known(`To change dates, rooms or guest details, please ${howToReachStaff(f)} with your booking reference. You can check your current booking under Find booking.`, LINKS.findBooking),
  },
  {
    intent: 'site.manage-booking',
    question: 'How do I find my booking?',
    label: 'your booking',
    keywords: ['my booking', 'my reservation', 'find booking', 'find my booking', 'booking status', 'booking confirmation', 'confirmation', 'booking confirmed', 'is my booking', 'voucher', 'booking id', 'booking reference', 'reference number', 'booking number', 'booking detail', 'view booking', 'check booking', 'print booking', 'download booking', 'no confirmation', 'not received'],
    boost: 1.5,
    related: ['site.cancellation', 'site.change-booking'],
    answer: () => known('Open Find booking and enter your booking reference with the email or phone number you booked with. You will see the status, payment and dates there.', LINKS.findBooking),
  },
  {
    intent: 'site.groups',
    label: 'group bookings and events',
    keywords: ['group', 'group booking', 'large group', 'big group', 'bulk booking', 'wedding', 'marriage', 'reception party', 'birthday', 'anniversary', 'party', 'event', 'function', 'conference', 'corporate', 'team outing', 'office trip', 'school trip', 'college trip', 'reunion', 'get together', 'whole property', 'entire property', 'full property', 'whole hotel', 'entire hotel', 'full hotel', 'all room', 'book all', 'new year party', 'banquet', 'hall', 'decoration', 'pre wedding', 'photo shoot', 'photoshoot'],
    boost: 3,
    related: ['site.rooms', 'site.price'],
    answer: (f) => known(`You can book up to ${plural(f.settings.booking.maxRoomsPerBooking, 'room')} in one online booking. For a larger group, a party or an event, please ${howToReachStaff(f)} so our team can tell you what is possible.`, LINKS.contact),
  },
  {
    intent: 'site.stay-length',
    label: 'how long you can stay',
    keywords: ['minimum stay', 'minimum night', 'min stay', 'maximum stay', 'maximum night', 'how many night', 'how many day', 'how long can', 'long stay', 'monthly', 'weekly stay', 'one month', 'how far in advance', 'how early can', 'how much in advance', 'advance booking', 'book in advance', 'stay one night', 'stay for one night', 'only one night', 'just one night', 'for one night only'],
    boost: 3,
    related: ['site.availability', 'site.price'],
    answer: ({ settings: { booking: b } }) => known(`You can book online for up to ${plural(b.maxNights, 'night')} and as far as ${plural(b.maxAdvanceDays, 'day')} ahead. If some dates need a minimum stay, the Rooms page tells you when you pick them.`, LINKS.rooms),
  },
  {
    intent: 'site.account',
    label: 'your account',
    keywords: ['login', 'log in', 'sign in', 'signin', 'sign up', 'signup', 'password', 'forgot password', 'reset password', 'account', 'register', 'registration', 'otp'],
    boost: 1,
    related: ['site.manage-booking', 'site.how-to-book'],
    answer: (f) => known(`You don't need an account: anyone can book, and Find booking opens your booking with its reference. If you can't sign in to an account you made earlier, please ${howToReachStaff(f)}.`, LINKS.findBooking),
  },

  /* ── Money ── */
  {
    intent: 'site.offers',
    question: 'Do you have any offers?',
    label: 'offers',
    keywords: ['offer', 'discount', 'coupon', 'coupon code', 'promo', 'promo code', 'promotion', 'deal', 'sale', 'concession', 'special price', 'negotiate', 'negotiable', 'less price', 'cashback'],
    boost: 3,
    related: ['site.price', 'site.how-to-book'],
    answer(f) {
      if (!f.offers.length) return known('There are no offers on the website right now. The Rooms page shows the price for your dates.', LINKS.rooms);
      const lines = f.offers.slice(0, 4).map((o) => {
        const off = o.discount.kind === 'PERCENT' ? `${o.discount.value}% off` : `${formatMoney(o.discount.value)} off`;
        return `${o.name}: ${off}${o.minNights ? ` for stays of ${plural(o.minNights, 'night')} or more` : ''}${o.description ? `. ${sentence(o.description)}` : ''}`;
      });
      return known(`Current offers:\n${bullets(lines)}`, LINKS.rooms);
    },
  },
  {
    intent: 'site.tax',
    label: 'GST bills and receipts',
    keywords: ['gst', 'gst bill', 'gst invoice', 'invoice', 'bill', 'receipt', 'tax', 'taxes', 'gst number', 'hidden charge'],
    boost: 2.5,
    related: ['site.price', 'site.contact'],
    answer: (f) =>
      known(`${f.settings.tax.enabled ? 'GST is listed in the price breakdown you see before paying.' : 'The total you see before paying is inclusive of all charges.'} For a GST bill or a receipt, please ${howToReachStaff(f)}.`),
  },
  {
    intent: 'site.payment',
    question: 'How can I pay?',
    label: 'payment',
    keywords: ['pay', 'payment', 'payment method', 'payment mode', 'payment option', 'upi', 'gpay', 'google pay', 'phonepe', 'phone pe', 'paytm', 'bhim', 'card', 'credit card', 'debit card', 'cash', 'advance', 'advance payment', 'deposit', 'net banking', 'netbanking', 'bank transfer', 'neft', 'emi', 'pay at hotel', 'pay later', 'pay on arrival', 'qr', 'qr code', 'utr', 'token amount', 'partial payment', 'full payment', 'booking amount', 'security deposit', 'bank account', 'bank detail', 'account number', 'upi id'],
    boost: 2.5,
    related: ['site.how-to-book', 'site.cancellation'],
    answer(f) {
      const { payments, channels } = f.settings;
      if (channels.websiteBookingMode === 'STAYFLEXI_EMBED') return known(`You pay on our booking page when you book. For any other way to pay, please ${howToReachStaff(f)}.`, LINKS.rooms);
      if (!payments.upiVpa) return known(`Online payment isn't open yet. To book and pay, please ${howToReachStaff(f)}.`, LINKS.contact);
      const { cashAdvanceThreshold, cashAdvanceBelow, cashAdvanceAbove } = payments;
      const advance = cashAdvanceBelow === cashAdvanceAbove ? `an advance of ${formatMoney(cashAdvanceBelow)}` : `an advance (${formatMoney(cashAdvanceBelow)} for totals up to ${formatMoney(cashAdvanceThreshold)}, ${formatMoney(cashAdvanceAbove)} above that)`;
      const ways = [payments.guestMethods.includes('UPI') && 'the full amount', payments.guestMethods.includes('CASH') && `${advance} and the rest at the hotel`].filter((w): w is string => Boolean(w));
      return known(`You pay by UPI (Google Pay, PhonePe, Paytm or any UPI app) while booking: ${listOf(ways, 'or')}. Then enter the UPI transaction number, and our team confirms the booking once the payment is checked.`, LINKS.rooms);
    },
  },

  /* ── Getting here ── */
  {
    intent: 'site.location',
    question: 'Where are you located?',
    label: 'our location',
    keywords: ['location', 'located', 'locate', 'address', 'where are you', 'where r u', 'where is it', 'where is this', 'where exactly', 'which place', 'which village', 'which area', 'which city', 'map', 'google map', 'landmark', 'pincode', 'pin code', 'situated', 'kahan', 'kaha', 'kidhar', 'kuthe', 'jagah', 'pata', 'patta', 'share location', 'gps', 'coordinate', 'in mahabaleshwar'],
    hints: ['where', 'where is', 'mahabaleshwar', 'burdani'],
    boost: 1.5,
    related: ['site.directions', 'site.nearby'],
    answer(f) {
      const where = address(f);
      if (!where) return unknown();
      return known(join(`We're at ${sentence(where)}`, mention(f, /\bkm\b|kilomet/i)), f.content.contact.mapEmbedUrl ? LINKS.map : LINKS.contact);
    },
  },
  {
    intent: 'site.directions',
    question: 'How do I reach you?',
    label: 'directions',
    keywords: ['reach', 'how to come', 'how do i come', 'how can i come', 'how can we come', 'get there', 'get to you', 'get to the hotel', 'get to the resort', 'get to the property', 'route', 'direction', 'by road', 'by car', 'by train', 'by bus', 'by air', 'train', 'bus', 'bus stand', 'bus stop', 'airport', 'railway', 'railway station', 'flight', 'how far', 'distance', 'km', 'kilometer', 'kilometre', 'far from', 'drive', 'driving', 'road condition', 'kaise aaye', 'kaise aana', 'kaise pahuche', 'kaise pahunche', 'kaise jana', 'kasa yaycha', 'travel time', 'how long does it take'],
    hints: ['from', 'pune', 'mumbai', 'satara', 'panchgani', 'wai', 'nashik', 'kolhapur', 'goa', 'station', 'travel', 'mahabaleshwar', 'market'],
    boost: 1,
    related: ['site.location', 'site.nearby'],
    answer(f) {
      const where = address(f);
      if (!where) return unknown();
      return known(
        join(`We're at ${sentence(where)}`, mention(f, /\bkm\b|kilomet/i), f.content.contact.mapEmbedUrl && 'The map on our Contact page shows the route and distance from wherever you start.', `If you need help finding us, ${howToReachStaff(f)}.`),
        f.content.contact.mapEmbedUrl ? LINKS.map : LINKS.contact,
      );
    },
  },
  {
    intent: 'site.nearby',
    question: 'What is there to see nearby?',
    label: 'places to see nearby',
    keywords: ['nearby', 'near by', 'near you', 'sightseeing', 'sight seeing', 'tourist', 'attraction', 'place to visit', 'place to see', 'thing to see', 'what to see', 'to see', 'explore', 'view point', 'viewpoint', 'tourist point', 'famous point', 'point to see', 'waterfall', 'trek', 'trekking', 'temple', 'pratapgad', 'venna', 'lake', 'boating', 'tapola', 'panchgani', 'arthur seat', 'kaas', 'mapro', 'market', 'shopping', 'ghumne', 'what is around', 'around the hotel', 'around you', 'day trip', 'itinerary', 'sunset point', 'fort', 'dam', 'river', 'tour package', 'local guide'],
    boost: 0.5,
    related: ['site.strawberry', 'site.directions'],
    answer(f) {
      const found = mentions(f, /day trip|sightsee|market|strawberr|\bfarms?\b|villages of|lake|fort|waterfall|trek|temple/i, 3);
      return found.length ? known(bullets(found)) : unknown();
    },
  },
  {
    intent: 'site.weather',
    label: 'the weather or the best season to visit',
    keywords: ['weather', 'climate', 'temperature', 'rain', 'raining', 'rainy', 'monsoon', 'best time to visit', 'best season', 'best month', 'best time to come', 'season', 'winter', 'summer', 'snow', 'fog', 'cold', 'humid', 'mausam'],
    boost: 2,
    related: ['site.nearby', 'site.contact'],
    answer: () => unknown(),
  },

  /* ── Staying with us ── */
  {
    intent: 'site.occupancy',
    question: 'How many people can stay in a room?',
    label: 'how many people a room takes',
    keywords: ['how many people', 'how many person', 'how many guest', 'how many adult', 'how many member', 'how many can stay', 'capacity', 'occupancy', 'extra bed', 'extra person', 'extra people', 'extra guest', 'extra adult', 'extra mattress', 'extra member', 'mattress', 'triple sharing', 'triple occupancy', 'double occupancy', 'single occupancy', 'family room', 'kitne log', 'kitne aadmi', 'maximum guest', 'maximum people', 'max guest', 'max people', 'same room', 'sharing'],
    hints: ['people', 'person', 'adult', 'member', 'family', 'stay', 'log', 'one room', '1 room'],
    boost: 0.5,
    related: ['site.price', 'site.children'],
    answer: (f) => (f.rooms.length ? known(bullets(f.rooms.map(sleeps)), LINKS.rooms) : unknown()),
  },
  {
    intent: 'site.children',
    question: 'Are children welcome?',
    label: 'staying with children',
    keywords: ['child', 'children', 'kid', 'infant', 'baby', 'toddler', 'newborn', 'bacche', 'bachche', 'baccha', 'year old', 'child policy', 'child charge', 'child free', 'crib', 'cot', 'baby food', 'minimum age', 'age limit'],
    boost: 2.5,
    related: ['site.play-area', 'site.pool'],
    answer(f) {
      const rooms = f.rooms.filter((r) => r.maxChildren > 0).map((r) => `${r.name}: up to ${plural(r.maxChildren, 'child', 'children')}${r.extraChildPrice > 0 ? `, ${formatMoney(r.extraChildPrice)} per child a night beyond the ${plural(r.baseOccupancy, 'guest')} included` : ''}`);
      const fun = f.content.amenities.filter((a) => /baby|child|kid|play/i.test(a));
      if (!rooms.length && !fun.length) return unknown();
      return known([rooms.length > 0 && `Children can stay in:\n${bullets(rooms)}`, fun.length > 0 && `For the little ones: ${listOf(fun)}.`, `For ${rooms.length ? 'cots, baby food or age limits' : 'children staying in the rooms, cots or age limits'}, please ${howToReachStaff(f)}.`].filter(Boolean).join('\n'));
    },
  },
  {
    intent: 'site.view',
    question: 'What views do the rooms have?',
    label: 'the view',
    keywords: ['view', 'valley', 'valley view', 'room view', 'mountain', 'scenery', 'sunrise', 'sunset', 'scenic', 'hill', 'lake view', 'nature'],
    boost: 1,
    related: ['site.rooms', 'site.balcony'],
    answer(f) {
      const says = mention(f, /\bviews?\b|valley/i);
      const rooms = f.rooms.filter((r) => r.view).map((r) => `${r.name}: ${r.view}`);
      return says || rooms.length ? known([says, rooms.length > 0 && bullets(rooms)].filter(Boolean).join('\n'), LINKS.rooms) : unknown();
    },
  },
  {
    intent: 'site.activities',
    question: 'What can we do there?',
    label: 'activities',
    keywords: ['activity', 'thing to do', 'what to do', 'what can we do', 'what can i do', 'fun', 'entertainment', 'adventure', 'enjoy', 'enjoyment', 'timepass', 'bored'],
    boost: 1,
    related: ['site.strawberry', 'site.nearby'],
    answer(f) {
      const found = mentions(f, /pool|play|farm|trek|game|bon.?fire|day trip|cycling/i, 3);
      return found.length ? known(bullets(found)) : unknown();
    },
  },
  {
    intent: 'site.house-rules',
    label: 'our house rules',
    keywords: ['rule', 'house rule', 'hotel rule', 'hotel policy', 'policy', 'restriction', 'not allowed', 'terms', 'term and condition', 'condition', 'guideline', 'do and dont', 'niyam'],
    boost: 0.5,
    related: ['site.check-in-out', 'site.cancellation'],
    answer: ({ content: { policies } }) => (policies.houseRules.length ? known(`Our house rules:\n${bullets(policies.houseRules.map(sentence))}`) : unknown()),
  },
  {
    intent: 'site.reviews',
    label: 'guest reviews',
    keywords: ['review', 'rating', 'testimonial', 'google review', 'guest review', 'feedback', 'experience of guest', 'how is the hotel', 'is it good', 'good hotel', 'worth it', 'recommend'],
    boost: 1,
    related: ['site.about', 'site.facilities'],
    answer: ({ reviews }) => (reviews.length ? known(`What guests say:\n${bullets(reviews.map((r) => `“${r.text.length > 220 ? `${r.text.slice(0, 217).trimEnd()}…` : r.text}” ${r.name}, ${r.rating}/5`))}`) : unknown()),
  },
  {
    intent: 'site.social',
    label: 'our social media pages',
    keywords: ['instagram', 'insta', 'facebook', 'youtube', 'twitter', 'social media', 'tripadvisor', 'trip advisor', 'video'],
    boost: 1.5,
    related: ['site.contact', 'site.about'],
    answer({ content: { social } }) {
      const names = { instagram: 'Instagram', facebook: 'Facebook', x: 'X', youtube: 'YouTube', tripadvisor: 'Tripadvisor' } as const;
      const pages = (Object.keys(names) as (keyof typeof names)[]).filter((k) => social[k]).map((k) => `${names[k]}: ${social[k]}`);
      return pages.length ? known(`Find us here:\n${bullets(pages)}`) : unknown();
    },
  },
  {
    intent: 'site.check-in-out',
    question: 'What are the check-in and check-out times?',
    label: 'check-in and check-out',
    keywords: ['check in', 'checkin', 'check out', 'checkout', 'check in time', 'check out time', 'early check in', 'late check out', 'early checkin', 'late checkout', 'arrival time', 'departure time', 'reporting time', 'vacate', 'timing', 'arrive', 'arrival', 'early arrival', 'what time can'],
    hints: ['time', 'what time', 'when', 'early', 'late', 'leave', 'come', 'reach'],
    boost: 0,
    related: ['site.how-to-book', 'site.directions'],
    answer(f) {
      const { hotel } = f.settings;
      const { policies } = f.content;
      return known(`Check-in is from ${clock(policies.checkInTime || hotel.checkInTime)} and check-out is until ${clock(policies.checkOutTime || hotel.checkOutTime)}. To arrive earlier or leave later, please ${howToReachStaff(f)} to ask if it is possible that day.`);
    },
  },

  /* ── Broad topics ── */
  {
    intent: 'site.availability',
    question: 'Are rooms available on my dates?',
    label: 'availability',
    keywords: ['available', 'availability', 'availablity', 'availble', 'vacancy', 'vacant', 'any room', 'room free', 'free room', 'room left', 'are left', 'sold out', 'full', 'fully booked', 'khali', 'milega'],
    hints: ['today', 'tonight', 'tomorrow', 'weekend', 'this weekend', 'next week', 'date', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec', 'diwali', 'christma', 'new year', 'aaj', 'kal', 'room'],
    boost: 0.5,
    related: ['site.price', 'site.how-to-book'],
    answer: (f) =>
      f.rooms.length
        ? known(`Availability changes through the day, so I can't promise a room here. Choose your check-in and check-out dates on the Rooms page to see which rooms are free and the exact price. For help with your dates, ${howToReachStaff(f)}.`, LINKS.rooms)
        : known(`Rooms aren't listed for online booking yet. To check your dates, please ${howToReachStaff(f)}.`, LINKS.contact),
  },
  {
    intent: 'site.price',
    question: 'How much do the rooms cost?',
    label: 'room prices',
    keywords: ['price', 'pricing', 'rate', 'cost', 'tariff', 'charge', 'how much', 'rent', 'fare', 'fee', 'kitna', 'kitne', 'kitne ka', 'kiti', 'kiraya', 'bhada', 'paisa', 'paise', 'budget', 'cheap', 'cheapest', 'expensive', 'affordable', 'rs', 'rupee', 'package', 'per night', 'per day', 'per person', 'quotation', 'quote'],
    hints: ['weekend', 'weekday', 'night', 'low'],
    boost: 1.5,
    related: ['site.occupancy', 'site.offers'],
    answer(f) {
      if (!f.rooms.length) return unknown();
      return known(`${bullets(f.rooms.map((r) => `${r.name}: ${roomPrice(r, f)}`))}\n${f.settings.tax.enabled ? 'Taxes are added at checkout.' : 'Prices are inclusive of all charges.'} They can change with the season, so pick your dates on the Rooms page for the exact total.`, LINKS.rooms);
    },
  },
  {
    intent: 'site.how-to-book',
    question: 'How do I book a room?',
    label: 'booking',
    keywords: ['book', 'booking', 'reserve', 'reservation', 'how to book', 'how do i book', 'how can i book', 'book online', 'online booking', 'book a room', 'booking process', 'booking procedure', 'want to stay', 'hold a room', 'hold room', 'block a room'],
    related: ['site.payment', 'site.cancellation'],
    answer(f) {
      const { payments, channels } = f.settings;
      const native = channels.websiteBookingMode !== 'STAYFLEXI_EMBED';
      if (!f.rooms.length || (native && !payments.upiVpa)) return known(`Online booking isn't open yet. To book a room, please ${howToReachStaff(f)}.`, LINKS.contact);
      const last = native ? 'Fill in your details, pay by UPI and enter the transaction number. You get a booking reference straight away' : 'Fill in your details and pay on our booking page';
      return known(`1. Choose your dates and number of guests on the Rooms page.\n2. Pick a room.\n3. ${last}.\nIf you'd rather book with a person, ${howToReachStaff(f)}.`, LINKS.rooms);
    },
  },
  {
    intent: 'site.rooms',
    question: 'What rooms do you have?',
    label: 'our rooms',
    keywords: ['room', 'room type', 'type of room', 'kind of room', 'which room', 'room option', 'accommodation', 'deluxe', 'executive', 'suite', 'cottage', 'villa', 'photo', 'picture', 'image', 'gallery', 'bed', 'bed type', 'double bed', 'king bed', 'king size', 'queen bed', 'twin bed', 'room size', 'square feet', 'kamra', 'kholi', 'lodge'],
    related: ['site.price', 'site.occupancy'],
    answer(f) {
      if (!f.rooms.length) return unknown();
      const lines = f.rooms.map((r) => join(`${r.name}: ${roomPrice(r, f)}, up to ${plural(r.maxOccupancy, 'guest')}.`, r.shortDescription && sentence(r.shortDescription)));
      return known(`We have ${plural(f.rooms.length, 'type')} of room:\n${bullets(lines)}`, LINKS.rooms);
    },
  },
  {
    intent: 'site.facilities',
    question: 'What facilities do you have?',
    label: 'our facilities',
    keywords: ['facility', 'amenity', 'what do you have', 'what do you offer', 'do you offer', 'service do you offer', 'what is included', 'what included', 'included', 'service', 'feature', 'suvidha', 'inclusion', 'what all', 'family friendly', 'good for family', 'suitable for family', 'suitable for kid'],
    related: ['site.food', 'site.pool'],
    answer(f) {
      if (!f.content.amenities.length) return unknown();
      return known(`Here is what we have:\n${bullets(f.content.amenities)}\nFor anything not on this list, please ${howToReachStaff(f)}.`);
    },
  },
  {
    intent: 'site.contact',
    question: 'How can I contact you?',
    label: 'contact details',
    keywords: ['contact', 'phone', 'call', 'phone number', 'mobile number', 'contact number', 'your number', 'telephone', 'mobile', 'whatsapp', 'email', 'mail', 'talk to', 'speak to', 'speak with', 'talk with', 'customer care', 'support', 'manager', 'owner', 'agent', 'real person', 'human', 'call back', 'callback', 'helpline', 'enquiry', 'inquiry', 'complaint', 'complain', 'problem', 'issue', 'emergency', 'urgent', 'help', 'left my', 'forgot my', 'lost my', 'lost and found', 'sampark', 'job', 'hiring', 'career'],
    hints: ['number'],
    boost: 0.5,
    related: ['site.location', 'site.how-to-book'],
    answer({ content: { contact } }) {
      const lines = [contact.phone && `Phone: ${contact.phone}`, contact.whatsapp && `WhatsApp: ${contact.whatsapp}`, contact.email && `Email: ${contact.email}`].filter((l): l is string => Boolean(l));
      return known(lines.length ? `Our team will be glad to help:\n${bullets(lines)}` : 'Send us a message from our Contact page and our team will reply.', LINKS.contact);
    },
  },
  {
    intent: 'site.about',
    question: 'Tell me about the hotel',
    label: 'the hotel',
    keywords: ['about you', 'about the hotel', 'about hotel', 'about the resort', 'about resort', 'about the property', 'about the place', 'about this place', 'about your hotel', 'about your place', 'about yourself', 'what is this place', 'what is this', 'agro tourism', 'agri tourism', 'agrotourism', 'history', 'why should', 'what make', 'describe', 'introduce', 'introduction', 'information', 'detail', 'more info', 'info', 'special about'],
    hints: ['hotel', 'resort', 'homestay', 'farmhouse', 'farm stay', 'property', 'tell me about'],
    related: ['site.facilities', 'site.rooms'],
    answer: ({ content: { intro, footer } }) => {
      const text = footer.about || intro.body;
      return text ? known(sentence(text), LINKS.rooms) : unknown();
    },
  },
];

const BY_INTENT = new Map(TOPICS.map((t) => [t.intent, t]));
const matcher = new TopicMatcher(TOPICS);

/** Offered as tappable questions, most asked first. */
const QUICK_TOPICS = ['site.location', 'site.price', 'site.check-in-out', 'site.facilities', 'site.how-to-book', 'site.cancellation', 'site.rooms', 'site.payment', 'site.contact', 'site.nearby'];
const MAX_TOPICS_PER_REPLY = 3;
const RELATED_LIMIT = 2;

export interface SiteReply {
  reply: string;
  /** Topics the website covers; empty when it had nothing on what was asked. */
  answered: string[];
  /** Topics asked about that the website says nothing on. */
  missing: string[];
  link?: SiteLink;
  suggestions: string[];
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The hotel's own name is not a question ("Shelar Agro Tourism price" is about the price). */
function withoutHotelName(text: string, { content, settings }: SiteFacts): string {
  const { hotelName, tagline } = content.brand;
  // Longest first. Guests also use the business name, and write "Shelars", "Shelar's" or just "Shelar".
  const names = [`${hotelName} ${tagline}`, settings.hotel.name, hotelName].map((n) => n.trim().split(/\s+/).filter(Boolean)).filter((words) => words.length);
  if (!names.length) return text;
  const patterns = names.map((words) => words.map((w) => `${escapeRegExp(w.replace(/['’]s$/i, ''))}(?:['’]?s)?`).join('\\s+'));
  return text.replace(new RegExp(`\\b(?:${patterns.join('|')})\\b`, 'gi'), ' hotel ');
}

/** The room category a question names, by its full name or its first two words ("valley view" for "Valley View Deluxe"), and the question without it. */
function namedRoom(text: string, rooms: Room[]): { room: Room; rest: string } | null {
  const pattern = (words: string[]) => new RegExp(`\\b${words.map(escapeRegExp).join('[\\s-]+')}\\b`, 'i');
  const namesOf = rooms.map((room) => ({ room, words: room.name.trim().split(/[\s-]+/) }));
  const start = (words: string[]) => words.slice(0, 2).join(' ').toLowerCase();
  const found =
    namesOf.map(({ room, words }) => ({ room, match: pattern(words) })).find((r) => r.match.test(text)) ??
    namesOf
      .filter(({ words }) => words.length > 2 && namesOf.filter((other) => start(other.words) === start(words)).length === 1)
      .map(({ room, words }) => ({ room, match: pattern(words.slice(0, 2)) }))
      .find((r) => r.match.test(text));
  return found ? { room: found.room, rest: text.replace(found.match, ' ') } : null;
}

/** Topics answered by the room's own details when a room is named. */
const ROOM_DETAIL_TOPICS = new Set(['site.price', 'site.rooms', 'site.view', 'site.occupancy', 'site.children', 'site.about']);

function suggestionsAfter(intents: string[], facts: SiteFacts): string[] {
  const candidates = [...intents.flatMap((i) => BY_INTENT.get(i)?.related ?? []), ...QUICK_TOPICS];
  const out: string[] = [];
  for (const intent of candidates) {
    const topic = BY_INTENT.get(intent);
    if (out.length === RELATED_LIMIT) break;
    if (!topic?.question || intents.includes(intent) || out.includes(topic.question) || !topic.answer(facts).known) continue;
    out.push(topic.question);
  }
  return out;
}

/** Answers from the website's own data, or null when the question points to no topic at all. */
export function answerFromSite(message: string, facts: SiteFacts): SiteReply | null {
  const text = withoutHotelName(message, facts);
  const named = namedRoom(text, facts.rooms);
  const intents = matcher.matchAll(named?.rest ?? text, MAX_TOPICS_PER_REPLY);
  if (!intents.length && !named) return null;

  const texts: string[] = [];
  const answered: string[] = [];
  const missing: SiteTopic[] = [];
  const nearMisses: string[] = [];
  let link: SiteLink | undefined;
  const add = (intent: string, a: TopicAnswer) => {
    answered.push(intent);
    texts.push(a.text);
    link ??= a.link;
  };

  if (named && intents.every((i) => ROOM_DETAIL_TOPICS.has(i))) add('site.rooms', roomDetails(named.room, facts));
  else
    for (const intent of intents) {
      const topic = BY_INTENT.get(intent)!;
      const a = topic.answer(facts);
      if (a.known) add(intent, a);
      else {
        missing.push(topic);
        if (a.text) nearMisses.push(a.text);
      }
    }

  if (missing.length) {
    texts.push(join(`I don't have confirmed details about ${listOf(missing.map((t) => t.label), 'or')}, so I'd rather not guess. Please ${howToReachStaff(facts)} and our team will tell you.`, ...nearMisses.map((n) => `What I can tell you: ${n}`)));
  }
  return { reply: texts.join('\n\n'), answered, missing: missing.map((t) => t.intent), link, suggestions: suggestionsAfter(intents.length ? intents : ['site.rooms'], facts) };
}

/** Questions the website can answer right now, for the greeting and the fallback; `skip` holds questions already offered. */
export function siteQuickQuestions(facts: SiteFacts, limit: number, skip: string[] = []): string[] {
  const covered = new Set(skip.map((q) => matcher.match(q)));
  return QUICK_TOPICS.filter((i) => !covered.has(i))
    .map((i) => BY_INTENT.get(i)!)
    .filter((t) => t.question && t.answer(facts).known)
    .slice(0, limit)
    .map((t) => t.question!);
}
