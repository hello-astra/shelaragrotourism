import Fuse from 'fuse.js';
import type { NlpManager as NlpManagerInstance } from 'node-nlp';
import type { ChatReplyDTO, ChatReplySource, ChatWelcomeDTO } from '@hms/shared';
import { isDuplicateKeyError } from '@/core/errors';
import { logger } from '@/core/logger';
import { Faq, type FaqDoc } from '@/modules/content/content.models';
import { MissedQuery } from './missed-query.model';
import { answerFromSite, howToReachStaff, loadSiteFacts, siteQuickQuestions } from './site-answers';

/*
 * FAQ assistant for the guest website: deterministic, no LLM. A question falls through
 * five layers and the first confident one answers:
 *
 *   1. Local NLP     node-nlp intent classifier trained on each FAQ's question + utterances
 *   2. Text search   MongoDB $text over question / utterances / keywords (weighted index)
 *   3. Fuzzy search  Fuse.js over the same phrases, for typos
 *   4. Website data  the address, prices, rooms, policies… the site already shows (site-answers.ts),
 *                    so common questions are answered before anyone has written an FAQ
 *   5. Fallback      the question is logged in MissedQuery, with the hotel's number and quick replies
 *
 * Layers 1 and 2 must also pass a coverage check: the FAQ's own wording has to account for
 * at least half of the meaningful words in the question. Trained on a few phrases per FAQ,
 * the classifier is otherwise confidently wrong on unrelated questions ("tell me a joke" →
 * group bookings, 0.85), and text search answers on one generic shared word ("hotel wifi
 * password" → directions, because of "hotel").
 *
 * The model is trained in memory at startup (initBot) and retrained when FAQs change:
 * immediately for writes made by this process (faq.changed event → scheduleRetrain), and
 * within FRESHNESS_CHECK_MS for writes made elsewhere (another API instance).
 */

/*
 * node-nlp costs ~1 s and ~100 MB to load, so it is imported on first training only: the worker
 * process and test files that never ask a question don't pay for it.
 */
let nlpModule: Promise<typeof import('node-nlp')> | null = null;
const loadNlp = () =>
  (nlpModule ??= import('node-nlp').catch((err: unknown) => {
    nlpModule = null;
    throw err;
  }));

/** Confidence a layer needs before its answer is used. Text scores grow with matches; fuzzy scores are typo distances (0 = exact). */
export const BOT_THRESHOLDS = { nlp: 0.75, text: 1.5, fuzzy: 0.35 } as const;
/** Share of the question's meaningful words the matched FAQ must account for (layers 1 and 2). */
export const MIN_COVERAGE = 0.5;
/** Layer 3: the question must be at least this long relative to the phrase it matched, so "ok" doesn't match "booking". */
const FUZZY_MIN_LENGTH_RATIO = 0.5;

const LOCALE = 'en';
const RELATED_LIMIT = 2;
const QUICK_REPLY_LIMIT = 4;
/** The greeting has room for a few more, to show what can be asked. */
const WELCOME_LIMIT = 6;
/** NLP runner-up intents below this score are noise, not "related". */
const RELATED_NLP_MIN_SCORE = 0.1;
const FRESHNESS_CHECK_MS = 60_000;
const RETRAIN_DEBOUNCE_MS = 500;

const fallbackReply = (reachStaff: string) => `Sorry, I don't have an answer to that yet. Please ${reachStaff} and our team will help you. You can also try one of these questions.`;
/** For messages with no meaningful words ("hi", "ok", "thanks"): nothing to log or answer. */
const NO_QUESTION_REPLY = 'I can answer questions about your stay. Pick one below, or type your own question.';
/** Words that go with a thank-you or a greeting without asking anything ("thanks so much for the help"). */
const CHATTER = new Set('much lot help nice great cool fine perfect super team everyone day friend'.split(' '));
const SMALL_TALK: [RegExp, string][] = [
  [/\b(thanks?|thank you|thx|dhanyavaa?d|shukriya)\b/i, "You're welcome! Is there anything else you'd like to know about your stay?"],
  [/\b(bye|goodbye|good night|see you)\b/i, 'Goodbye! We hope to welcome you soon.'],
  [/\b(hi+|hello+|hey+|namaste|namaskar|good (?:morning|afternoon|evening))\b/i, 'Hello! I can answer questions about your stay. Pick one below, or type your own.'],
];

