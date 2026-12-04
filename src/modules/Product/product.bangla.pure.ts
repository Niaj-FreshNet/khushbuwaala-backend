// Bangla product text: input rules, the AI copywriting brief and cleaning of what the AI writes.
// Pure functions (no database, no network), tested in tests/productBangla.test.ts.
import { z } from 'zod';

export const BANGLA_LIMITS = {
  name: 120,
  description: 12000,
  metaTitle: 90,
  metaDescription: 300,
  aliases: 20,
  alias: 60,
  note: 500,
  draftsPerDay: 60,
  draftMaxTokens: 6000,
} as const;

const text = (max: number) =>
  z
    .string()
    .max(max * 2) // generous before trimming; the cleaned value is clamped below
    .nullable()
    .optional();

/** What the admin sends when saving. Missing or empty fields are saved as empty. */
export const banglaInput = z
  .object({
    name: text(BANGLA_LIMITS.name),
    description: text(BANGLA_LIMITS.description),
    metaTitle: text(BANGLA_LIMITS.metaTitle),
    metaDescription: text(BANGLA_LIMITS.metaDescription),
    aliases: z.array(z.string().max(BANGLA_LIMITS.alias * 2)).max(BANGLA_LIMITS.aliases * 2).optional(),
  })
  .strict();

export type BanglaInput = z.infer<typeof banglaInput>;

export const draftInput = z
  .object({
    /** Optional words from staff for this draft ("mention it is good for Eid") */
    note: z.string().max(BANGLA_LIMITS.note).optional(),
  })
  .strict();

const clamp = (v: string | null | undefined, max: number): string | null => {
  const t = String(v ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  return t ? t.slice(0, max) : null;
};

const ALLOWED_TAGS = new Set(['p', 'br', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'h3', 'h4']);

/**
 * Keeps only simple formatting tags (paragraphs, lists, bold, italic, small headings) and drops
 * every attribute, script, style and link. Text is kept as it is.
 */
export const cleanHtml = (html: string): string =>
  html
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (tag, name: string) => {
      const n = name.toLowerCase();
      if (!ALLOWED_TAGS.has(n)) return '';
      if (n === 'br') return '<br>';
      return tag.startsWith('</') ? `</${n}>` : `<${n}>`;
    })
    .trim();

const plain = (v: string | null): string | null => (v ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || null : null);

/** Cleans what staff (or the AI) wrote into what is saved. */
export const cleanBangla = (input: BanglaInput) => {
  const description = clamp(input.description, BANGLA_LIMITS.description);
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const a of input.aliases ?? []) {
    const t = clamp(a.replace(/[<>]/g, ''), BANGLA_LIMITS.alias);
    const key = t?.toLowerCase();
    if (!t || !key || seen.has(key)) continue;
    seen.add(key);
    aliases.push(t);
    if (aliases.length >= BANGLA_LIMITS.aliases) break;
  }
  const cleanedDescription = description ? cleanHtml(description) : null;
  return {
    name: plain(clamp(input.name, BANGLA_LIMITS.name)),
    description: cleanedDescription && plain(cleanedDescription) ? cleanedDescription : null,
    metaTitle: plain(clamp(input.metaTitle, BANGLA_LIMITS.metaTitle)),
    metaDescription: plain(clamp(input.metaDescription, BANGLA_LIMITS.metaDescription)),
    aliases,
  };
};

export type BanglaFacts = {
  name: string;
  brand: string | null;
  category: string | null;
  gender: string | null;
  origin: string | null;
  description: string;
  accords: string[];
  notes: { top: string[]; middle: string[]; base: string[] };
  bestFor: string[];
  longevity: string | null;
  projection: string | null;
  existing: { name: string | null; description: string | null } | null;
};

