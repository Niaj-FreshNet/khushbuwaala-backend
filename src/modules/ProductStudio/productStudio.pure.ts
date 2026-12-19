// AI Product Studio: pure rules (no database, no network). Tested in tests/productStudio.test.ts.
//
// Staff paste product names (or import them from a competitor's page). The AI researches each one
// on the web and answers with one tool call. Nothing the AI says is trusted as it comes:
// - a source counts only if the web search really returned that page (`seenUrls`);
// - confidence is capped by how many independent sites back it (a Bangladeshi shop listing is weak);
// - scent words must come from the shop's fixed list (Scent review's checkDecision);
// - longevity / projection / sillage are never taken from the web (our oil differs from the original);
// - the description is cleaned to a few safe HTML tags and checked for claims we cannot stand behind.
// Staff then check, add photo and prices, and create the product.

import { z } from 'zod';
import { checkDecision, GENDERS, KINDS, type Gender, type Kind, type ScentDecision } from '../ScentReview/scentReview.pure';

export const STUDIO_LIMITS = {
  namesPerQueue: 60,
  nameMax: 120,
  hintMax: 160,
  noteMax: 600,
  /** researches started per Dhaka day (a retry counts again) */
  researchPerDay: 150,
  /** default daily spending cap in US dollars (env AI_PRODUCT_DAILY_USD) */
  dailyUsd: 15,
  maxAttempts: 3,
  /** a research still RESEARCHING after this long is taken back */
  staleMinutes: 12,
  webSearchUses: 7,
  maxTokens: 12000,
  /** web search price per search, US dollars */
  searchUsd: 0.01,
  descriptionMax: 3000,
  pageNamesMax: 150,
} as const;

export const DRAFT_STATUSES = ['QUEUED', 'RESEARCHING', 'READY', 'FAILED', 'CREATED', 'DISCARDED'] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export const PRODUCT_TYPES = ['FRAGRANCE', 'ACCESSORY'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

export const CONFIDENCES = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export type Flag = { level: 'WRONG' | 'UNSURE' | 'CHECK'; text: string };
export type Source = { url: string; label: string; what: string; weak: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const strOrNull = (v: unknown, max: number): string | null => str(v, max) || null;
const oneOf = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);

// ------------------------------------------------------------------ queue input

export type QueueItem = { name: string; hint: string | null; note: string | null };

/**
 * One product per line: `name`, or `name | hint`, or `name | hint | note`.
 * Empty lines and repeats (same name, any case) are dropped.
 */
export const parseQueueLines = (text: string): { items: QueueItem[]; problems: string[] } => {
  const items: QueueItem[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    // "- name", "• name", "3. name", "3) name" → "name" (a name that starts with a number, like "212 Men", stays)
    const line = raw.trim().replace(/^([-*•]|\d{1,3}[.)])\s+/, '');
    if (!line) continue;
    const [n, h, ...rest] = line.split('|');
    const name = str(n, 200);
    if (!name) continue;
    if (name.length > STUDIO_LIMITS.nameMax) { problems.push(`"${name.slice(0, 40)}…" is longer than ${STUDIO_LIMITS.nameMax} letters.`); continue; }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name, hint: strOrNull(h, STUDIO_LIMITS.hintMax), note: strOrNull(rest.join('|'), STUDIO_LIMITS.noteMax) });
  }
  if (items.length > STUDIO_LIMITS.namesPerQueue) problems.push(`At most ${STUDIO_LIMITS.namesPerQueue} names at a time (you sent ${items.length}).`);
  return { items, problems };
};

export const queueInput = z.object({
  items: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(STUDIO_LIMITS.nameMax),
        hint: z.string().trim().max(STUDIO_LIMITS.hintMax).nullish(),
        note: z.string().trim().max(STUDIO_LIMITS.noteMax).nullish(),
      }),
    )
    .min(1)
    .max(STUDIO_LIMITS.namesPerQueue),
  categoryId: z.string().regex(/^[a-f0-9]{24}$/).nullish(),
  source: z.string().max(400).nullish(),
});

// ------------------------------------------------------------------ names and duplicates

