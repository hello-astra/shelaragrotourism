import { beforeAll, describe, expect, it } from 'vitest';
import type { ChatReplyDTO } from '@hms/shared';
import { initBot } from '@/modules/chatbot/bot-engine.service';
import { MissedQuery } from '@/modules/chatbot/missed-query.model';
import { Faq } from '@/modules/content/content.models';
import { FAQS } from './fixtures/demo/data';
import { api, staffToken } from './helpers';

const ask = async (message: string): Promise<ChatReplyDTO> => (await api().post('/api/v1/chat/ask').send({ message }).expect(200)).body;

beforeAll(async () => {
  await Faq.insertMany(FAQS.map((f, i) => ({ ...f, sortOrder: i })));
  await initBot();
});

describe('FAQ assistant: welcome', () => {
  it('greets with the hotel name and the quick-reply questions in display order', async () => {
    const res = await api().get('/api/v1/chat/welcome').expect(200);
    expect(res.body.greeting).toContain('Shelar Agro Tourism');
    expect(res.body.suggestions).toEqual(FAQS.filter((f) => f.isQuickReply).map((f) => f.question).slice(0, 4));
  });
});

describe('FAQ assistant: matching layers', () => {
  it.each([
    ['what time can we check in', 'stay.check-in-out'],
    ['can I bring my dog along', 'stay.pets'],
    ['how far is it from pune', 'getting-here.directions'],
  ])('layer 1 (NLP) understands a rephrased question: %s', async (message, intent) => {
    const reply = await ask(message);
    expect(reply).toMatchObject({ source: 'nlp', intent });
    expect(reply.reply).toBe(FAQS.find((f) => f.intent === intent)!.answer);
    expect(reply.suggestions).toHaveLength(2);
    expect(reply.suggestions).not.toContain(FAQS.find((f) => f.intent === intent)!.question);
  });

  it.each([
    ['Do you take PhonePe?', 'booking.payment'],
    ['valet', 'stay.parking'],
    ['wedding', 'booking.groups'],
  ])('layer 2 (text search) answers on a curated keyword: %s', async (message, intent) => {
    expect(await ask(message)).toMatchObject({ source: 'text', intent });
  });

  it.each([
    ['parkng', 'stay.parking'],
    ['brekfast includd', 'stay.breakfast'],
    ['how do i cancle my bookng', 'booking.cancellation'],
  ])('layer 3 (fuzzy) tolerates typos: %s', async (message, intent) => {
    expect(await ask(message)).toMatchObject({ source: 'fuzzy', intent });
  });

  it.each(['tell me a joke', 'hotel wifi password', 'do you have a gym', 'what time does the gym open', 'room service menu'])(
    'does not answer an unrelated question that shares a few words with an FAQ: %s',
    async (message) => {
      expect((await ask(message)).source).toBe('fallback');
    },
  );
});

describe('FAQ assistant: fallback', () => {
  it('logs a missed question once per normalised wording and offers the quick replies', async () => {
    const first = await ask('Do you have a helicopter pad?');
    expect(first.source).toBe('fallback');
    expect(first.intent).toBeUndefined();
    expect(first.suggestions).toEqual(FAQS.filter((f) => f.isQuickReply).map((f) => f.question).slice(0, 4));
    await ask('  do you have a   HELICOPTER pad  ');

    const rows = await MissedQuery.find({ query: /helicopter/ }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ query: 'do you have a helicopter pad', count: 2 });
  });

  it('does not log messages without a question in them', async () => {
    const before = await MissedQuery.countDocuments();
    for (const message of ['hi', 'ok', 'thanks!']) {
      const reply = await ask(message);
      expect(reply.source).toBe('fallback');
      expect(reply.suggestions.length).toBeGreaterThan(0);
    }
    expect(await MissedQuery.countDocuments()).toBe(before);
  });

  it('validates the message', async () => {
    const empty = await api().post('/api/v1/chat/ask').send({ message: '   ' }).expect(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    await api().post('/api/v1/chat/ask').send({ message: 'x'.repeat(301) }).expect(400);
    await api().post('/api/v1/chat/ask').send({}).expect(400);
  });
});

describe('FAQ assistant: staff endpoints and FAQ management', () => {
  it('lists missed questions and retrains for content managers only', async () => {
    await api().post('/api/v1/chat/retrain').expect(401);
    await api().get('/api/v1/chat/missed-queries').expect(401);
    const { token } = await staffToken();
    const missed = await api().get('/api/v1/chat/missed-queries').set('Authorization', `Bearer ${token}`).expect(200);
    expect(missed.body.items[0]).toMatchObject({ query: 'do you have a helicopter pad', count: 2 });
    const status = await api().post('/api/v1/chat/retrain').set('Authorization', `Bearer ${token}`).expect(200);
    expect(status.body).toMatchObject({ ready: true, faqs: FAQS.length });
  });

  it('learns an FAQ added from the admin, which gets an intent of its own', async () => {
    const { token } = await staffToken();
    const created = await api()
      .post('/api/v1/admin/content/faqs')
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'Is there Wi-Fi in the rooms?', answer: 'Yes, free high-speed Wi-Fi throughout the property.', category: 'Stay' })
      .expect(201);
    expect(created.body).toMatchObject({ intent: `faq.${created.body._id}`, utterances: [], keywords: [], isQuickReply: false });

    await api().post('/api/v1/chat/retrain').set('Authorization', `Bearer ${token}`).expect(200);
    expect(await ask('is there wifi in the rooms')).toMatchObject({ intent: `faq.${created.body._id}`, reply: 'Yes, free high-speed Wi-Fi throughout the property.' });
  });

  it('keeps the training data when an admin edits an FAQ', async () => {
    const { token } = await staffToken();
    const parking = (await Faq.findOne({ intent: 'stay.parking' }).lean())!;
    await api()
      .patch(`/api/v1/admin/content/faqs/${parking._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ answer: 'Yes, free covered parking for one car per room, plus EV charging.' })
      .expect(200);
    const after = (await Faq.findById(parking._id).lean())!;
    expect(after.answer).toContain('EV charging');
    expect(after).toMatchObject({ intent: 'stay.parking', utterances: parking.utterances, keywords: parking.keywords });
  });

  it('answers FAQs stored before the assistant fields existed', async () => {
    // Raw inserts bypass the schema defaults, like documents written by earlier versions.
    await Faq.collection.insertMany([
      { question: 'Do you have a restaurant on site?', answer: 'Yes, our restaurant serves Maharashtrian and continental food.', sortOrder: 50, isPublished: true },
      { question: 'Is smoking allowed in the rooms?', answer: 'All rooms are non-smoking; there is a smoking area in the garden.', sortOrder: 51, isPublished: true },
    ]);
    await initBot();
    expect((await ask('is there a restaurant on site')).reply).toContain('our restaurant serves');
    expect((await ask('Can I smoke in my room?')).reply).toContain('non-smoking');
  });
});