const stripHtml = (html: string): string =>
  html
    .replace(/<\/(p|li|h\d|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

/** The copywriter's rules. The same for every draft (cached on the AI side). */
export const BANGLA_RULES = `You are the Bangla copywriter of Khushbuwaala, a perfume and attar shop in Dhaka, Bangladesh (since 2020). You write the Bangla version of a product page for Bangladeshi shoppers, many of whom read Bangla more easily than English.

How to write:
- Write it the way a good Bangladeshi copywriter would write it for Bangla readers: natural, warm, easy everyday Bangla that people in Dhaka actually speak and read. It is NOT a translation. Keep the meaning and the facts of the English text, but rebuild the sentences so they sound native. Never translate word by word.
- Use the words Bangladeshi shoppers really use: আতর, পারফিউম, ঘ্রাণ, সুবাস, উদ, কস্তুরী, গোলাপ, চন্দন. Common English words that Bangladeshis use in Bangla (perfume, spray, office, party) may be written in Bangla letters when that is how people say them.
- Brand and product names stay in English letters inside the text (Dior Sauvage, Khushbuwaala). Do not translate brand names.
- Use only facts given to you. Do not invent ingredients, how many hours it lasts, awards, "100% original", organic or natural claims, medical or religious claims, prices, offers or delivery promises. If the English says something is inspired by a famous perfume, say clearly that it is inspired by it (ইনস্পায়ার্ড), never that it is the original.
- Keep the tone of the English: if it tells a story, tell the story in Bangla; if it is short, stay short.
- Use simple HTML only in the description: <p>, <ul>, <li>, <strong>. No links, no emoji, no hashtags.

What to return (with the tool):
- name: the full product name spelt in Bangla letters, the way a Bangladeshi would say it (for example "ডিওর সভাজ", "খুশবুওয়ালা হোয়াইট উদ"). This is a spelling for display and search, not a translation.
- aliases: 3 to 10 other ways customers might type this product: other Bangla spellings and Banglish (English letters) spellings, short forms. No words that only describe scent families.
- description: the Bangla product story/description (HTML).
- metaTitle: a Bangla page title for Google, at most 60 characters, including the English product name. Do not add the shop name: the site adds "| খুশবুওয়ালা" itself.
- metaDescription: one or two Bangla sentences for Google results, at most 155 characters, no prices.
- note: anything staff should check (a fact you were unsure of). Empty if nothing.`;

/** The product's own facts for one draft. */
export const draftPrompt = (f: BanglaFacts, note?: string): string => {
  const lines = [
    `Product name (English): ${f.name}`,
    f.brand ? `Brand: ${f.brand}` : '',
    f.category ? `Category: ${f.category}` : '',
    f.gender ? `For: ${f.gender}` : '',
    f.origin ? `Origin: ${f.origin}` : '',
    f.accords.length ? `Main accords: ${f.accords.join(', ')}` : '',
    f.notes.top.length ? `Top notes: ${f.notes.top.join(', ')}` : '',
    f.notes.middle.length ? `Middle notes: ${f.notes.middle.join(', ')}` : '',
    f.notes.base.length ? `Base notes: ${f.notes.base.join(', ')}` : '',
    f.bestFor.length ? `Best for: ${f.bestFor.join(', ')}` : '',
    f.longevity ? `Longevity (shop's own scale): ${f.longevity}` : '',
    f.projection ? `Projection (shop's own scale): ${f.projection}` : '',
    '',
    'English description:',
    '<english>',
    stripHtml(f.description).slice(0, 6000) || '(none)',
    '</english>',
  ];
  if (f.existing?.name || f.existing?.description) {
    lines.push('', 'Bangla already saved (improve it, keep what is good):', '<current>');
    if (f.existing.name) lines.push(`name: ${f.existing.name}`);
    if (f.existing.description) lines.push(stripHtml(f.existing.description).slice(0, 4000));
    lines.push('</current>');
  }
  if (note?.trim()) lines.push('', `Staff note for this draft: ${note.trim()}`);
  lines.push('', 'Write the Bangla version and return it by calling the save_bangla_copy tool once. Do not answer in plain text.');
  return lines.filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');
};

/** The tool the AI must answer with. */
export const BANGLA_TOOL = {
  name: 'save_bangla_copy',
  description: 'Return the Bangla product copy for staff to review.',
  input_schema: {
    type: 'object' as const,
    properties: {
      name: { type: 'string', description: 'Full product name spelt in Bangla letters' },
      aliases: { type: 'array', items: { type: 'string' }, description: 'Other spellings customers type (Bangla and Banglish)' },
      description: { type: 'string', description: 'Bangla description, simple HTML' },
      metaTitle: { type: 'string' },
      metaDescription: { type: 'string' },
      note: { type: 'string', description: 'Anything staff should check; empty if nothing' },
    },
    required: ['name', 'aliases', 'description', 'metaTitle', 'metaDescription'],
  },
};

const draftOutput = z.object({
  name: z.string(),
  aliases: z.array(z.string()).default([]),
  description: z.string(),
  metaTitle: z.string().default(''),
  metaDescription: z.string().default(''),
  note: z.string().optional(),
});

/** Reads and cleans the AI's answer. Returns null when it is not usable. */
export const parseDraft = (raw: unknown) => {
  const parsed = draftOutput.safeParse(raw);
  if (!parsed.success) return null;
  const { note, ...rest } = parsed.data;
  const cleaned = cleanBangla(rest);
  if (!cleaned.name && !cleaned.description) return null;
  return { ...cleaned, note: note?.trim() ? note.trim().slice(0, 500) : null };
};
