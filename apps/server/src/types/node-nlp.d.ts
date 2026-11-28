/** Minimal typings for the parts of node-nlp (v4) the FAQ assistant uses; the package ships none. */
declare module 'node-nlp' {
  export interface NlpClassification {
    intent: string;
    score: number;
  }

  export interface NlpProcessResult {
    locale: string;
    utterance: string;
    intent: string;
    score: number;
    classifications: NlpClassification[];
    answer?: string;
  }

  export interface NlpManagerSettings {
    languages?: string[];
    /** Load `model.nlp` from the working directory before training (default true). */
    autoLoad?: boolean;
    /** Write `model.nlp` to the working directory after training (default true). */
    autoSave?: boolean;
    forceNER?: boolean;
    nlu?: { log?: boolean | ((status: unknown, time: number) => void); [key: string]: unknown };
    [key: string]: unknown;
  }

  export class NlpManager {
    constructor(settings?: NlpManagerSettings);
    addDocument(locale: string, utterance: string, intent: string): void;
    train(): Promise<unknown>;
    process(locale: string, utterance: string): Promise<NlpProcessResult>;
  }

  export interface NlpStemmer {
    stemWord(word: string): string;
  }

  export const NlpUtil: {
    getStemmer(locale: string): NlpStemmer;
  };

  const nlp: { NlpManager: typeof NlpManager; NlpUtil: typeof NlpUtil };
  export default nlp;
}
