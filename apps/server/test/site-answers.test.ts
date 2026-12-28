import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONTENT } from '@/modules/content/content.defaults';
import { DEFAULT_SETTINGS } from '@/modules/settings/settings.defaults';
import { answerFromSite, siteQuickQuestions, type SiteFacts } from '@/modules/chatbot/site-answers';
import { GUEST_QUESTIONS, UNRELATED } from './fixtures/guest-questions';

const room = (over: Partial<SiteFacts['rooms'][number]>): SiteFacts['rooms'][number] => ({
  name: 'Valley View Deluxe',
  slug: 'valley-view-deluxe',
  shortDescription: '',
  description: '',
  amenities: [],
  baseOccupancy: 2,
  maxAdults: 3,
  maxChildren: 1,
  maxOccupancy: 3,
  basePrice: 300000,
  weekendPrice: 350000,
  extraAdultPrice: 50000,
  extraChildPrice: 0,
  ...over,
});

/** A new installation: the default website content, two room types, nothing else filled in. */
const facts = (over: Partial<SiteFacts> = {}): SiteFacts => ({
  content: DEFAULT_SITE_CONTENT,
  settings: DEFAULT_SETTINGS,
  rooms: [room({}), room({ name: 'Table Top Executive', slug: 'table-top-executive', basePrice: 230000, weekendPrice: 250000 })],
  offers: [],
  reviews: [],
  ...over,
});
const withUpi = facts({ settings: { ...DEFAULT_SETTINGS, payments: { ...DEFAULT_SETTINGS.payments, upiVpa: 'hotel@upi' } } });
const ask = (message: string, f = facts()) => answerFromSite(message, f);
const topicsOf = (message: string, f = facts()) => {
  const r = ask(message, f);
  return r ? [...r.answered, ...r.missing] : [];
};

describe('website answers: understanding', () => {
  const cases = Object.entries(GUEST_QUESTIONS).flatMap(([intent, questions]) => questions.map((q) => [q, intent] as const));
  it.each(cases)('%s → %s', (question, intent) => {
    // A question that names a room type is answered with that room's own details.
    expect(topicsOf(question)[0]).toBe(/valley view/.test(question) && !/^book/.test(question) ? 'site.rooms' : intent);
  });

  it.each(['shelar agro tourism price', 'Shelar’s price', "shelar's price", 'shelars price', 'price at Shelars Agro Tourism', 'shelar’s eco agro tourism and holiday homes price'])('does not take the hotel’s own name for a question: %s', (question) => {
    expect(topicsOf(question)).toEqual(['site.price']);
  });

  it.each(UNRELATED)('leaves an unrelated question to the fallback: %s', (question) => {
    expect(ask(question)).toBeNull();
  });
});

