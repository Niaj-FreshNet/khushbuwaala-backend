// The Khushbuwaala scent guide, the shop's scent consultant (2026-12-05): settings, the quick-tap quiz and its fixed
// matching rules, the catalogue the AI reads, and the checks on what the AI answers. No network, no
// database (tested in tests/consultant.test.ts).
//
// Rule number one: the consultant talks about our products only from our own records. What the owner approved
// (Product.scentProfile) always wins; a product still waiting in Scent Review is used from its draft or
// research, marked as such (owner's decision, 2026-12-14); one he rejected is left out.
import { z } from 'zod';
import { ACCORDS, FAMILIES, OCCASIONS, SEASONS, type AccordKey, type FamilyKey, type OccasionKey, type SeasonKey } from '../ScentReview/scentReview.vocab';

// ---------------------------------------------------------------- settings

export const SETTINGS_KEY = 'khushbuwaali';

export type ConsultantSettings = {
  /** open to every visitor; off = only with the preview key */
  live: boolean;
  /** the consultant's name (changeable) */
  name: string;
  /** the same name in Bangla script, shown on Bangla pages */
  nameBn: string;
  /** staff open the pages with ?preview=<key> before they are live */
  previewKey: string;
  /** guests: after this many answers the consultant invites them (once) to make an account */
  guestNudgeAfter: number;
  /** guests: answers a day before an account is needed */
  guestDailyMessages: number;
  /** signed-in customers: answers a day */
  userDailyMessages: number;
  /** dollars the consultant may spend in one Dhaka day (all visitors together) */
  dailyUsd: number;
  /** extra facts the owner wants the consultant to know (offers, policies), plain text */
  facts: string;
};

export const DEFAULT_SETTINGS: ConsultantSettings = {
  live: false,
  name: 'Khushbuwaala AI',
  nameBn: 'খুশবুওয়ালা AI',
  previewKey: '',
  guestNudgeAfter: 3,
  guestDailyMessages: 20,
  userDailyMessages: 40,
  dailyUsd: 5,
  facts: '',
};

const int = (v: unknown, min: number, max: number, dflt: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : dflt);
const num = (v: unknown, min: number, max: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : dflt);
const str = (v: unknown, max: number, dflt: string) => (typeof v === 'string' ? v.trim().slice(0, max) : dflt);

export const cleanSettings = (raw: unknown): ConsultantSettings => {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const name = str(r.name, 40, DEFAULT_SETTINGS.name);
  return {
    live: r.live === true,
    name: name || DEFAULT_SETTINGS.name,
    nameBn: str(r.nameBn, 40, '') || DEFAULT_SETTINGS.nameBn,
    previewKey: typeof r.previewKey === 'string' && /^[a-z0-9]{12,40}$/.test(r.previewKey) ? r.previewKey : '',
    guestNudgeAfter: int(r.guestNudgeAfter, 1, 20, DEFAULT_SETTINGS.guestNudgeAfter),
    guestDailyMessages: int(r.guestDailyMessages, 1, 100, DEFAULT_SETTINGS.guestDailyMessages),
    userDailyMessages: int(r.userDailyMessages, 1, 300, DEFAULT_SETTINGS.userDailyMessages),
    dailyUsd: num(r.dailyUsd, 0.1, 50, DEFAULT_SETTINGS.dailyUsd),
    facts: str(r.facts, 3000, ''),
  };
};

export const settingsPatch = z
  .object({
    live: z.boolean(),
    name: z.string().trim().min(2).max(40),
    nameBn: z.string().trim().min(2).max(40),
    guestNudgeAfter: z.number().int().min(1).max(20),
    guestDailyMessages: z.number().int().min(1).max(100),
    userDailyMessages: z.number().int().min(1).max(300),
    dailyUsd: z.number().min(0.1).max(50),
    facts: z.string().max(3000),
  })
  .partial()
  .strict();

// ---------------------------------------------------------------- the catalogue

