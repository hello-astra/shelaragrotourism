import type { ChatReplyDTO, ChatReplySource } from '@hms/shared';
import { ChevronDown, MessageCircle, SendHorizontal, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { BrandName } from '@/components/layout/Brand';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/format';
import { useChatWelcome, useSite } from '@/lib/queries';

/** Matches the API's limit for POST /chat/ask. */
const MAX_LENGTH = 300;
/** Space kept above the question when it is moved to the top of the conversation. */
const QUESTION_GAP = 12;
const EASE = [0.22, 1, 0.36, 1] as const;

/** How long the typing dots show before an answer (ms), a little longer for longer answers. Answers often arrive in a few milliseconds, which reads as a jump. */
const typingTime = (answer: string) => Math.min(800 + answer.length * 2, 1300);

interface ChatMessage {
  id: number;
  role: 'user' | 'bot';
  text: string;
  suggestions?: string[];
  source?: ChatReplySource;
  link?: ChatReplyDTO['link'];
  error?: boolean;
}

/**
 * Floating FAQ assistant for the guest website. Answers come from the hotel's FAQs and website
 * data via POST /chat/ask (deterministic matching on the server, no LLM). The greeting and quick
 * replies load the first time the panel opens; the conversation survives page changes
 * because the widget lives in the layout.
 */
export function FaqChatbot() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [moreBelow, setMoreBelow] = useState(false);
  /** Newest message already shown when the panel was last closed; those don't animate again on reopening. */
  const [seenId, setSeenId] = useState(-1);
  const reducedMotion = useReducedMotion();
  const welcome = useChatWelcome(open);
  const { data: site } = useSite();

  const panelId = useId();
  const titleId = useId();
  const inputId = useId();
  const nextId = useRef(1);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLDivElement>(null);

  // The greeting is derived rather than stored, so it appears as soon as it loads and never twice.
  const greeting: ChatMessage | null = welcome.data
    ? { id: 0, role: 'bot', text: welcome.data.greeting, suggestions: welcome.data.suggestions }
    : welcome.isError
      ? { id: 0, role: 'bot', text: 'Hello! Ask me anything about your stay.' }
      : null;
  const thread = greeting ? [greeting, ...messages] : messages;
  const lastBotId = [...thread].reverse().find((m) => m.role === 'bot')?.id;
  const lastQuestionId = messages.filter((m) => m.role === 'user').at(-1)?.id;
  const typing = pending || (open && welcome.isPending);

  const updateMoreBelow = useCallback(() => {
    const log = logRef.current;
    if (log) setMoreBelow(log.scrollHeight - log.scrollTop - log.clientHeight > 24);
  }, []);

  // Bring the latest question to the top so its answer is read from the start. Jumping to the end
  // would hide the beginning of a long answer; a short one still ends up at the bottom, as the
  // browser stops scrolling there. The greeting alone stays where it is.
  useEffect(() => {
    const log = logRef.current;
    const question = questionRef.current;
    if (log && question) log.scrollTo({ top: question.offsetTop - log.offsetTop - QUESTION_GAP, behavior: reducedMotion ? 'auto' : 'smooth' });
    updateMoreBelow();
  }, [thread.length, typing, open, reducedMotion, updateMoreBelow]);

  // On open, focus the input on larger screens; on phones focus the panel so the keyboard doesn't cover the quick replies.
  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia('(min-width: 640px)').matches;
    (wide ? inputRef.current : panelRef.current)?.focus({ preventScroll: true });
    return () => setSeenId(nextId.current - 1);
  }, [open]);

  const close = () => {
    setOpen(false);
    launcherRef.current?.focus();
  };

  const append = (message: Omit<ChatMessage, 'id'>) => setMessages((list) => [...list, { ...message, id: nextId.current++ }]);

  async function send(raw: string) {
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
    if (!text || pending) return;
    setInput('');
    append({ role: 'user', text });
    setPending(true);
    const askedAt = Date.now();
    let answer: Omit<ChatMessage, 'id'>;
    try {
      const res = await api<ChatReplyDTO>('/chat/ask', { method: 'POST', body: { message: text }, auth: false });
      answer = { role: 'bot', text: res.reply, suggestions: res.suggestions, source: res.source, link: res.link };
    } catch (err) {
      // Offer the same question back as a one-tap retry.
      answer = { role: 'bot', text: errorMessage(err), suggestions: [text], error: true };
    }
    // Time spent waiting for the server counts, so a slow answer is never held back further.
    const remaining = reducedMotion ? 0 : typingTime(answer.text) - (Date.now() - askedAt);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    append(answer);
    setPending(false);
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };

  return (
    <div className="no-print">
      <AnimatePresence>
        {open && (
          <motion.div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-modal="false"
            aria-labelledby={titleId}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            className="fixed inset-x-0 bottom-0 top-[calc(5rem+var(--preview-offset,0px))] z-[45] flex flex-col border-t border-sand bg-ivory shadow-[var(--shadow-lift)] outline-none sm:inset-x-auto sm:top-auto sm:bottom-24 sm:right-6 sm:h-[min(36rem,calc(100dvh-12rem))] sm:w-[23.5rem] sm:border"
            style={{ transformOrigin: 'bottom right' }}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className="flex items-start justify-between gap-4 bg-forest px-5 py-4 text-ivory">
              <div>
                <p className="eyebrow text-brass-light">Guest help</p>
                <h2 id={titleId} className="mt-1 text-2xl text-ivory">
                  {site ? <BrandName name={site.content.brand.hotelName} className="text-[2.25rem] leading-none tracking-normal" /> : 'Ask us'}
                </h2>
                <p className="mt-0.5 text-xs text-ivory/70">Instant answers to common questions</p>
              </div>
              <button type="button" onClick={close} className="-mr-2 p-2 text-ivory/80 transition-colors hover:text-ivory" aria-label="Close chat">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </header>

            <div ref={logRef} role="log" aria-live="polite" aria-relevant="additions" onScroll={updateMoreBelow} className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5">
              {thread.map((m) => (
                <motion.div
                  key={m.id}
                  ref={m.id === lastQuestionId ? questionRef : undefined}
                  className={cn('flex flex-col gap-2', m.role === 'user' ? 'origin-bottom-right items-end' : 'origin-top-left items-start')}
                  initial={!reducedMotion && m.id > seenId ? { opacity: 0, y: 10, scale: 0.96 } : false}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: m.role === 'user' ? 0.3 : 0.45, ease: EASE }}
                >
                  <p className="sr-only">{m.role === 'user' ? 'You said:' : 'Assistant:'}</p>
                  <div
                    className={cn(
                      'max-w-[85%] whitespace-pre-line px-4 py-3 text-[0.92rem] leading-relaxed',
                      m.role === 'user' ? 'bg-forest text-ivory' : 'border border-sand bg-white text-ink',
                      m.error && 'border-danger/40 text-danger',
                    )}
                  >
                    {m.text}
                    {(m.link || m.source === 'fallback') && (
                      <Link to={m.link?.to ?? '/contact'} onClick={() => setOpen(false)} className="mt-2 block text-[0.8rem] font-semibold text-brass-dark underline underline-offset-4">
                        {m.link?.label ?? 'Contact the hotel'}
                      </Link>
                    )}
                  </div>
                  {m.id === lastBotId && !typing && !!m.suggestions?.length && (
                    <ul className="flex max-w-[92%] flex-wrap gap-2" aria-label={m.error ? 'Retry' : 'Suggested questions'}>
                      {m.suggestions.map((s, i) => (
                        <motion.li
                          key={s}
                          initial={!reducedMotion && m.id > seenId ? { opacity: 0, y: 8 } : false}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.3, delay: 0.3 + i * 0.07, ease: EASE }}
                        >
                          <button
                            type="button"
                            onClick={() => void send(s)}
                            className="border border-brass/50 bg-ivory px-3 py-2 text-left text-[0.82rem] leading-snug text-ink transition-colors duration-200 hover:border-brass hover:bg-brass hover:text-white"
                          >
                            {m.error ? 'Try again' : s}
                          </button>
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </motion.div>
              ))}
              {typing && (
                <motion.div
                  className="flex items-start"
                  role="status"
                  initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: 0.15, ease: EASE }}
                >
                  <span className="sr-only">The assistant is typing</span>
                  <span className="flex items-center gap-1.5 border border-sand bg-white px-4 py-3.5" aria-hidden="true">
                    {[0, 150, 300].map((delay) => (
                      <span key={delay} className="h-1.5 w-1.5 animate-bounce rounded-full bg-ink-muted" style={{ animationDelay: `${delay}ms` }} />
                    ))}
                  </span>
                </motion.div>
              )}
            </div>

            <form onSubmit={onSubmit} className="relative border-t border-sand bg-ivory p-3">
              {moreBelow && (
                <button
                  type="button"
                  onClick={() => logRef.current?.scrollBy({ top: logRef.current.clientHeight * 0.8, behavior: reducedMotion ? 'auto' : 'smooth' })}
                  className="absolute bottom-full left-1/2 mb-3 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-sand bg-white px-3 py-1.5 text-[0.75rem] font-semibold text-ink shadow-[var(--shadow-soft)] transition-colors hover:border-brass"
                >
                  More below <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <div className="flex gap-2">
                <label htmlFor={inputId} className="sr-only">
                  Your question
                </label>
                <input
                  ref={inputRef}
                  id={inputId}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={MAX_LENGTH}
                  placeholder="Type your question…"
                  autoComplete="off"
                  enterKeyHint="send"
                  className="min-w-0 flex-1 border border-sand bg-white/70 px-3 py-2.5 text-[0.92rem] text-ink placeholder:text-ink-muted/70 transition-colors focus:border-brass focus:bg-white focus:outline-none focus-visible:outline-none"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || pending}
                  className="grid h-11 w-11 shrink-0 place-items-center bg-forest text-ivory transition-colors hover:bg-forest-light disabled:opacity-40"
                  aria-label="Send"
                >
                  <SendHorizontal className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <p className="mt-2 text-[0.7rem] text-ink-muted">
                Automated answers. For anything else,{' '}
                <Link to="/contact" onClick={() => setOpen(false)} className="underline underline-offset-2 hover:text-ink">
                  contact us
                </Link>
                .
              </p>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sits above the mobile "Check availability" bar. On phones the open panel is a full-width sheet with its own close button, so the launcher steps aside. */}
      <button
        ref={launcherRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={open ? 'Close chat' : 'Questions? Chat with us'}
        className={cn(
          'fixed bottom-[5.25rem] right-4 z-[45] grid h-14 w-14 place-items-center rounded-full bg-forest text-ivory shadow-[var(--shadow-lift)] transition-[background-color,transform] duration-300 ease-[var(--ease-luxe)] hover:-translate-y-0.5 hover:bg-forest-light sm:bottom-6 sm:right-6',
          open && 'max-sm:hidden',
        )}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={open ? 'close' : 'open'} initial={{ opacity: 0, rotate: -45 }} animate={{ opacity: 1, rotate: 0 }} exit={{ opacity: 0, rotate: 45 }} transition={{ duration: 0.2 }}>
            {open ? <X className="h-6 w-6" aria-hidden="true" /> : <MessageCircle className="h-6 w-6" strokeWidth={1.6} aria-hidden="true" />}
          </motion.span>
        </AnimatePresence>
      </button>
    </div>
  );
}

export default FaqChatbot;
