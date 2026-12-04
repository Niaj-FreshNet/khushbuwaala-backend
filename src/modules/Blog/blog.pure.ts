// Blog rules: categories, what admin may save, cleaning, preview links and the Bangla AI brief.
// Pure functions (no database, no network), tested in tests/blog.test.ts.
import crypto from 'crypto';
import { z } from 'zod';

export const BLOG_CATEGORIES = [
  { id: 'GUIDE', label: 'Buying guide', labelBn: 'কেনার গাইড' },
  { id: 'ATTAR', label: 'Attar & oud', labelBn: 'আতর ও উদ' },
  { id: 'OCCASION', label: 'Occasions', labelBn: 'উপলক্ষ' },
  { id: 'INSPIRED', label: 'Inspired by', labelBn: 'ইনস্পায়ার্ড' },
  { id: 'CARE', label: 'Care & how-to', labelBn: 'যত্ন ও ব্যবহার' },
] as const;

export type BlogCategory = (typeof BLOG_CATEGORIES)[number]['id'];
const CATEGORY_IDS = BLOG_CATEGORIES.map((c) => c.id) as [BlogCategory, ...BlogCategory[]];
export const isBlogCategory = (v: unknown): v is BlogCategory => typeof v === 'string' && (CATEGORY_IDS as string[]).includes(v);

export const BLOG_LIMITS = {
  title: 120,
  slug: 120,
  content: 200_000,
  metaTitle: 90,
  metaDescription: 300,
  keywords: 500,
  alt: 200,
  faqs: 12,
  question: 300,
  answer: 2000,
  products: 8,
  note: 500,
  draftsPerDay: 20,
  draftMaxTokens: 16000,
} as const;

const faqItem = z.object({
  question: z.string().max(BLOG_LIMITS.question * 2),
  answer: z.string().max(BLOG_LIMITS.answer * 2),
});
export type Faq = { question: string; answer: string };

const faqsField = z.union([z.string().max(60_000), z.array(faqItem).max(BLOG_LIMITS.faqs * 2)]);
const bool = z.union([z.boolean(), z.enum(['true', 'false'])]).transform((v) => v === true || v === 'true');

export const banglaPostInput = z.object({
  title: z.string().max(BLOG_LIMITS.title * 2).nullable().optional(),
  content: z.string().max(BLOG_LIMITS.content).nullable().optional(),
  metaTitle: z.string().max(BLOG_LIMITS.metaTitle * 2).nullable().optional(),
  metaDescription: z.string().max(BLOG_LIMITS.metaDescription * 2).nullable().optional(),
  faqs: faqsField.nullable().optional(),
});

/** What admin may send when saving a post. Unknown fields are dropped, never saved. */
export const blogInput = z.object({
  title: z.string().trim().min(1).max(BLOG_LIMITS.title),
  slug: z.string().max(BLOG_LIMITS.slug * 2).optional(),
  content: z.string().max(BLOG_LIMITS.content),
  imageUrl: z.string().max(1000).nullable().optional(),
  imageAltText: z.string().max(BLOG_LIMITS.alt * 2).nullable().optional(),
  metaTitle: z.string().max(BLOG_LIMITS.metaTitle * 2).nullable().optional(),
  metaDescription: z.string().max(BLOG_LIMITS.metaDescription * 2).nullable().optional(),
  keywords: z.string().max(BLOG_LIMITS.keywords * 2).nullable().optional(),
  tags: z.string().max(BLOG_LIMITS.keywords * 2).nullable().optional(), // old admin: folded into keywords
  faqs: faqsField.nullable().optional(),
  isPublish: bool.optional(),
  category: z.union([z.enum(CATEGORY_IDS), z.literal(''), z.null()]).optional(),
  productSlugs: z.array(z.string().max(BLOG_LIMITS.slug * 2)).max(BLOG_LIMITS.products * 3).optional(),
  bn: banglaPostInput.nullable().optional(),
});
export const blogUpdateInput = blogInput.partial();
export type BlogInput = z.infer<typeof blogInput>;
export type BlogUpdateInput = z.infer<typeof blogUpdateInput>;

const clampText = (v: string | null | undefined, max: number): string | null => {
  const t = String(v ?? '').replace(/\r\n/g, '\n').trim();
  return t ? t.slice(0, max) : null;
};
const oneLine = (v: string | null | undefined, max: number): string | null => {
  const t = clampText(v, max * 2);
  return t ? t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null : null;
};

/** URL part of a post: lower-case latin letters, digits and dashes. */
export const slugOf = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BLOG_LIMITS.slug)
    .replace(/-+$/g, '');