/** `price` is what the customer pays today; `was` is the list price while a sale runs */
export type CatalogSize = { id: string; size: number; unit: string; price: number; was: number | null; isDefault: boolean };
export type Confidence = 'APPROVED' | 'HIGH' | 'MEDIUM' | 'LOW';
export type CatalogItem = {
  id: string;
  slug: string;
  name: string;
  nameBn: string | null;
  image: string;
  /** approved by the owner (false = his draft or our research, still to be checked by nose) */
  verified: boolean;
  confidence: Confidence;
  kind: string;
  inspiredBy: string | null;
  /** false = our best guess of the original, never to be stated as a fact */
  inspiredBySure: boolean;
  family: FamilyKey;
  accords: { key: AccordKey; strength: number }[];
  notes: { top: string[]; middle: string[]; base: string[] };
  character: { sweetness: number; freshness: number; intensity: number };
  seasons: SeasonKey[];
  time: string;
  occasions: OccasionKey[];
  gender: string;
  /** only when the owner tested our own oil */
  performance: { longevity: string; projection: string; sillage: string } | null;
  sizes: CatalogSize[];
  minPrice: number;
  /** false = pre-order: can be ordered, ships later (utils/availability.ts) */
  inStock: boolean;
  salesCount: number;
};

/** A gift set or package: no scent record of its own, only what is in it. */
export type GiftSet = Pick<CatalogItem, 'id' | 'slug' | 'name' | 'nameBn' | 'image' | 'sizes' | 'minPrice' | 'inStock' | 'salesCount'> & { about: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const strings = (v: unknown, max = 12) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, max) : []);
const scale = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? (v as number) : 3);

/**
 * A scent record (an approved `scentProfile`, or a review's proposal in preview) as catalogue fields.
 * Anything unknown is dropped; no family = not usable (null).
 */
const originalName = (v: unknown) => {
  const name = typeof v === 'string' ? v.trim() : '';
  // research writes a question mark behind an original it is not sure of
  const clean = name.replace(/\s*\?+\s*$/, '').trim();
  return { inspiredBy: clean || null, inspiredBySure: !!clean && clean === name };
};

export const scentFields = (raw: unknown) => {
  if (!isObj(raw) || !has(FAMILIES, raw.family)) return null;
  const accords = (Array.isArray(raw.accords) ? raw.accords : [])
    .filter((a): a is { key: AccordKey; strength: number } => isObj(a) && has(ACCORDS, a.key) && typeof a.strength === 'number')
    .map((a) => ({ key: a.key, strength: Math.max(0, Math.min(100, Math.round(a.strength))) }))
    .slice(0, 10);
  const notes = isObj(raw.notes) ? raw.notes : {};
  const character = isObj(raw.character) ? raw.character : {};
  const identity = isObj(raw.identity) ? raw.identity : raw; // proposals nest identity, profiles do not
  const perf = isObj(raw.performance) ? raw.performance : null;
  return {
    kind: typeof identity.kind === 'string' ? identity.kind : 'OTHER',
    ...originalName(identity.inspiredBy),
    family: raw.family as FamilyKey,
    accords,
    notes: { top: strings(notes.top), middle: strings(notes.middle), base: strings(notes.base) },
    character: { sweetness: scale(character.sweetness), freshness: scale(character.freshness), intensity: scale(character.intensity) },
    seasons: strings(raw.seasons, 4).filter((s): s is SeasonKey => has(SEASONS, s)),
    time: typeof raw.time === 'string' ? raw.time : 'both',
    occasions: strings(raw.occasions, 8).filter((o): o is OccasionKey => has(OCCASIONS, o)),
    gender: typeof raw.gender === 'string' ? raw.gender : 'UNISEX',
    performance:
      perf && typeof perf.longevity === 'string' && typeof perf.projection === 'string' && typeof perf.sillage === 'string'
        ? { longevity: perf.longevity, projection: perf.projection, sillage: perf.sillage }
        : null,
  };
};

type ReviewRow = { status: string; confidence: string; proposal: unknown; draft: unknown };
type ProductRow = { scentProfile: unknown; longevity: string | null; projection: string | null; sillage: string | null };

/**
 * Which scent record the guide uses for a product: the approved one, else the owner's draft, else the
 * research. A rejected review hides the product; "needs work" counts as thin research.
 */