/** Function words and chat filler: they don't tell one FAQ from another. Matched before stemming. */
const STOPWORDS = new Set(
  (
    'a about above after again all am an and any anything are as at be been before being below between both but by can could ' +
    'd did do does doing don doesn didn down during each few for from further get got had has have having he her here hers him ' +
    'his how i if in into is isn it its itself just ll m me might more most must my myself no nor not now of off on once only or ' +
    'other our ours out over own please pls re s same shall she should so some something such t than that the their theirs them ' +
    'then there these they this those through to too under until up us ve very was we were what when where which while who whom ' +
    'why will with won would you your yours yourself hi hii hello hey thanks thank thx ok okay yes yeah tell know want need like ' +
    'please sir madam bye goodbye namaste namaskar dhanyavad dhanyawad shukriya good morning afternoon evening'
  ).split(' '),
);

interface BotFaq {
  id: string;
  intent: string;
  question: string;
  answer: string;
  utterances: string[];
  keywords: string[];
  category?: string;
  isQuickReply: boolean;
}

/** One searchable phrase (a question, utterance or keyword) of an FAQ, reduced to its meaningful words. */
interface Phrase {
  faq: BotFaq;
  text: string;
}

type Stem = (word: string) => string;
const noStem: Stem = (word) => word;

interface BotState {
  /** Null when there are no published FAQs to train on. */
  manager: NlpManagerInstance | null;
  fuse: Fuse<Phrase>;
  faqs: BotFaq[];
  byIntent: Map<string, BotFaq>;
  /** Stemmed meaningful words of each FAQ's question, utterances and keywords, by FAQ id. */
  lexicons: Map<string, Set<string>>;
  stem: Stem;
  /** Snapshot of the faqs collection the model was trained from (see fingerprint()). */
  fingerprint: string;
  trainedAt: Date;
}

export interface BotStatus {
  ready: boolean;
  faqs: number;
  trainedAt: string | null;
}

let state: BotState | null = null;
let training: Promise<BotStatus> | null = null;
let trainAgain = false;
let lastFreshnessCheck = 0;
let retrainTimer: NodeJS.Timeout | null = null;

/* ───────── Text helpers ───────── */

/** Lower-cased words (hyphenated ones kept whole, accents removed), without stop words. */
function contentWords(text: string): string[] {
  const words =
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];
  return words.filter((w) => !STOPWORDS.has(w));
}

function lexiconOf(faq: BotFaq, stem: Stem): Set<string> {
  return new Set([faq.question, ...faq.utterances, ...faq.keywords].flatMap(contentWords).map(stem));
}

/** Share of the question's meaningful words that the FAQ's own wording accounts for (0 when it has none). */
function coverage(s: BotState | null, faq: BotFaq, text: string): number {
  const words = contentWords(text);
  if (!words.length) return 0;
  const stem = s?.stem ?? noStem;
  const lexicon = s?.lexicons.get(faq.id) ?? lexiconOf(faq, stem);
  return words.filter((w) => lexicon.has(stem(w))).length / words.length;
}

