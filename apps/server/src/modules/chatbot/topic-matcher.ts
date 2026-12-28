/*
 * Matches a guest's question to a topic by the words that give the topic away ("parking",
 * "how far", "kitna"). Plain and deterministic: no model to train, so it works on a cold start
 * and with no FAQs at all. Used by site-answers.ts for the questions the FAQs don't cover.
 */

export interface TopicWords {
  intent: string;
  /** Words or phrases that identify the topic on their own. */
  keywords: string[];
  /** Words that only count together with others ("hotel" in "where is the hotel"). */
  hints?: string[];
  /** Added once the topic matches: narrow topics outrank broad ones ("breakfast price" is about breakfast). */
  boost?: number;
}

const KEYWORD_SCORE = 2;
const HINT_SCORE = 1;
/** Each extra word in a matched phrase makes it more telling. */
const PHRASE_BONUS = 0.5;
const MIN_SCORE = 2;

/** Everyday words that are one typo away from a keyword but mean something else. */
const NOT_TYPOS = new Set('about after again their there these those which while would could should other thing think still great right night light price prize prime never river water later table under where shell small quite quiet launch chill horse match stone'.split(' '));

/** Lower-cased words without accents or apostrophes; hyphens and slashes separate words; plurals are folded. */
function tokenize(text: string): string[] {
  const words =
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f'’]/g, '')
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.map(singular);
}

function singular(word: string): string {
  if (word.length <= 3 || /(ss|us|is)$/.test(word)) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(ch|sh|x)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

const hasPhrase = (words: string[], phrase: string[]) => words.some((_, i) => phrase.every((w, j) => words[i + j] === w));

/** Edit distance where swapping two neighbouring letters counts as one edit; stops caring above `max`. */
function typoDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
    }
    beforeLast = last;
    last = row;
  }
  return last[b.length];
}

interface IndexedTopic {
  topic: TopicWords;
  phrases: { words: string[]; score: number }[];
}

export class TopicMatcher {
  private readonly topics: IndexedTopic[];
  private readonly vocabulary = new Set<string>();

  /** Earlier topics win ties. */
  constructor(topics: TopicWords[]) {
    this.topics = topics.map((topic) => ({
      topic,
      phrases: [
        ...topic.keywords.map((k) => this.phrase(k, KEYWORD_SCORE)),
        ...(topic.hints ?? []).map((k) => this.phrase(k, HINT_SCORE)),
      ],
    }));
  }

  private phrase(text: string, base: number) {
    const words = tokenize(text);
    words.forEach((w) => this.vocabulary.add(w));
    return { words, score: base + (words.length - 1) * PHRASE_BONUS };
  }

  /** Corrects a misspelt word to the closest topic word ("loction" → "location"). Short words are left alone. */
  private correct(word: string): string {
    if (word.length < 5 || this.vocabulary.has(word) || NOT_TYPOS.has(word) || /\d/.test(word)) return word;
    const max = word.length >= 8 ? 2 : 1;
    let best = word;
    let bestDistance = max + 1;
    for (const known of this.vocabulary) {
      if (known.length < 4 || known[0] !== word[0]) continue;
      const distance = typoDistance(word, known, max);
      if (distance < bestDistance) [best, bestDistance] = [known, distance];
    }
    return best;
  }

  /** The best topic for the text, or null when nothing in it points to one. */
  match(text: string): string | null {
    const words = tokenize(text).map((w) => this.correct(w));
    let best: { intent: string; score: number } | null = null;
    for (const { topic, phrases } of this.topics) {
      let score = 0;
      for (const p of phrases) if (hasPhrase(words, p.words)) score += p.score;
      if (score < MIN_SCORE) continue;
      score += topic.boost ?? 0;
      if (!best || score > best.score) best = { intent: topic.intent, score };
    }
    return best?.intent ?? null;
  }

  /**
   * Every topic asked about, in order, at most `limit`. "Address and phone number?" is two questions,
   * so the parts are matched one by one; if they don't name different topics, the text is matched whole.
   */
  matchAll(text: string, limit: number): string[] {
    const parts = text.split(/[?!.;,\n&+]+|\b(?:and|also|plus|with|aur)\b/i).filter((p) => p.trim());
    const found = [...new Set(parts.map((p) => this.match(p)).filter((i): i is string => i !== null))];
    if (found.length > 1) return found.slice(0, limit);
    const whole = this.match(text);
    return whole ? [whole] : found;
  }
}