export const chooseScent = (product: ProductRow, review: ReviewRow | undefined) => {
  const approved = scentFields(product.scentProfile);
  if (approved) {
    // the profile only says that our oil was tested; the result itself is in the product's own fields
    const tested = isObj(product.scentProfile) && product.scentProfile.performanceTested === true && product.longevity && product.projection && product.sillage;
    return {
      ...approved,
      verified: true,
      // he may also approve the facts without having smelled our oil: then it is not "checked by nose"
      confidence: (isObj(product.scentProfile) && product.scentProfile.verified === false ? 'HIGH' : 'APPROVED') as Confidence,
      performance: tested ? { longevity: product.longevity!, projection: product.projection!, sillage: product.sillage! } : null,
    };
  }
  if (!review || review.status === 'REJECTED') return null;
  const f = scentFields(review.draft) ?? scentFields(review.proposal);
  if (!f) return null;
  const confidence: Confidence = review.status !== 'NEEDS_WORK' && (review.confidence === 'HIGH' || review.confidence === 'MEDIUM') ? review.confidence : 'LOW';
  return { ...f, verified: false, confidence, performance: null };
};

/** Sizes worth telling the AI about (a litre is a wholesale question). */
const MAX_TOLD_SIZE = 100;
const unitText = (u: string) => (u.toLowerCase() === 'gm' ? 'g' : u.toLowerCase());
const sizesText = (sizes: CatalogSize[]) => {
  const small = sizes.filter((x) => x.size <= MAX_TOLD_SIZE);
  return (small.length ? small : sizes.slice(0, 3))
    .map((x) => `${unitText(x.unit) === 'package' ? 'set' : `${x.size}${unitText(x.unit)}`} ৳${x.price}${x.was ? ` (on sale, was ৳${x.was})` : ''}`)
    .join(', ');
};
const PRE_ORDER_NOTE = 'PRE-ORDER (can be ordered now, ships a few days later: say so)';
const MARK: Record<Confidence, string> = { APPROVED: '[CHECKED]', HIGH: '[NOTES]', MEDIUM: '[NOTES]', LOW: '[ROUGH NOTES]' };
const words = (code: string) => code.toLowerCase().replace(/_/g, ' ');

/** One catalogue entry per product for the AI (cached in the system prompt). */
export const catalogLine = (p: CatalogItem) =>
  [
    `- ${p.slug} | ${p.name}${p.nameBn ? ` (${p.nameBn})` : ''} ${MARK[p.confidence]}`,
    `  ${p.kind === 'INSPIRED' && p.inspiredBy ? (p.inspiredBySure ? `inspired by ${p.inspiredBy}` : `maybe in the style of ${p.inspiredBy} (not sure: do not state it)`) : p.kind.toLowerCase()} | for ${p.gender === 'UNISEX' ? 'everyone' : p.gender === 'MALE' ? 'men' : 'women'} | ${FAMILIES[p.family].en}: ${p.accords.slice(0, 6).map((a) => `${ACCORDS[a.key].en} ${a.strength}`).join(', ') || '-'}`,
    `  notes: ${[p.notes.top.join(', '), p.notes.middle.join(', '), p.notes.base.join(', ')].map((n) => n || '-').join(' / ')}`,
    `  sweet ${p.character.sweetness} fresh ${p.character.freshness} strong ${p.character.intensity} | ${p.seasons.join(', ') || '-'} | ${p.time} | ${p.occasions.join(', ') || '-'}${p.performance ? ` | tested by the shop: lasting ${words(p.performance.longevity)}, projection ${words(p.performance.projection)}, trail ${words(p.performance.sillage)}` : ''}`,
    `  ${sizesText(p.sizes) || 'no size on sale'}${p.inStock ? '' : ` | ${PRE_ORDER_NOTE}`}`,
  ].join('\n');

export const giftLine = (g: GiftSet) =>
  `- ${g.slug} | ${g.name.trim()}${g.nameBn ? ` (${g.nameBn})` : ''} | ${sizesText(g.sizes)}${g.inStock ? '' : ` | ${PRE_ORDER_NOTE}`} | ${g.about}`;