const FILLER = new Set([
  'attar', 'atar', 'ator', 'itr', 'ittar', 'perfume', 'perfumes', 'oil', 'oils', 'concentrated', 'edp', 'edt', 'edc', 'parfum',
  'eau', 'de', 'toilette', 'cologne', 'spray', 'for', 'men', 'women', 'man', 'woman', 'unisex', 'by', 'the', 'and', 'of',
  'inspired', 'version', 'type', 'original', 'premium', 'khushbuwaala', 'ml', 'gm', 'gram', 'tester', 'decant', 'intense',
]);

/** Comparable words of a product name: lower case, no accents, no filler words or sizes. */
export const nameTokens = (s: string): string[] =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b\d+(\.\d+)?\s*(ml|gm|g|cl|oz)\b/g, ' ')
    .replace(/[^a-z0-9ঀ-৿\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w));

/** How alike two names are, 0..1 (word overlap; a name fully inside the other counts high). */
export const nameSimilarity = (a: string, b: string): number => {
  const A = new Set(nameTokens(a));
  const B = new Set(nameTokens(b));
  if (!A.size || !B.size) return 0;
  let both = 0;
  A.forEach((w) => { if (B.has(w)) both += 1; });
  const jaccard = both / (A.size + B.size - both);
  const inside = both / Math.min(A.size, B.size);
  // "Hawas" vs "Hawas Ice" must not look identical: containment only counts when the shorter name has 2+ words
  const contain = Math.min(A.size, B.size) >= 2 ? inside * 0.9 : inside * 0.6;
  return Math.round(Math.max(jaccard, contain) * 100) / 100;
};

export type CatalogItem = { id: string; name: string; slug: string; published: boolean; inspiredBy: string | null; aliases: string[] };
export type DuplicateHit = { id: string; name: string; slug: string; published: boolean; score: number; why: string };

/** Existing products that look like the same thing (best first, at most 5). */
export const findDuplicates = (target: { name: string; inspiredBy?: string | null }, catalog: CatalogItem[], min = 0.6): DuplicateHit[] => {
  const hits: DuplicateHit[] = [];
  for (const p of catalog) {
    const checks: [number, string][] = [[nameSimilarity(target.name, p.name), 'same name']];
    if (target.inspiredBy) {
      checks.push([nameSimilarity(target.inspiredBy, p.name), 'its name matches the original perfume']);
      if (p.inspiredBy) checks.push([nameSimilarity(target.inspiredBy, p.inspiredBy), 'inspired by the same perfume']);
    }
    if (p.inspiredBy) checks.push([nameSimilarity(target.name, p.inspiredBy), 'our product is inspired by this name']);
    for (const a of p.aliases) checks.push([nameSimilarity(target.name, a), 'matches a search spelling of ours']);
    const [score, why] = checks.sort((x, y) => y[0] - x[0])[0];
    if (score >= min) hits.push({ id: p.id, name: p.name, slug: p.slug, published: p.published, score, why });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 5);
};

// ------------------------------------------------------------------ sources