/** FAQs as typed (a JSON string from the old admin, or a list): clean pairs only. */
export const parseFaqs = (raw: unknown): Faq[] => {
  let list: unknown = raw;
  try {
    if (typeof list === 'string') list = list.trim() ? JSON.parse(list) : [];
    if (list && typeof list === 'object' && !Array.isArray(list) && 'faqs' in list) list = (list as { faqs: unknown }).faqs;
    if (typeof list === 'string') list = JSON.parse(list);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: Faq[] = [];
  for (const f of list) {
    const question = oneLine(String((f as { question?: unknown })?.question ?? ''), BLOG_LIMITS.question);
    const answer = oneLine(String((f as { answer?: unknown })?.answer ?? ''), BLOG_LIMITS.answer);
    if (question && answer) out.push({ question, answer });
    if (out.length >= BLOG_LIMITS.faqs) break;
  }
  return out;
};

/** The `others` field keeps the FAQs as JSON (unchanged format, so old posts still read). */
export const othersWithFaqs = (faqs: Faq[]): string | null => (faqs.length ? JSON.stringify({ faqs }) : null);

/** Keywords + old-admin tags as one comma list, without repeats. */
export const mergeKeywords = (keywords?: string | null, tags?: string | null): string => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of `${keywords ?? ''},${tags ?? ''}`.split(',')) {
    const t = k.replace(/\s+/g, ' ').trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out.join(', ').slice(0, BLOG_LIMITS.keywords);
};

/** Removes scripts, frames, event handlers and javascript: links from staff-written HTML. */
export const safeHtml = (html: string): string =>
  html
    .replace(/<(script|style|iframe|object|embed|form)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|iframe|object|embed|form|meta|link|base)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')\s*(javascript|vbscript|data):[^"']*\2/gi, '$1="#"')
    .trim();

const AI_TAGS = new Set(['p', 'br', 'h2', 'h3', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'a', 'hr']);

/** What the AI writes: simple tags only; a link keeps only a shop path (/product/x, /blog/y). */
export const cleanAiHtml = (html: string): string =>
  html
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z][a-z0-9]*)\b([^>]*)>/gi, (tag, name: string, attrs: string) => {
      const n = name.toLowerCase();
      if (!AI_TAGS.has(n)) return '';
      if (tag.startsWith('</')) return `</${n}>`;
      if (n === 'br' || n === 'hr') return `<${n}>`;
      if (n === 'a') {
        const href = /href\s*=\s*("|')([^"']*)\1/i.exec(attrs)?.[2] ?? '';
        return /^\/[a-z0-9/_-]*$/i.test(href) && !href.startsWith('//') ? `<a href="${href}">` : '<a>';
      }
      return `<${n}>`;
    })
    .replace(/<a>([\s\S]*?)<\/a>/gi, '$1')
    .trim();

export type BanglaPost = {
  title: string | null;
  content: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  faqs: string | null;
};

/** Cleans the Bangla version as saved. All empty = no Bangla version (null). */
export const cleanBanglaPost = (input: z.infer<typeof banglaPostInput> | null | undefined): BanglaPost | null => {
  if (!input) return null;
  const content = clampText(input.content, BLOG_LIMITS.content);
  const faqs = parseFaqs(input.faqs ?? []);
  const out: BanglaPost = {
    title: oneLine(input.title, BLOG_LIMITS.title),
    content: content && content.replace(/<[^>]*>/g, '').trim() ? safeHtml(content) : null,
    metaTitle: oneLine(input.metaTitle, BLOG_LIMITS.metaTitle),
    metaDescription: oneLine(input.metaDescription, BLOG_LIMITS.metaDescription),
    faqs: faqs.length ? JSON.stringify(faqs) : null,
  };
  return out.title || out.content ? out : null;
};

/** A Bangla version is shown only when it has both a title and a body. */
export const hasBangla = (bn: { title?: string | null; content?: string | null } | null | undefined): boolean =>
  !!(bn?.title?.trim() && bn?.content?.replace(/<[^>]*>/g, '').trim());

/** Product slugs as typed: cleaned, no repeats, at most 8, in the order given. */
export const cleanProductSlugs = (slugs: string[] | undefined): string[] => {
  const out: string[] = [];
  for (const s of slugs ?? []) {
    const t = s.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(t) || out.includes(t)) continue;
    out.push(t.slice(0, BLOG_LIMITS.slug));
    if (out.length >= BLOG_LIMITS.products) break;
  }
  return out;
};

/**
 * The address of a post that has already been public stays the same when its title changes
 * (links to it keep working); a post never published follows its title. A slug typed by staff wins.
 */
export const nextSlugBase = (p: { typedSlug?: string; newTitle?: string; currentSlug: string; everPublished: boolean }): string | null => {
  const typed = p.typedSlug ? slugOf(p.typedSlug) : '';
  if (typed && typed !== p.currentSlug) return typed;
  if (p.newTitle && !p.everPublished) {
    const fromTitle = slugOf(p.newTitle);
    if (fromTitle && fromTitle !== p.currentSlug && !p.currentSlug.startsWith(`${fromTitle}-`)) return fromTitle;
  }
  return null;
};

/** Plain words of a post body, for the excerpt and reading time. */
export const plainText = (html: string): string =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|li|h\d|div|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

export const readMinutes = (html: string): number => Math.max(1, Math.ceil(plainText(html).split(/\s+/).filter(Boolean).length / 200));

