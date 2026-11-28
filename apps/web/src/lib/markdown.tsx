import { Fragment, type ReactNode } from 'react';

/*
 * A deliberately small Markdown renderer for blog posts. It produces React elements
 * (so text is always escaped) and supports: #/##/### headings, paragraphs,
 * - / * / 1. lists, > blockquotes, --- rules, **bold**, *italic* / _italic_,
 * `code`, [links](https://…) (http, https, mailto and site-relative only) and
 * images on their own line: ![alt text](https://… "optional caption") (https or /uploads/ only).
 */

function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^(https?:|mailto:)/i.test(h) || h.startsWith('/') || h.startsWith('#')) return h;
  return null;
}

function safeImageSrc(src: string): string | null {
  const s = src.trim();
  return /^https:\/\//i.test(s) || s.startsWith('/uploads/') ? s : null;
}

/** A line that is only an image: ![alt](src "caption"). */
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/;

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const match of text.matchAll(INLINE)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const key = `${keyBase}-${i++}`;
    if (token.startsWith('**')) out.push(<strong key={key}>{inline(token.slice(2, -2), key)}</strong>);
    else if (token.startsWith('`')) out.push(<code key={key} className="rounded bg-ivory-deep px-1 py-0.5 text-[0.9em]">{token.slice(1, -1)}</code>);
    else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      const href = m ? safeHref(m[2]) : null;
      if (m && href) {
        const external = /^https?:/i.test(href);
        out.push(
          <a key={key} href={href} className="text-brass-dark underline decoration-brass/40 underline-offset-4 hover:decoration-brass" {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
            {m[1]}
          </a>,
        );
      } else out.push(token);
    } else out.push(<em key={key}>{inline(token.slice(1, -1), key)}</em>);
    last = start + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block =
  | { type: 'h'; level: 1 | 2 | 3; text: string }
  | { type: 'p'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'ul' | 'ol'; items: string[] }
  | { type: 'hr' }
  | { type: 'img'; src: string; alt: string; caption?: string };

function parse(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: 'h', level: heading[1].length as 1 | 2 | 3, text: heading[2] });
      continue;
    }
    const image = IMAGE_LINE.exec(line);
    if (image) {
      flush();
      const src = safeImageSrc(image[2]);
      if (src) blocks.push({ type: 'img', src, alt: image[1], caption: image[3] });
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line)) {
      flush();
      blocks.push({ type: 'hr' });
      continue;
    }
    if (line.startsWith('>')) {
      flush();
      const quote: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) quote.push(lines[i++].trim().replace(/^>\s?/, ''));
      i--;
      blocks.push({ type: 'quote', text: quote.join(' ') });
      continue;
    }
    const ul = /^[-*]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flush();
      const type = ul ? 'ul' : 'ol';
      const re = ul ? /^[-*]\s+(.*)$/ : /^\d+[.)]\s+(.*)$/;
      const items: string[] = [];
      while (i < lines.length) {
        const m = re.exec(lines[i].trim());
        if (!m) break;
        items.push(m[1]);
        i++;
      }
      i--;
      blocks.push({ type, items });
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  return (
    <div className={className}>
      {parse(source).map((block, i) => {
        const key = `b${i}`;
        switch (block.type) {
          case 'h':
            if (block.level === 1) return <h2 key={key} className="mt-12 mb-4 text-4xl">{inline(block.text, key)}</h2>;
            if (block.level === 2) return <h2 key={key} className="mt-12 mb-4 text-3xl">{inline(block.text, key)}</h2>;
            return <h3 key={key} className="mt-8 mb-3 text-2xl">{inline(block.text, key)}</h3>;
          case 'quote':
            return (
              <blockquote key={key} className="my-8 border-l-2 border-brass pl-6 font-display text-2xl italic leading-snug text-ink-soft">
                {inline(block.text, key)}
              </blockquote>
            );
          case 'ul':
          case 'ol': {
            const List = block.type;
            return (
              <List key={key} className={`my-5 space-y-2 pl-6 ${block.type === 'ul' ? 'list-disc' : 'list-decimal'} marker:text-brass`}>
                {block.items.map((item, j) => (
                  <li key={`${key}-${j}`} className="pl-1">
                    {inline(item, `${key}-${j}`)}
                  </li>
                ))}
              </List>
            );
          }
          case 'hr':
            return <hr key={key} className="my-10 border-sand" />;
          case 'img':
            return (
              <figure key={key} className="my-10">
                <img src={block.src} alt={block.alt} loading="lazy" decoding="async" className="w-full object-cover" />
                {block.caption || block.alt ? <figcaption className="mt-3 text-center text-sm text-ink-muted">{block.caption ?? block.alt}</figcaption> : null}
              </figure>
            );
          default:
            return (
              <p key={key} className="my-5 leading-[1.85] text-ink-soft">
                {inline(block.text, key)}
              </p>
            );
        }
      })}
    </div>
  );
}

export function plainExcerpt(source: string, length = 180): string {
  const text = source
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/[#>*_`]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;
}

export const _Fragment = Fragment;