/** Lower-cased, single-spaced, without surrounding punctuation: how missed questions are grouped. */
export function normalizeQuery(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[\s?!.,;:'"]+|[\s?!.,;:'"]+$/g, '')
    .slice(0, 300);
}

/* ───────── Training ───────── */

function toBotFaq(doc: Pick<FaqDoc, '_id' | 'question' | 'answer' | 'category'> & Partial<FaqDoc>): BotFaq {
  return {
    id: String(doc._id),
    // FAQs stored before the assistant existed have no intent; the schema default derives the same label.
    intent: doc.intent || `faq.${String(doc._id)}`,
    question: doc.question,
    answer: doc.answer,
    utterances: doc.utterances ?? [],
    keywords: doc.keywords ?? [],
    category: doc.category,
    isQuickReply: doc.isQuickReply ?? false,
  };
}

/** Changes whenever an FAQ is added, edited (timestamps bump updatedAt) or deleted. */
async function fingerprint(): Promise<string> {
  const [count, latest] = await Promise.all([Faq.countDocuments(), Faq.findOne({}, { updatedAt: 1 }).sort({ updatedAt: -1 }).lean()]);
  return `${count}:${latest?.updatedAt?.getTime() ?? 0}`;
}

async function build(): Promise<BotState> {
  // Taken before reading, so a write that lands mid-training is picked up by the next freshness check.
  const snapshot = await fingerprint();
  const docs = await Faq.find({ isPublished: true }).sort({ sortOrder: 1, _id: 1 }).lean();
  const faqs = docs.map(toBotFaq);

  let manager: NlpManagerInstance | null = null;
  let stem = noStem;
  if (faqs.length) {
    const { NlpManager, NlpUtil } = (await loadNlp()).default;
    const stemmer = NlpUtil.getStemmer(LOCALE);
    stem = (word) => stemmer.stemWord(word);
    // autoLoad/autoSave would read and write model.nlp in the working directory; the model lives in memory only.
    manager = new NlpManager({ languages: [LOCALE], autoLoad: false, autoSave: false, nlu: { log: false } });
    for (const faq of faqs) {
      for (const phrase of new Set([faq.question, ...faq.utterances])) manager.addDocument(LOCALE, phrase, faq.intent);
    }
    await manager.train();
  }

  // One entry per phrase, so a score is the typo distance to that phrase. (With the three fields as
  // separate Fuse keys, Fuse normalises their weights to 1/3 and raises each score to that power:
  // a two-letter typo in "Is breakfast included?" scores 0.67 instead of 0.13.) Phrases are reduced
  // to their meaningful words, so "do you have a gym" can't match "Do you have parking?" on the
  // shared "do you have".
  const phrases: Phrase[] = faqs.flatMap((faq) => {
    const reduced = new Set([faq.question, ...faq.utterances, ...faq.keywords].map((p) => contentWords(p).join(' ')).filter(Boolean));
    return [...reduced].map((text) => ({ faq, text }));
  });
  const fuse = new Fuse(phrases, {
    keys: ['text'],
    threshold: BOT_THRESHOLDS.fuzzy,
    includeScore: true,
    // Match anywhere in a phrase, and score by typos alone rather than also by phrase length.
    ignoreLocation: true,
    ignoreFieldNorm: true,
  });

  return {
    manager,
    fuse,
    faqs,
    byIntent: new Map(faqs.map((f) => [f.intent, f])),
    lexicons: new Map(faqs.map((f) => [f.id, lexiconOf(f, stem)])),
    stem,
    fingerprint: snapshot,
    trainedAt: new Date(),
  };
}

export function getBotStatus(): BotStatus {
  return { ready: state !== null, faqs: state?.faqs.length ?? 0, trainedAt: state?.trainedAt.toISOString() ?? null };
}

/**
 * Loads the published FAQs and (re)trains the NLP model and the fuzzy index. The new model
 * replaces the old one only once it is ready, so questions keep being answered meanwhile.
 * Concurrent calls share one run; a call made during training triggers one more run.
 */
export function initBot(): Promise<BotStatus> {
  if (training) {
    trainAgain = true;
    return training;
  }
  training = (async () => {
    do {
      trainAgain = false;
      const started = Date.now();
      state = await build();
      logger.info({ faqs: state.faqs.length, ms: Date.now() - started }, 'faq assistant trained');
    } while (trainAgain);
    lastFreshnessCheck = Date.now();
    return getBotStatus();
  })().finally(() => {
    training = null;
  });
  return training;
}

/** Debounced retrain, so a burst of FAQ writes (e.g. a reorder) trains once. */
export function scheduleRetrain(): void {
  if (retrainTimer) clearTimeout(retrainTimer);
  retrainTimer = setTimeout(() => {
    retrainTimer = null;
    initBot().catch((err) => logger.error({ err }, 'faq assistant retrain failed'));
  }, RETRAIN_DEBOUNCE_MS);
  retrainTimer.unref();
}

/** Trains on first use if startup training failed, and notices FAQ changes made by other processes. */
async function ensureFresh(): Promise<void> {
  if (training) {
    // Only the very first training is worth waiting for; retrains keep serving the current model.
    if (!state) await training.catch(() => undefined);
    return;
  }
  if (Date.now() - lastFreshnessCheck < FRESHNESS_CHECK_MS) return;
  lastFreshnessCheck = Date.now();
  try {
    if (!state) await initBot();
    else if ((await fingerprint()) !== state.fingerprint) void initBot().catch((err) => logger.error({ err }, 'faq assistant retrain failed'));
  } catch (err) {
    logger.error({ err }, 'faq assistant is unavailable');
  }
}

/* ───────── Matching layers ───────── */

function relatedQuestions(matched: BotFaq, runnerUps: (BotFaq | undefined)[]): string[] {
  const related: string[] = [];
  const seen = new Set([matched.id]);
  const add = (faq: BotFaq | undefined) => {
    if (!faq || related.length >= RELATED_LIMIT || seen.has(faq.id)) return;
    seen.add(faq.id);
    related.push(faq.question);
  };
  // The layer's own next-best matches first, then the same category, then quick replies, then anything.
  runnerUps.forEach(add);
  const pool = state?.faqs ?? [];
  if (matched.category) pool.filter((f) => f.category === matched.category).forEach(add);
  pool.filter((f) => f.isQuickReply).forEach(add);
  pool.forEach(add);
  return related;
}

function answer(faq: BotFaq, source: ChatReplySource, runnerUps: (BotFaq | undefined)[]): ChatReplyDTO {
  return { reply: faq.answer, source, suggestions: relatedQuestions(faq, runnerUps), intent: faq.intent };
}

/** Layer 1: intent classification. */
async function matchNlp(s: BotState | null, text: string): Promise<ChatReplyDTO | null> {
  if (!s?.manager) return null;
  const result = await s.manager.process(LOCALE, text);
  if (!result.intent || result.intent === 'None' || result.score < BOT_THRESHOLDS.nlp) return null;
  const faq = s.byIntent.get(result.intent);
  if (!faq || coverage(s, faq, text) < MIN_COVERAGE) return null;
  const runnerUps = (result.classifications ?? []).filter((c) => c.intent !== result.intent && c.score >= RELATED_NLP_MIN_SCORE).map((c) => s.byIntent.get(c.intent));
  return answer(faq, 'nlp', runnerUps);
}

/** Layer 2: MongoDB full-text search (stemmed, weighted by field). */
async function matchText(s: BotState | null, text: string): Promise<ChatReplyDTO | null> {
  // Plain words only: quotes and leading hyphens would be phrase / negation operators in $search.
  const words = contentWords(text);
  if (!words.length) return null;
  try {
    const hits = await Faq.find({ isPublished: true, $text: { $search: words.join(' ') } }, { score: { $meta: 'textScore' } })
      .sort({ score: { $meta: 'textScore' } })
      .limit(RELATED_LIMIT + 1)
      .lean<(FaqDoc & { score: number })[]>();
    const top = hits[0];
    if (!top || top.score < BOT_THRESHOLDS.text) return null;
    const faq = toBotFaq(top);
    if (coverage(s, faq, text) < MIN_COVERAGE) return null;
    return answer(faq, 'text', hits.slice(1).map(toBotFaq));
  } catch (err) {
    // e.g. the text index is missing: skip to the next layer rather than failing the question.
    logger.warn({ err }, 'faq assistant text search failed');
    return null;
  }
}

/** Layer 3: approximate matching of the question's meaningful words against each phrase's, for typos. */
function matchFuzzy(s: BotState | null, text: string): ChatReplyDTO | null {
  const query = contentWords(text).join(' ');
  if (!s?.faqs.length || !query) return null;
  const matches: BotFaq[] = [];
  // Results come best first; keep the best phrase per FAQ.
  for (const hit of s.fuse.search(query, { limit: 20 })) {
    if ((hit.score ?? 1) > BOT_THRESHOLDS.fuzzy) break;
    // A short question found inside a much longer phrase is a substring hit, not a typo match.
    if (query.length < hit.item.text.length * FUZZY_MIN_LENGTH_RATIO) continue;
    if (!matches.some((m) => m.id === hit.item.faq.id)) matches.push(hit.item.faq);
    if (matches.length > RELATED_LIMIT) break;
  }
  if (!matches.length) return null;
  return answer(matches[0], 'fuzzy', matches.slice(1));
}

async function logMissedQuery(text: string): Promise<void> {
  const query = normalizeQuery(text);
  if (!query) return;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await MissedQuery.updateOne({ query }, { $inc: { count: 1 }, $set: { lastAsked: new Date() } }, { upsert: true, setDefaultsOnInsert: false });
      return;
    } catch (err) {
      // Two guests sending the same new question at once race on the unique index; the retry updates the winner's row.
      if (attempt === 1 && isDuplicateKeyError(err)) continue;
      logger.warn({ err }, 'could not log a missed faq assistant question');
      return;
    }
  }
}