/** The same page written slightly differently still matches (case of the host, trailing slash, #part, tracking). */
export const normUrl = (raw: string): string | null => {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.hash = '';
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'srsltid', 'fbclid', 'gclid'].forEach((k) => u.searchParams.delete(k));
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path}${u.search}`;
  } catch {
    return null;
  }
};

export const hostOf = (raw: string): string | null => {
  try {
    return new URL(raw.trim()).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};

/** Perfume databases whose pages are written from the maker's data or by many people. */
const STRONG_HOSTS = ['fragrantica.com', 'fragrantica.net', 'fragrantica.fr', 'parfumo.com', 'parfumo.net', 'parfumo.de', 'basenotes.com', 'basenotes.net'];
/** Shops and marketplaces: often copy-pasted or AI-written text, so they count only as weak evidence. */
const WEAK_HINTS = ['.bd', 'daraz.', 'amazon.', 'ebay.', 'aliexpress.', 'facebook.', 'instagram.', 'youtube.', 'tiktok.', 'pinterest.', 'reddit.', 'quora.'];

/** A perfume database, or the maker's own site (its name is in the address, e.g. swissarabian.com for Swiss Arabian). */
export const isStrongHost = (host: string, maker?: string | null) => {
  if (STRONG_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  const m = (maker ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return m.length >= 4 && host.replace(/[^a-z0-9]/g, '').includes(m);
};

export const isWeakHost = (host: string, competitorHosts: string[] = []) =>
  WEAK_HINTS.some((w) => host.includes(w)) || competitorHosts.some((c) => host === c || host.endsWith(`.${c}`)) || host === 'khushbuwaala.com';

/**
 * Keeps only sources whose page the web search really returned. Each kept source is marked weak
 * (shops, marketplaces, social media, competitors) or not.
 */
export const checkSources = (raw: unknown, seenUrls: Set<string>, competitorHosts: string[] = []): { sources: Source[]; dropped: number } => {
  const out: Source[] = [];
  let dropped = 0;
  if (!Array.isArray(raw)) return { sources: out, dropped };
  for (const s of raw) {
    if (!isObj(s) || typeof s.url !== 'string') { dropped += 1; continue; }
    const key = normUrl(s.url);
    const host = hostOf(s.url);
    if (!key || !host || !seenUrls.has(key)) { dropped += 1; continue; }
    if (out.some((o) => normUrl(o.url) === key)) continue;
    out.push({
      url: s.url.trim().slice(0, 500),
      label: str(s.label, 120) || host,
      what: str(s.what, 200),
      weak: isWeakHost(host, competitorHosts),
    });
  }
  return { sources: out.slice(0, 10), dropped };
};

/** Confidence the facts deserve: at most what the AI said, and never more than its independent sites allow. */
export const capConfidence = (said: unknown, sources: Source[], found: boolean, maker?: string | null): { confidence: Confidence; why: string } => {
  const ai: Confidence = oneOf(CONFIDENCES, said) ? said : 'LOW';
  const hosts = new Set(sources.filter((s) => !s.weak).map((s) => hostOf(s.url)).filter(Boolean));
  const strong = [...hosts].filter((h) => isStrongHost(h as string, maker)).length;
  let max: Confidence = 'LOW';
  if (found && hosts.size >= 2 && strong >= 1) max = 'HIGH';
  else if (found && hosts.size >= 1) max = 'MEDIUM';
  const rank = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
  const confidence = rank[ai] <= rank[max] ? ai : max;
  const why =
    confidence === ai
      ? `${hosts.size} independent site${hosts.size === 1 ? '' : 's'} back it.`
      : `Lowered from ${ai}: only ${hosts.size} independent site${hosts.size === 1 ? '' : 's'} (shops and social media do not count)${strong ? '' : ', none of them a perfume database or the maker’s own site'}.`;
  return { confidence, why };
};

// ------------------------------------------------------------------ description

const ALLOWED_TAGS = new Set(['p', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'br', 'h3']);

/** Description HTML with only a few plain tags and no attributes (the shop renders it as HTML). */
export const cleanHtml = (raw: string): string =>
  raw
    .replace(/<(script|style|iframe|object|svg|math)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z0-9]+)(\s[^>]*)?>/gi, (m, tag: string) => {
      const t = tag.toLowerCase();
      if (!ALLOWED_TAGS.has(t)) return '';
      return m.startsWith('</') ? `</${t}>` : `<${t}>`;
    })
    .replace(/<[^>]*$/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, STUDIO_LIMITS.descriptionMax);

export const plainText = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Claims in shop text that we cannot stand behind, in plain words (CHECK flags, never silently changed). */
export const claimProblems = (text: string, kind: Kind | null): string[] => {
  const t = plainText(text).toLowerCase();
  const p: string[] = [];
  if (/\b\d{1,2}\s*(\+\s*)?(-|to|–)?\s*\d{0,2}\s*(h|hrs?|hours?)\b|ঘণ্টা/.test(t)) p.push('It promises how many hours it lasts. Only write that after you tested our own oil.');
  if (/(long[- ]lasting|all[- ]day|beast mode|lasts forever|projection monster)/.test(t)) p.push('It promises long lasting or strong projection. Only keep that if our own oil really does it.');
  if (/100\s*%|guarantee/.test(t)) p.push('It says "100%" or "guarantee". Remove unless it is literally true.');
  if (/(৳|\btk\b|\btaka\b|\bbdt\b|\$\s?\d|\bprice\b|\bdiscount\b|\boffer\b)/.test(t)) p.push('It mentions a price or an offer. Prices change; keep them out of the description.');
  // an inspired oil must say it is inspired, and must not call itself authentic / genuine / the original product
  // ("It is our own oil, not the original" and "the original opens with apple" are fine)
  if (kind === 'INSPIRED' && (!/inspired/.test(t) || /\b(authentic|genuine)\b|original (product|bottle|item)|100\s*% original|is the original/.test(t))) {
    p.push('It may make an inspired oil sound like the original. Say clearly it is inspired by it.');
  }
  if (/(best in bangladesh|no\.? ?1|number one|cheapest)/.test(t)) p.push('It makes a "best / number one" claim we cannot prove.');
  if (/(cure|heal|medical|therapy|treat(s|ment)?\b|anxiety|insomnia|headache)/.test(t)) p.push('It makes a health claim. Remove it.');
  if (/(halal|alcohol[- ]free|non[- ]alcoholic)/.test(t)) p.push('It says halal or alcohol-free. True for our oils? Keep only if you are sure for this product.');
  return p;
};

// ------------------------------------------------------------------ category (owner's rule, 2026-12-19)

/**
 * How a product gets its ONE category: by what kind of product it is (KHUSHBUWAALA_CATEGORY_PLAN.md,
 * approved by the owner 2026-12-19). Smell family, notes, gender and brand are filters, never the
 * category. Names are the admin's category names; a category not created yet is skipped by the AI.
 */
export const CATEGORY_RULES = `Choose the category with these questions, in this order; stop at the first yes:
1. More than one product sold together (set, combo, sample pack)? -> GIFTS AND PACKAGES
2. Not worn on skin: empty bottle, roll-on, atomizer, funnel? -> ACCESSORIES. Bakhoor tablets, oud chips, agarwood pieces, incense? -> BAKHOOR AND OUD WOOD. Burner (electric or charcoal), mabkhara, charcoal? -> BURNERS.
3. A body spray, body mist, deodorant, body lotion, solid or cream musk? -> BODY CARE (even when a perfume house makes it).
4. A spray (alcohol perfume) in the brand's own bottle? -> ARABIAN PERFUMES (Middle East houses: Lattafa, Armaf, Afnan, Rasasi, Khadlaj, Ahmed Al Maghribi, French Avenue...), DESIGNER PERFUMES (Dior, Chanel, Versace, YSL, Armani...), NICHE PERFUMES (Creed, Xerjoff, Parfums de Marly, Initio...).
5. An attar or perfume oil in the MAKER'S OWN SEALED bottle (ASQ / Abdul Samad Al Qurashi, Oud Elite, Al Haramain, Ajmal, Swiss Arabian, Surrati, Al Rehab roll-ons, Naseem...)? -> BRAND ATTAR. The same oil poured into the shop's own 3/6/12 ml bottles is NOT a brand attar: go on, and put the maker in "brand".
6. An oil made to smell like a named perfume? -> INSPIRED PERFUME OIL
7. 100% natural (only distilled or extracted plant, wood or resin; no aroma chemicals), confirmed by the supplier or the owner's note? -> NATURAL ATTAR. Never guess this: most floral oils, all musks and almost all oud oils are blends. Never use the word "organic".
8. Main smell oud? -> OUD ATTAR. Musk or kasturi? -> MUSK ATTAR (kasturi is synthetic musk; never claim real deer musk). One flower (kathgolap, hasna hena, beli, bokul, rose, lotus, jasmine, rajanigandha)? -> FLORAL ATTAR
9. Anything else (mukhallat, amber, Arabian or Indian blends) -> ORIENTAL ATTAR`;

const catIs = (name: string | null | undefined, want: string) => (name ?? '').trim().toUpperCase() === want;

/** Plain checks of a chosen category against what the research found. Each one is a CHECK for staff. */
export const categoryProblems = (categoryName: string | null, kind: Kind, productType: ProductType, text: string): string[] => {
  if (!categoryName) return [];
  const p: string[] = [];
  const name = categoryName.trim().toUpperCase();
  if (kind === 'INSPIRED' && name !== 'INSPIRED PERFUME OIL') p.push('This looks like an inspired oil: inspired oils go in INSPIRED PERFUME OIL.');
  if (name === 'INSPIRED PERFUME OIL' && kind !== 'INSPIRED') p.push('INSPIRED PERFUME OIL is only for oils made to smell like a named perfume. Is it one?');
  if (name === 'NATURAL ATTAR') p.push('NATURAL ATTAR only if the supplier confirms it is 100% natural, with no aroma chemicals.');
  if (kind === 'GIFT' && name !== 'GIFTS AND PACKAGES') p.push('Sets and combos go in GIFTS AND PACKAGES.');
  if (productType === 'ACCESSORY' && !/ACCESSOR|BAKHOOR|BURNER|GIFT/.test(name)) p.push('This is not worn on skin: use ACCESSORIES (or bakhoor / burners).');
  if (productType === 'FRAGRANCE' && catIs(categoryName, 'ACCESSORIES')) p.push('ACCESSORIES is for bottles and tools, not for a fragrance (bakhoor goes in BAKHOOR AND OUD WOOD).');
  const said = plainText(text).toLowerCase();
  if (/\b(body spray|body mist|deodorant|body lotion)\b/.test(said) && name !== 'BODY CARE' && kind !== 'GIFT') p.push('Body sprays, body mists, deodorants and lotions go in BODY CARE.');
  if (/\b(bakhoor|bukhoor|oud chips|incense)\b/.test(said) && productType === 'ACCESSORY' && !/BAKHOOR|BURNER|GIFT/.test(name)) p.push('Bakhoor, oud chips and incense go in BAKHOOR AND OUD WOOD; burners in BURNERS.');
  if (name === 'BRAND ATTAR') p.push("BRAND ATTAR only if we sell it in the maker's own sealed bottle. Poured into our bottles, it goes by smell (oud, musk, floral...).");
  if (/\borganic\b/.test(plainText(text).toLowerCase())) p.push('It says "organic". We have no organic certificate: remove the word.');
  return p;
};

// ------------------------------------------------------------------ the AI's answer

export type CategoryRef = { id: string; name: string };

export type Research = {
  productType: ProductType;
  found: boolean;
  name: string;
  brand: string | null;
  origin: string | null;
  gender: Gender;
  categoryId: string | null;
  categoryName: string | null;
  identity: { kind: Kind; inspiredBy: string | null; maker: string | null };
  /** the scent facts in Scent review's shape (null for accessories); `decisionProblems` say what is still missing */
  decision: Record<string, unknown> | null;
  decisionOk: boolean;
  decisionProblems: string[];
  description: string;
  metaTitle: string;
  metaDescription: string;
  tags: string[];
  bnName: string | null;
  aliases: string[];
  summary: string;
  flags: Flag[];
  questions: string[];
  sources: Source[];
  droppedSources: number;
  confidence: Confidence;
  confidenceWhy: string;
};

const list = (v: unknown, max: number, each: number): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = str(x, each);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out.slice(0, max);
};

const matchCategory = (raw: unknown, categories: CategoryRef[]): CategoryRef | null => {
  const want = str(raw, 120).toLowerCase();
  if (!want) return null;
  return categories.find((c) => c.name.toLowerCase() === want) ?? categories.find((c) => nameSimilarity(c.name, want) >= 0.75) ?? null;
};

/**
 * Turns the AI's tool input into a Research, applying every rule above. Never throws: anything
 * missing or wrong becomes a flag or a decision problem for staff to fix.
 */
export const checkResearch = (
  raw: unknown,
  ctx: { seenUrls: Set<string>; categories: CategoryRef[]; competitorHosts?: string[]; typedName: string; chosenCategoryId?: string | null },
): Research => {
  const r = isObj(raw) ? raw : {};
  const flags: Flag[] = [];
  const productType: ProductType = oneOf(PRODUCT_TYPES, r.productType) ? r.productType : 'FRAGRANCE';
  const found = r.found === true;

  const idRaw = isObj(r.identity) ? r.identity : {};
  const kind: Kind = oneOf(KINDS, idRaw.kind) ? idRaw.kind : productType === 'ACCESSORY' ? 'OTHER' : 'OTHER';
  const identity = { kind, inspiredBy: strOrNull(idRaw.inspiredBy, 120), maker: strOrNull(idRaw.maker, 80) };
  if (kind === 'INSPIRED' && !identity.inspiredBy) flags.push({ level: 'UNSURE', text: 'Inspired oil, but the original perfume was not named. Add it.' });

  const gender: Gender = oneOf(GENDERS, r.gender) ? r.gender : 'UNISEX';

  // AI flags first (its own doubts), cleaned
  if (Array.isArray(r.flags)) {
    for (const f of r.flags) {
      if (!isObj(f)) continue;
      const level = oneOf(['WRONG', 'UNSURE', 'CHECK'] as const, f.level) ? f.level : 'CHECK';
      const text = str(f.text, 300);
      if (text) flags.push({ level, text });
    }
  }

  const { sources, dropped } = checkSources(r.sources, ctx.seenUrls, ctx.competitorHosts);
  if (dropped) flags.push({ level: 'CHECK', text: `${dropped} source${dropped === 1 ? ' was' : 's were'} removed: the search never returned ${dropped === 1 ? 'that page' : 'those pages'}.` });
  if (!found) flags.push({ level: 'UNSURE', text: 'The AI could not identify this exact product on the web. Everything below needs your own knowledge.' });
  const { confidence, why } = capConfidence(r.confidence, sources, found, identity.maker);

  // scent facts: Scent review's own checker; performance is never taken from the web
  let decision: Record<string, unknown> | null = null;
  let decisionOk = false;
  let decisionProblems: string[] = [];
  if (productType === 'FRAGRANCE') {
    const d = isObj(r.scent) ? r.scent : {};
    decision = {
      identity,
      family: d.family,
      accords: Array.isArray(d.accords) ? d.accords.slice(0, 10) : [],
      notes: isObj(d.notes) ? { top: list(d.notes.top, 15, 40), middle: list(d.notes.middle, 15, 40), base: list(d.notes.base, 15, 40) } : { top: [], middle: [], base: [] },
      character: d.character,
      seasons: Array.isArray(d.seasons) ? d.seasons : [],
      time: d.time,
      occasions: Array.isArray(d.occasions) ? d.occasions : [],
      gender,
      performance: null,
      ownOilMatches: false,
    };
    const checked = checkDecision(decision);
    decisionOk = !!checked.decision;
    decisionProblems = checked.problems;
    if (checked.decision) decision = checked.decision as unknown as Record<string, unknown>;
  }

  const description = cleanHtml(typeof r.description === 'string' ? r.description : '');
  if (plainText(description).length < 40) flags.push({ level: 'CHECK', text: 'The description is missing or very short. Write a few lines.' });
  claimProblems(description, kind).forEach((text) => flags.push({ level: 'CHECK', text: `Description: ${text}` }));

  const chosen = ctx.chosenCategoryId ? ctx.categories.find((c) => c.id === ctx.chosenCategoryId) ?? null : null;
  const suggested = matchCategory(r.category, ctx.categories);
  const category = chosen ?? suggested;
  if (!category) flags.push({ level: 'CHECK', text: 'Choose the category.' });
  categoryProblems(category?.name ?? null, kind, productType, description).forEach((text) => flags.push({ level: 'CHECK', text: `Category: ${text}` }));

  return {
    productType,
    found,
    name: str(r.name, STUDIO_LIMITS.nameMax) || ctx.typedName,
    brand: strOrNull(r.brand, 100),
    origin: strOrNull(r.origin, 100),
    gender,
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    identity,
    decision,
    decisionOk,
    decisionProblems,
    description,
    metaTitle: str(r.metaTitle, 70),
    metaDescription: str(r.metaDescription, 160),
    tags: list(r.tags, 20, 40),
    bnName: strOrNull(r.bnName, 120),
    aliases: list(r.aliases, 20, 60),
    summary: str(r.summary, 1200),
    flags: flags.slice(0, 20),
    questions: list(r.questions, 8, 300),
    sources,
    droppedSources: dropped,
    confidence,
    confidenceWhy: why,
  };
};

// ------------------------------------------------------------------ prices and sizes

export type PricePoint = { size: number; unit: string; price: number };
export type PriceGuideRow = { size: number; unit: string; median: number; low: number; high: number; count: number };

/** Middle price per size among similar products (whole taka), most common sizes first then by size. */
export const priceGuide = (points: PricePoint[]): PriceGuideRow[] => {
  const groups = new Map<string, number[]>();
  for (const p of points) {
    if (!(p.size > 0) || !(p.price > 0)) continue;
    const key = `${p.size}|${p.unit.toUpperCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), p.price]);
  }
  const rows: PriceGuideRow[] = [];
  groups.forEach((prices, key) => {
    const [size, unit] = key.split('|');
    const s = [...prices].sort((a, b) => a - b);
    const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    rows.push({ size: Number(size), unit, median: Math.round(mid), low: s[0], high: s[s.length - 1], count: s.length });
  });
  return rows.sort((a, b) => b.count - a.count || a.size - b.size).slice(0, 12).sort((a, b) => a.size - b.size);
};