/** A product description as one plain line. */
export const plainText = (html: string | null | undefined, max: number) =>
  (html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The catalogue text is kept in the AI's prompt cache, and any change to it costs a full re-read. So the
 * text stays as it was, and products that changed since (an approval, a price, the stock) follow in a short
 * list that replaces their entries. After many changes, or half a day, a fresh text is made.
 */
export type CatalogBase = { at: number; lines: Map<string, string> };
const BASE_MAX_AGE = 12 * 3600_000;
const BASE_MAX_CHANGES = 12;
export const catalogParts = (base: CatalogBase | null, now: Map<string, string>, at: number): { base: CatalogBase; changes: string } => {
  const fresh = { base: { at, lines: now }, changes: '' };
  if (!base || at - base.at > BASE_MAX_AGE) return fresh;
  const changed = [...now].filter(([slug, line]) => base.lines.get(slug) !== line).map(([, line]) => line);
  const gone = [...base.lines.keys()].filter((slug) => !now.has(slug));
  if (changed.length + gone.length > BASE_MAX_CHANGES) return fresh;
  return {
    base,
    changes: [
      changed.length ? `NEWEST ENTRIES (they replace the catalogue entry with the same slug, or the list with the same name)\n${changed.join('\n')}` : '',
      gone.length ? `NO LONGER OFFERED (never recommend): ${gone.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
};

// ---------------------------------------------------------------- quiz

export const QUIZ_GENDERS = ['MALE', 'FEMALE', 'ANY'] as const;
export const QUIZ_LEVELS = ['new', 'some', 'expert'] as const;

const familyKey = z.enum(Object.keys(FAMILIES) as [FamilyKey, ...FamilyKey[]]);
const occasionKey = z.enum(Object.keys(OCCASIONS) as [OccasionKey, ...OccasionKey[]]);
const seasonKey = z.enum(Object.keys(SEASONS) as [SeasonKey, ...SeasonKey[]]);

export const quizInput = z
  .object({
    forWhom: z.enum(['me', 'gift']).default('me'),
    gender: z.enum(QUIZ_GENDERS).default('ANY'),
    occasions: z.array(occasionKey).max(4).default([]),
    likes: z.array(familyKey).max(4).default([]),
    dislikes: z.array(familyKey).max(4).default([]),
    /** 1 soft .. 5 very strong; null = no preference */
    strength: z.number().int().min(1).max(5).nullable().default(null),
    /** 1 not sweet .. 5 very sweet; null = no preference */
    sweetness: z.number().int().min(1).max(5).nullable().default(null),
    season: seasonKey.nullable().default(null),
    /** most they want to pay for the smallest size; null = any */
    budget: z.number().int().min(50).max(100000).nullable().default(null),
    level: z.enum(QUIZ_LEVELS).default('some'),
    /** a perfume they already love (free text) */
    loves: z.string().trim().max(80).default(''),
  })
  .strict();
export type QuizAnswers = z.infer<typeof quizInput>;

export type Reason = { en: string; bn: string };
/** "in summer" etc. in Bangla, for the reason lines */
const SEASON_BN_IN: Partial<Record<SeasonKey, string>> = { summer: 'গরমে', monsoon: 'বর্ষায়', winter: 'শীতে' };
export type Scored = { item: CatalogItem; score: number; reasons: Reason[] };

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** "Hawas Ice" matches "Rasasi Hawas Ice (2022)": every word of the shorter one is in the longer one. */
export const lovesMatch = (loves: string, inspiredBy: string | null, name: string) => {
  const want = plain(loves).split(' ').filter((w) => w.length > 1);
  if (want.length === 0) return false;
  return [inspiredBy ?? '', name].some((t) => {
    const words = new Set(plain(t).split(' '));
    return want.every((w) => words.has(w));
  });
};

/**
 * Fixed matching rules (no AI): how well one product fits the answers. Higher is better; a product
 * that breaks a hard wish (wrong gender, a disliked main family, over budget) gets -1. A pre-order can
 * still be suggested, but an equally good perfume that ships today comes first.
 */
export const scoreItem = (p: CatalogItem, a: QuizAnswers): Scored => {
  const reasons: Reason[] = [];
  const out = { item: p, score: -1, reasons };
  if (p.sizes.length === 0) return out;
  if (a.gender === 'MALE' && p.gender === 'FEMALE') return out;
  if (a.gender === 'FEMALE' && p.gender === 'MALE') return out;
  if (a.dislikes.includes(p.family)) return out;
  if (a.budget !== null && p.minPrice > a.budget) return out;

  let score = p.inStock ? 10 : 5;
  if (a.loves && lovesMatch(a.loves, p.inspiredBy, p.name)) {
    score += p.inspiredBySure || !p.inspiredBy ? 60 : 30;
    if (p.inspiredBy && p.inspiredBySure) reasons.push({ en: `Inspired by ${p.inspiredBy}, the one you love`, bn: `আপনার পছন্দের ${p.inspiredBy} থেকে অনুপ্রাণিত` });
    else reasons.push({ en: 'Close to the one you love', bn: 'আপনার পছন্দেরটির কাছাকাছি' });
  }

  // families the product leans on (main family counts most), against the likes
  const fams = new Map<FamilyKey, number>();
  fams.set(p.family, 100);
  for (const ac of p.accords) {
    const f = ACCORDS[ac.key].family as FamilyKey;
    fams.set(f, Math.max(fams.get(f) ?? 0, ac.strength));
  }
  const liked = a.likes.filter((f) => (fams.get(f) ?? 0) >= 45);
  if (liked.length) {
    score += liked.reduce((s, f) => s + (fams.get(f) ?? 0) / 4, 0);
    reasons.push({ en: liked.map((f) => FAMILIES[f].en).join(' + '), bn: liked.map((f) => FAMILIES[f].bn).join(' + ') });
  } else if (a.likes.length) {
    score -= 15;
  }
  // a disliked family strong in the accords (not the main one) still counts against it
  for (const f of a.dislikes) if ((fams.get(f) ?? 0) >= 60) score -= 20;

  const occ = a.occasions.filter((o) => p.occasions.includes(o));
  if (occ.length) {
    score += occ.length * 8;
    reasons.push({ en: `Good for ${occ.map((o) => OCCASIONS[o].en.toLowerCase()).join(', ')}`, bn: `মানাবে: ${occ.map((o) => OCCASIONS[o].bn).join(', ')}` });
  } else if (a.occasions.length) {
    score -= 6;
  }

  if (a.strength !== null) {
    const d = Math.abs(p.character.intensity - a.strength);
    score += d === 0 ? 10 : d === 1 ? 4 : -8 * (d - 1);
  }
  if (a.sweetness !== null) {
    const d = Math.abs(p.character.sweetness - a.sweetness);
    score += d === 0 ? 8 : d === 1 ? 3 : -6 * (d - 1);
  }
  if (a.season) {
    if (p.seasons.includes(a.season) || p.seasons.includes('all')) {
      // made for that season beats "any season"
      score += p.seasons.includes(a.season) && a.season !== 'all' ? 8 : 4;
      if (a.season !== 'all') reasons.push({ en: `Suits ${a.season === 'monsoon' ? 'the rainy season' : a.season}`, bn: `${SEASON_BN_IN[a.season] ?? SEASONS[a.season]} বেশি মানায়` });
    } else score -= 5;
  }
  if (a.gender !== 'ANY' && p.gender === a.gender) score += 3;
  // beginners: easy, friendly scents first (not the strongest or the most unusual)
  if (a.level === 'new' && p.character.intensity >= 5) score -= 6;
  // a little weight for what sells and for checked data
  score += Math.min(6, Math.log2(1 + p.salesCount));
  score += { APPROVED: 3, HIGH: 2, MEDIUM: 0, LOW: -3 }[p.confidence];

  out.score = Math.round(score * 10) / 10;
  return out;
};

/**
 * The best `n` products, not all from the same main family when the answers allow it (the second and
 * third pick prefer a different family unless the visitor asked for one family only).
 */
export const rankPicks = (items: CatalogItem[], a: QuizAnswers, n = 3): Scored[] => {
  const scored = items.map((p) => scoreItem(p, a)).filter((s) => s.score >= 0).sort((x, y) => y.score - x.score || y.item.salesCount - x.item.salesCount);
  if (a.likes.length === 1) return scored.slice(0, n);
  const picks: Scored[] = [];
  const used = new Set<string>();
  for (const s of scored) {
    if (picks.length >= n) break;
    const top = picks[0]?.score ?? s.score;
    // take a same-family one only if nothing else is close
    if (used.has(s.item.family) && s.score < top - 25) continue;
    if (used.has(s.item.family) && scored.some((o) => !used.has(o.item.family) && !picks.includes(o) && o.score >= s.score - 8)) continue;
    picks.push(s);
    used.add(s.item.family);
  }
  for (const s of scored) if (picks.length < n && !picks.includes(s)) picks.push(s);
  return picks.slice(0, n);
};

/** The quiz answers in words, for the AI. */
export const quizText = (a: QuizAnswers) =>
  [
    `for ${a.forWhom === 'gift' ? 'a gift' : 'themselves'}`,
    a.gender !== 'ANY' ? `scent for ${a.gender.toLowerCase()}` : '',
    a.occasions.length ? `occasions: ${a.occasions.map((o) => OCCASIONS[o].en).join(', ')}` : '',
    a.likes.length ? `likes: ${a.likes.map((f) => FAMILIES[f].en).join(', ')}` : '',
    a.dislikes.length ? `dislikes: ${a.dislikes.map((f) => FAMILIES[f].en).join(', ')}` : '',
    a.strength !== null ? `strength wanted ${a.strength}/5` : '',
    a.sweetness !== null ? `sweetness wanted ${a.sweetness}/5` : '',
    a.season ? `season: ${a.season}` : '',
    a.budget !== null ? `budget up to ৳${a.budget} for the smallest size` : '',
    `experience: ${a.level}`,
    a.loves ? `already loves: ${a.loves}` : '',
  ]
    .filter(Boolean)
    .join('; ');

// ---------------------------------------------------------------- chat

export const CHAT_LIMITS = {
  maxText: 800,
  historyMessages: 12,
  /** thinking counts too */
  maxTokens: 4000,
  /** most product cards one answer may show */
  maxPicks: 4,
} as const;

export const visitorId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, 'a visitor id');
const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'a record id');

export const chatInput = z
  .object({
    visitorId,
    chatId: objectId.optional(),
    text: z.string().trim().min(1, 'Type a question').max(CHAT_LIMITS.maxText, `At most ${CHAT_LIMITS.maxText} characters`),
    lang: z.enum(['en', 'bn']).default('en'),
    quiz: quizInput.optional(),
    /** the product page the chat was opened from */
    product: z.string().trim().max(120).optional(),
    page: z.string().trim().max(120).optional(),
    /** what is in their cart now, so the guide can advise on it */
    cart: z.object({ slugs: z.array(z.string().trim().max(120)).max(20), total: z.number().min(0).max(10_000_000) }).strict().optional(),
  })
  .strict();

/** What a visitor did with a recommendation (for the owner's "did it sell" figures). */
export const trackInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open'), visitorId, chatId: objectId, slug: z.string().trim().min(1).max(120) }).strict(),
  z.object({ kind: z.literal('cart'), visitorId, chatId: objectId, slug: z.string().trim().min(1).max(120) }).strict(),
  z.object({ kind: z.literal('order'), visitorId, orderId: objectId }).strict(),
]);

export const feedbackInput = z
  .object({
    visitorId,
    rating: z.union([z.literal(1), z.literal(-1)]).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/**
 * What a visitor may do now. Guests get a few answers, then a friendly invitation to make an account,
 * then (at the daily limit) must sign in to go on. Signed-in customers have a higher daily limit.
 */
export const gate = (s: ConsultantSettings, signedIn: boolean, answersToday: number, nudgedBefore: boolean) => {
  const max = signedIn ? s.userDailyMessages : s.guestDailyMessages;
  if (answersToday >= max) return { allowed: false, mustSignIn: !signedIn, nudge: false };
  const nudge = !signedIn && !nudgedBefore && answersToday + 1 >= s.guestNudgeAfter;
  return { allowed: true, mustSignIn: false, nudge };
};

const CONTROL = /^\s*\**(PICKS|BLOGS|ASK)\**\s*:\**\s*(.*)$/i;

/**
 * Splits the AI's answer into the words for the visitor and the PICKS / BLOGS / ASK lines. Only slugs that
 * are really in the catalogue (or the blog list) are kept: a made-up product can never be shown.
 */
export const parseAnswer = (raw: string, knownProducts: Set<string>, knownBlogs: Set<string>) => {
  const picks: string[] = [];
  const sizes: number[] = [];
  const blogs: string[] = [];
  const asks: string[] = [];
  const keep: string[] = [];
  for (const line of raw.split('\n')) {
    const m = line.match(CONTROL);
    if (!m) {
      keep.push(line);
      continue;
    }
    const what = m[1].toUpperCase();
    if (what === 'ASK') {
      for (const a of m[2].split('|').map((x) => x.replace(/^["'“\s]+|["'”\s]+$/g, ''))) if (a && a.length <= 60 && !asks.includes(a)) asks.push(a);
      continue;
    }
    const list = what === 'PICKS' ? picks : blogs;
    const known = what === 'PICKS' ? knownProducts : knownBlogs;
    const slugs = m[2].split(/[,\s]+/).map((x) => x.trim().replace(/^slug=/, '')).filter(Boolean);
    for (const raw of slugs) {
      // a pick may name the size it recommends: "hawas-ice:3"
      const [x, size] = raw.split(':');
      if (!known.has(x) || list.includes(x)) continue;
      list.push(x);
      if (list === picks) sizes.push(parseFloat(size ?? '') || 0);
    }
  }
  const text = keep.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text, picks: picks.slice(0, CHAT_LIMITS.maxPicks), pickSizes: sizes.slice(0, CHAT_LIMITS.maxPicks), blogs: blogs.slice(0, 2), asks: asks.slice(0, 3) };
};

/** The part of a half-written answer the visitor may already see (never a PICKS / BLOGS / ASK line). */
export const visibleSoFar = (raw: string) => {
  const lines = raw.split('\n');
  const stop = lines.findIndex((line) => CONTROL.test(line));
  if (stop >= 0) return lines.slice(0, stop).join('\n').trimEnd();
  // the last line may still turn into one of those
  const last = lines[lines.length - 1].trim().replace(/\*/g, '').toUpperCase();
  const maybe = last === '' || ['PICKS:', 'BLOGS:', 'ASK:'].some((w) => w.startsWith(last.replace(/\s+/g, '')));
  return (maybe ? lines.slice(0, -1) : lines).join('\n').trimEnd();
};

/** What the guide remembers of someone who comes back (consultant.memory.ts). */
export type Remembered = {
  name: string | null;
  orders: { invoice: string; when: string; status: string; items: string[] }[];
  saved: string[];
  talks: { when: string; asked: string[]; shown: string[]; disliked: string[] }[];
};

const TITLES = new Set(['md', 'mohammad', 'mohammed', 'muhammad', 'mohd', 'mst', 'mrs', 'mr', 'ms', 'dr', 'engr', 'sheikh', 'মোঃ', 'মো', 'মোছাঃ', 'মোহাম্মদ', 'মুহাম্মদ']);

/** The word to call an account's owner by, or null when the name does not look like one. */
export const firstName = (full: string | null | undefined) => {
  const words = (full ?? '').trim().split(/\s+/).map((w) => w.replace(/[.,]+$/, '')).filter(Boolean);
  const w = words.find((x, i) => !TITLES.has(x.toLowerCase()) || i === words.length - 1);
  return w && w.length >= 2 && w.length <= 20 && /^[\p{L}\p{M}'-]+$/u.test(w) ? w : null;
};

export const sizeText = (size: number | null | undefined, unit: string | null | undefined) => (size ? `${size} ${(unit ?? 'ml').toLowerCase()}` : '');

/** Bangladeshi mobile numbers and emails become placeholders before saving or sending to the AI. */
export const maskPrivate = (text: string) =>
  text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/(?<![\d+])(?:(?:\+?88|0088)[\s-]*)?0?1[3-9](?:[\s-]*\d){8}(?!\d)/g, '[phone number]');