/**
 * Layers 4 and 5: the website's own data, else the fallback. A question about something the website
 * says nothing on is logged too, even when another part of it was answered, so staff can add an FAQ.
 */
async function matchSiteOrFallback(text: string): Promise<ChatReplyDTO> {
  const words = contentWords(text);
  const smallTalk = words.every((w) => CHATTER.has(w)) && SMALL_TALK.find(([pattern]) => pattern.test(text))?.[1];
  if (smallTalk || !words.length) return { reply: smallTalk || NO_QUESTION_REPLY, source: 'fallback', suggestions: await getQuickReplies() };
  const facts = await loadSiteFacts();
  const site = answerFromSite(text, facts);
  if (!site || site.missing.length) await logMissedQuery(text);
  if (!site) return { reply: fallbackReply(howToReachStaff(facts)), source: 'fallback', suggestions: await getQuickReplies() };
  if (!site.answered.length) return { reply: site.reply, source: 'fallback', suggestions: site.suggestions };
  return { reply: site.reply, source: 'site', suggestions: site.suggestions, intent: site.answered[0], ...(site.link ? { link: site.link } : {}) };
}

export async function getBotResponse(message: string): Promise<ChatReplyDTO> {
  const text = message.replace(/\s+/g, ' ').trim();
  await ensureFresh();
  const s = state;
  return (await matchNlp(s, text)) ?? (await matchText(s, text)) ?? matchFuzzy(s, text) ?? (await matchSiteOrFallback(text));
}