describe('website answers: only what the website says', () => {
  const contact = 'call or WhatsApp +91 93236 26381';

  it('answers the location with the address on the Contact page', () => {
    const r = ask('where is the location')!;
    expect(r.reply).toContain('Village Burdani, Mahabaleshwar-Tapola Road, Mahabaleshwar, Maharashtra');
    expect(r.reply).toContain('12 km from Mahabaleshwar’s main market');
    expect(r.link).toEqual({ label: 'See the map', to: '/contact' });
  });

  it('gives prices per room type, and one room type’s details when it is named', () => {
    expect(ask('what is the price')!.reply).toMatch(/Valley View Deluxe: ₹3,000 a night, ₹3,500 on Friday and Saturday nights[\s\S]*Table Top Executive: ₹2,300/);
    const one = ask('price of table top room?')!;
    expect(one.reply).toContain('₹2,300');
    expect(one.reply).not.toContain('Valley View');
    expect(one.link?.to).toBe('/rooms/table-top-executive');
  });

  it('admits what the website does not say, with the phone number, until the website says it', () => {
    const silent = ask('is there parking')!;
    expect(silent).toMatchObject({ answered: [], missing: ['site.parking'] });
    expect(silent.reply).toContain("I don't have confirmed details about parking");
    expect(silent.reply).toContain(contact);

    const listed = facts({ content: { ...DEFAULT_SITE_CONTENT, amenities: ['Free parking for guests'] } });
    expect(ask('is there parking', listed)).toMatchObject({ answered: ['site.parking'], missing: [], reply: 'At the property: Free parking for guests.' });
  });

  it('quotes a house rule instead of turning it into a yes', () => {
    const rules = facts({ content: { ...DEFAULT_SITE_CONTENT, policies: { ...DEFAULT_SITE_CONTENT.policies, houseRules: ['No pets', 'No smoking indoors'] } } });
    expect(ask('can I bring my dog', facts())!.answered).toEqual([]);
    expect(ask('are pets allowed', rules)!.reply).toBe('House rules: No pets.');
    expect(ask('what are the house rules', rules)!.reply).toContain('• No smoking indoors.');
  });

  it('says which rooms have a facility when only some do', () => {
    const f = facts({ rooms: [room({ amenities: ['Air conditioning'] }), room({ name: 'Table Top Executive', slug: 'table-top-executive' })] });
    expect(ask('do rooms have AC', f)!.reply).toBe('In the rooms: Air conditioning (Valley View Deluxe).');
  });

  it('does not send guests to an online checkout that is closed', () => {
    for (const q of ['how do I book', 'how can I pay']) {
      expect(ask(q)!.reply).toMatch(/isn't open yet/);
      expect(ask(q)!.reply).toContain(contact);
      expect(ask(q, withUpi)!.reply).not.toMatch(/isn't open yet/);
    }
    expect(ask('how much advance do I pay', withUpi)!.reply).toContain('₹1,500 for totals up to ₹4,000, ₹2,000 above that');
  });

  it('answers each part of a question that asks for several things', () => {
    expect(ask('address and phone number?')!.answered).toEqual(['site.location', 'site.contact']);
    const mixed = ask('do you have a pool and wifi')!;
    expect(mixed).toMatchObject({ answered: ['site.pool'], missing: ['site.wifi'] });
    expect(mixed.reply).toContain('Adult swimming pool');
    expect(mixed.reply).toContain("I don't have confirmed details about Wi-Fi");
    expect(ask('check in and check out time')!.answered).toEqual(['site.check-in-out']);
  });

  it('describes current offers only', () => {
    expect(ask('any discount?')!.reply).toContain('no offers on the website right now');
    const f = facts({ offers: [{ name: 'Monsoon escape', description: 'Weekdays only', discount: { kind: 'PERCENT', value: 15 }, minNights: 2 }] });
    expect(ask('any discount?', f)!.reply).toContain('Monsoon escape: 15% off for stays of 2 nights or more. Weekdays only.');
  });

  it('uses whichever contact details are filled in', () => {
    const c = DEFAULT_SITE_CONTENT.contact;
    const withContact = (over: Partial<typeof c>) => facts({ content: { ...DEFAULT_SITE_CONTENT, contact: { ...c, ...over } } });
    expect(ask('is there parking', withContact({ whatsapp: '' }))!.reply).toContain('Please call +91 93236 26381 and');
    expect(ask('is there parking', withContact({ whatsapp: '+91 90000 00000' }))!.reply).toContain('call +91 93236 26381 or WhatsApp +91 90000 00000');
    expect(ask('is there parking', withContact({ phone: '', whatsapp: '', email: '' }))!.reply).toContain('use the form on our Contact page');
  });

  it('has something sensible to say when almost nothing is filled in', () => {
    const c = DEFAULT_SITE_CONTENT;
    const bare = facts({ rooms: [], content: { ...c, highlights: [], amenities: [], intro: { title: '', body: '' }, footer: { about: '' }, contact: { ...c.contact, phone: '', whatsapp: '', email: '', addressLine: '', city: '', state: '' } } });
    for (const questions of Object.values(GUEST_QUESTIONS)) {
      const reply = ask(questions[0], bare)!.reply;
      expect(reply.length).toBeGreaterThan(20);
      expect(reply).not.toMatch(/undefined|null|NaN|^[\s•]*$|: \.|  /);
    }
  });
});

describe('website answers: suggested questions', () => {
  it('only offers questions it can answer, each leading back to its own topic', () => {
    const offered = siteQuickQuestions(withUpi, 20);
    expect(offered.slice(0, 2)).toEqual(['Where are you located?', 'How much do the rooms cost?']);
    const seen = new Set(offered);
    for (const question of seen) {
      const r = ask(question, withUpi)!;
      expect(r.answered, question).toHaveLength(1);
      expect(r.missing, question).toEqual([]);
      expect(r.suggestions, question).toHaveLength(2);
      expect(r.suggestions).not.toContain(question);
      r.suggestions.forEach((s) => seen.add(s));
    }
    expect(seen.size).toBeGreaterThan(12);
  });

  it('skips topics already covered by the FAQs offered, and rooms that do not exist', () => {
    expect(siteQuickQuestions(facts(), 20, ['Where is the hotel?'])).not.toContain('Where are you located?');
    expect(siteQuickQuestions(facts({ rooms: [] }), 20)).not.toContain('How much do the rooms cost?');
  });
});