export const excerptOf = (metaDescription: string | null | undefined, html: string, max = 180): string => {
  const base = metaDescription?.trim() || plainText(html).replace(/\n/g, ' ');
  return base.length > max ? `${base.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : base;
};

/** Preview link token for an unpublished post: tied to the post id, never to the title. */
export const previewToken = (id: string, secret: string): string =>
  crypto.createHmac('sha256', secret).update(`blog-preview:${id}`).digest('hex').slice(0, 32);

export const previewOk = (id: string, token: unknown, secret: string): boolean => {
  if (typeof token !== 'string' || token.length !== 32) return false;
  const want = Buffer.from(previewToken(id, secret));
  const got = Buffer.from(token);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
};

// ---------------------------------------------------------------- Bangla AI draft

export const BLOG_BANGLA_RULES = `You are the Bangla writer of Khushbuwaala, a perfume oil and attar shop in Dhaka, Bangladesh (since 2020), selling across Bangladesh with cash on delivery. You write the Bangla version of a blog article for Bangladeshi readers.

How to write:
- Write natural, warm, easy everyday Bangla that people in Bangladesh actually read. It is NOT a word-by-word translation: keep every fact, number, price, product name and piece of advice of the English article, but rebuild sentences so they sound native.
- Use the words Bangladeshi shoppers use: আতর, পারফিউম, ঘ্রাণ, সুবাস, উদ, কস্তুরী, গোলাপ, চন্দন, মিলি (ml). Prices stay as "৳" + the same English digits (৳550). Sizes stay in English digits (3 ml, 12 ml).
- Brand and product names stay in English letters (Dior Sauvage, Musk Al Tahara, Khushbuwaala).
- Inspired oils: say "ইনস্পায়ার্ড বাই" + the perfume name, exactly as the English does. Never write original, copy, clone, same, replica or 100%. Never say anything negative about another brand or shop.
- Add nothing that the English does not say: no new facts, no lasting times, no notes, no prices, no offers, no religious statements.
- Keep the structure: the same headings (h2/h3), lists, tables and links. Keep every link's href exactly as in the English (for example href="/product/musk-al-tahara").
- HTML only: <p>, <h2>, <h3>, <ul>, <ol>, <li>, <strong>, <em>, <table>, <thead>, <tbody>, <tr>, <th>, <td>, <blockquote>, <a href="/...">. No other tags, no styles, no emoji.

Return with the tool: title (Bangla headline), content (the Bangla article HTML), metaTitle (at most 60 characters, without the shop name), metaDescription (at most 155 characters), faqs (the same questions and answers in Bangla, same order), note (anything staff should check; empty if nothing).`;

export const BLOG_BANGLA_TOOL = {
  name: 'save_bangla_article',
  description: 'Return the Bangla version of the article for staff to review.',
  input_schema: {
    type: 'object' as const,
    properties: {
      title: { type: 'string' },
      content: { type: 'string', description: 'Bangla article, simple HTML' },
      metaTitle: { type: 'string' },
      metaDescription: { type: 'string' },
      faqs: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, answer: { type: 'string' } }, required: ['question', 'answer'] } },
      note: { type: 'string' },
    },
    required: ['title', 'content', 'metaTitle', 'metaDescription', 'faqs'],
  },
};

export const blogDraftPrompt = (
  post: { title: string; content: string; metaTitle: string | null; metaDescription: string | null; faqs: Faq[] },
  note?: string,
): string => {
  const lines = [
    `English title: ${post.title}`,
    post.metaTitle ? `English Google title: ${post.metaTitle}` : '',
    post.metaDescription ? `English Google description: ${post.metaDescription}` : '',
    '',
    'English article (HTML):',
    '<article>',
    post.content.slice(0, 60_000),
    '</article>',
  ];
  if (post.faqs.length) {
    lines.push('', 'English questions and answers:');
    post.faqs.forEach((f, i) => lines.push(`${i + 1}. Q: ${f.question}`, `   A: ${f.answer}`));
  }
  if (note?.trim()) lines.push('', `Staff note for this draft: ${note.trim().slice(0, BLOG_LIMITS.note)}`);
  lines.push('', 'Write the Bangla version and return it by calling the save_bangla_article tool once. Do not answer in plain text.');
  return lines.filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');
};

const draftOutput = z.object({
  title: z.string(),
  content: z.string(),
  metaTitle: z.string().default(''),
  metaDescription: z.string().default(''),
  faqs: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
  note: z.string().optional(),
});

/** Reads and cleans the AI's answer (nothing is saved). Null when it is not usable. */
export const parseBlogDraft = (raw: unknown) => {
  const parsed = draftOutput.safeParse(raw);
  if (!parsed.success) return null;
  const d = parsed.data;
  const content = cleanAiHtml(d.content);
  const title = oneLine(d.title, BLOG_LIMITS.title);
  if (!title || !plainText(content)) return null;
  return {
    title,
    content,
    metaTitle: oneLine(d.metaTitle, BLOG_LIMITS.metaTitle),
    metaDescription: oneLine(d.metaDescription, BLOG_LIMITS.metaDescription),
    faqs: parseFaqs(d.faqs),
    note: d.note?.trim() ? d.note.trim().slice(0, 500) : null,
  };
};