/* ───────── Quick replies & greeting ───────── */

/** Published FAQs flagged as quick replies, in display order, topped up with questions the website's own data answers. */
export async function getQuickReplies(limit = QUICK_REPLY_LIMIT): Promise<string[]> {
  const sort = { sortOrder: 1, _id: 1 } as const;
  let rows = await Faq.find({ isPublished: true, isQuickReply: true }, { question: 1 }).sort(sort).limit(limit).lean();
  // Until an editor flags some, offer the first published FAQs so the widget always has something to tap.
  if (!rows.length) rows = await Faq.find({ isPublished: true }, { question: 1 }).sort(sort).limit(limit).lean();
  const questions = rows.map((r) => r.question);
  if (questions.length >= limit) return questions;
  return [...questions, ...siteQuickQuestions(await loadSiteFacts(), limit - questions.length, questions)];
}

export async function getWelcome(): Promise<ChatWelcomeDTO> {
  const [{ content }, suggestions] = await Promise.all([loadSiteFacts(), getQuickReplies(WELCOME_LIMIT)]);
  const hotel = content.brand.hotelName.trim();
  return {
    greeting: `Hello! I can answer common questions about staying${hotel ? ` at ${hotel}` : ' with us'}. Type a question, or pick one below.`,
    suggestions,
  };
}