/**
 * The size a shopper sees first (owner's rule, 2026-11-25):
 * 12 under ৳1,300 → 12; otherwise 6 if 6 is under ৳1,300; otherwise 3. Without these sizes: the cheapest.
 */
export const defaultSizeIndex = (variants: { size: number; price: number }[]): number => {
  if (!variants.length) return -1;
  const at = (s: number) => variants.findIndex((v) => v.size === s);
  const i12 = at(12), i6 = at(6), i3 = at(3);
  if (i12 >= 0 && variants[i12].price <= 1300) return i12;
  if (i6 >= 0 && variants[i6].price < 1300) return i6;
  if (i3 >= 0) return i3;
  if (i6 >= 0) return i6;
  if (i12 >= 0) return i12;
  let best = 0;
  variants.forEach((v, i) => { if (v.price < variants[best].price) best = i; });
  return best;
};

export const skuFor = (name: string, size: number, unit: string) =>
  `KWP-${name.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 30) || 'ITEM'}-${String(size).replace('.', '_')}-${unit.toUpperCase()}`;

// ------------------------------------------------------------------ create

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const httpsUrl = z.string().trim().url().max(600).refine((u) => /^https:\/\//.test(u), 'must be an https address');

export const createInput = z.object({
  name: z.string().trim().min(2).max(STUDIO_LIMITS.nameMax),
  categoryId: objectId,
  brand: z.string().trim().max(100).nullish(),
  origin: z.string().trim().max(100).nullish(),
  gender: z.enum(GENDERS),
  description: z.string().max(STUDIO_LIMITS.descriptionMax + 2000),
  metaTitle: z.string().trim().max(90).nullish(),
  metaDescription: z.string().trim().max(200).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(25).default([]),
  supplier: z.string().trim().max(100).nullish(),
  stock: z.number().min(0).max(1_000_000).default(0),
  published: z.boolean().default(false),
  primaryImage: httpsUrl,
  otherImages: z.array(httpsUrl).max(10).default([]),
  variants: z
    .array(
      z.object({
        size: z.number().positive().max(100000),
        unit: z.enum(['ML', 'GM', 'PCS']),
        price: z.number().positive().max(999999),
        compareAtPrice: z.number().positive().max(999999).nullish(),
      }),
    )
    .min(1)
    .max(12),
  /** scent facts in Scent review's shape (fragrances); null for accessories */
  decision: z.record(z.string(), z.unknown()).nullish(),
  /** Super Admin only: approve the scent facts now (otherwise they wait in Scent review) */
  approveScent: z.boolean().default(false),
  bnName: z.string().trim().max(120).nullish(),
  aliases: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  /** staff confirmed it is not one of the look-alike products */
  notDuplicate: z.boolean().default(false),
});
export type CreateInput = z.infer<typeof createInput>;

/** Everything that blocks creating, in plain words (the service adds the duplicate check). */
export const createProblems = (input: CreateInput, opts: { isSuperAdmin: boolean; productType: ProductType }): { problems: string[]; decision: ScentDecision | null } => {
  const p: string[] = [];
  if (plainText(cleanHtml(input.description)).length < 40) p.push('Write a description of at least a few lines.');
  const sizes = new Set<string>();
  input.variants.forEach((v) => {
    const k = `${v.size}${v.unit}`;
    if (sizes.has(k)) p.push(`Size ${v.size} ${v.unit} is listed twice.`);
    sizes.add(k);
    if (Math.round(v.price) !== v.price) p.push(`Price of ${v.size} ${v.unit} must be whole taka.`);
    if (v.compareAtPrice && v.compareAtPrice <= v.price) p.push(`"Was" price of ${v.size} ${v.unit} must be higher than the price.`);
  });
  let decision: ScentDecision | null = null;
  if (opts.productType === 'FRAGRANCE') {
    if (!input.decision) p.push('The scent facts are missing.');
    else {
      const checked = checkDecision({ ...input.decision, gender: input.gender });
      if (checked.decision) decision = checked.decision;
      else if (input.approveScent) p.push(...checked.problems.map((x) => `Scent: ${x}`));
      // not approving now: the facts go to Scent review as a proposal even if incomplete
    }
    if (input.approveScent && !opts.isSuperAdmin) p.push('Only the Super Admin can approve scent facts.');
  }
  if (input.published && !opts.isSuperAdmin) p.push('Only the Super Admin can publish straight away. Create it hidden; the owner publishes it.');
  return { problems: p, decision };
};
