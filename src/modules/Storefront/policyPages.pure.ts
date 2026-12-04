// Policy pages (shipping, exchange, refund, privacy, terms) edited by the Super Admin.
// Pure rules, no database: what a save may contain, the version history, and the checks that
// warn when a page stops matching what checkout and the AI helpers tell customers.
import { FREE_SHIPPING_MIN, SHIPPING_INSIDE_DHAKA, SHIPPING_OUTSIDE_DHAKA } from '../Order/orderPricing';
import { checkPolicyText } from './policyText';
import { POLICY_DEFAULTS, type PolicyContent, type PolicySlug } from './policyPages.defaults';

export const POLICY_LANGS = ['en', 'bn'] as const;
export type PolicyLang = (typeof POLICY_LANGS)[number];
export const isPolicyLang = (v: unknown): v is PolicyLang => v === 'en' || v === 'bn';

/** Versions kept per language besides the current one (for "restore"). */
export const HISTORY_LIMIT = 10;

export const POLICY_LIMITS = { title: 120, seoTitle: 70, seoDescription: 200, badge: 40 } as const;

export type PolicyVersion = PolicyContent & {
  savedAt: string;
  savedById: string | null;
  savedByName: string;
};

/** What is stored in `storefront_settings.data` under the key `policy-page:<slug>`. */
export type PolicyDoc = {
  en: PolicyVersion | null;
  bn: PolicyVersion | null;
  history: { en: PolicyVersion[]; bn: PolicyVersion[] };
};

export const policyKey = (slug: PolicySlug) => `policy-page:${slug}`;

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** One line of plain text: no tags, no control characters, single spaces. */
const line = (v: unknown, max: number): string =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** A real calendar day written YYYY-MM-DD (2026-02-30 is refused). */
const isDate = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** What the admin sent → content that is safe to store, or the list of what must be fixed. */
export const cleanPolicyContent = (input: unknown): { content: PolicyContent; problems: string[] } => {
  const raw = record(input);
  const problems: string[] = [];
  const title = line(raw.title, POLICY_LIMITS.title);
  if (!title) problems.push('The page heading is empty.');
  const seoTitle = line(raw.seoTitle, POLICY_LIMITS.seoTitle) || title.slice(0, POLICY_LIMITS.seoTitle);
  const seoDescription = line(raw.seoDescription, POLICY_LIMITS.seoDescription);
  if (!seoDescription) problems.push('The Google description is empty.');
  const badge = line(raw.badge, POLICY_LIMITS.badge);
  const lastUpdated = line(raw.lastUpdated, 40);
  if (lastUpdated && !isDate(lastUpdated)) problems.push('The "last updated" date must be a real date (YYYY-MM-DD) or empty.');
  const { body, problems: bodyProblems } = checkPolicyText(raw.body);
  problems.push(...bodyProblems);
  return { content: { title, seoTitle, seoDescription, badge, lastUpdated, body }, problems };
};

const asVersion = (v: unknown): PolicyVersion | null => {
  const r = record(v);
  if (typeof r.body !== 'string' || typeof r.title !== 'string') return null;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  return {
    title: s('title'),
    seoTitle: s('seoTitle'),
    seoDescription: s('seoDescription'),
    badge: s('badge'),
    lastUpdated: s('lastUpdated'),
    body: s('body'),
    savedAt: s('savedAt'),
    savedById: typeof r.savedById === 'string' ? r.savedById : null,
    savedByName: s('savedByName'),
  };
};

/** Whatever is stored (or nothing) → a complete document. */
export const readPolicyDoc = (stored: unknown): PolicyDoc => {
  const r = record(stored);
  const h = record(r.history);
  const list = (v: unknown) => (Array.isArray(v) ? v.map(asVersion).filter((x): x is PolicyVersion => !!x).slice(0, HISTORY_LIMIT) : []);
  return { en: asVersion(r.en), bn: asVersion(r.bn), history: { en: list(h.en), bn: list(h.bn) } };
};

/** Save `next` as the current version of `lang` (or remove it with null); the old one goes to the history. */
export const withVersion = (doc: PolicyDoc, lang: PolicyLang, next: PolicyVersion | null): PolicyDoc => {
  const prev = doc[lang];
  const history = prev ? [prev, ...doc.history[lang]].slice(0, HISTORY_LIMIT) : doc.history[lang];
  return { ...doc, [lang]: next, history: { ...doc.history, [lang]: history } };
};

/** Same words, headings and dates? (Saving the same text again adds nothing to the history.) */
export const sameContent = (a: PolicyContent | null, b: PolicyContent | null): boolean =>
  !!a && !!b && (['title', 'seoTitle', 'seoDescription', 'badge', 'lastUpdated', 'body'] as const).every((k) => a[k] === b[k]);

/**
 * What the shop shows for a page in a language: the saved version, else (Bangla) the English one,
 * else the built-in text. `translated` = a Bangla version of its own exists.
 */
export const publicPolicy = (slug: PolicySlug, lang: PolicyLang, doc: PolicyDoc | null) => {
  const own = doc?.[lang] ?? null;
  const english = doc?.en ?? null;
  const shown = own ?? english;
  const content: PolicyContent = shown
    ? { title: shown.title, seoTitle: shown.seoTitle, seoDescription: shown.seoDescription, badge: shown.badge, lastUpdated: shown.lastUpdated, body: shown.body }
    : POLICY_DEFAULTS[slug];
  return {
    slug,
    lang: own ? lang : 'en',
    translated: !!doc?.bn,
    source: shown ? ('saved' as const) : ('built-in' as const),
    updatedAt: shown?.savedAt || null,
    content,
  };
};

// ---------- keeping the facts in step ----------

/** Other places that state the same facts; shown in the admin next to the editor. */
export const FACT_PLACES: Partial<Record<PolicySlug, string[]>> = {
  'shipping-policy': [
    `Checkout charges (backend orderPricing.ts): ৳${SHIPPING_INSIDE_DHAKA} inside Dhaka, ৳${SHIPPING_OUTSIDE_DHAKA} outside, free from ৳${FREE_SHIPPING_MIN}. Editing this page does not change what customers pay: that needs a code change.`,
    'Shop announcement bar (Website → Homepage): "Free shipping on orders over ৳1000".',
    'Shop words (storefront en.ts / bn.ts): product page and cart delivery lines (৳60 / ৳120), "Free delivery on orders of ৳1,000 or more" on the home and product pages.',
    'The scent guide chat and the AI inbox drafts quote the same charges and times (within 1 day in Dhaka, 1–2 days outside).',
  ],
  'exchange-policy': [
    'Refund policy page: the same 7-day window and 48-hour notice.',
    'Shop words (storefront en.ts / bn.ts): "Exchange within 7 days" badges, and the product page promise "notify us within 7 days" for a broken, leaked or wrong perfume.',
    'The scent guide chat: broken, leaked or wrong perfume → tell the shop within 7 days.',
  ],
  'refund-policy': [
    'Exchange policy page: the same 7-day window and 48-hour notice.',
    'Shop words (storefront en.ts / bn.ts): "Exchange within 7 days" badges and the product page promise.',
    'The scent guide chat: broken, leaked or wrong perfume → tell the shop within 7 days.',
  ],
};

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const asciiDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
const hasAmount = (text: string, n: number) => new RegExp(`(^|[^0-9,])${n.toLocaleString('en-US').replace(',', ',?')}(?![0-9])`).test(text);

/**
 * Warnings (never blocks): the page no longer states a fact that checkout or the AI helpers still use.
 * The owner may be changing the policy on purpose, so the save goes through and the admin shows
 * what else needs changing.
 */
export const factWarnings = (slug: PolicySlug, body: string): string[] => {
  const text = asciiDigits(body);
  const out: string[] = [];
  if (slug === 'shipping-policy') {
    const missing = [SHIPPING_INSIDE_DHAKA, SHIPPING_OUTSIDE_DHAKA, FREE_SHIPPING_MIN].filter((n) => !hasAmount(text, n));
    if (missing.length)
      out.push(
        `The page no longer mentions ${missing.map((n) => `৳${n.toLocaleString('en-US')}`).join(', ')}. Checkout still charges ৳${SHIPPING_INSIDE_DHAKA} inside Dhaka, ৳${SHIPPING_OUTSIDE_DHAKA} outside and is free from ৳${FREE_SHIPPING_MIN}; ask for a code change if the charges really changed.`
      );
  }
  if (slug === 'exchange-policy' || slug === 'refund-policy') {
    if (!/(^|[^0-9])7(?![0-9])/.test(text))
      out.push('The page no longer mentions the 7-day window. The other policy page and the scent guide chat still say 7 days.');
  }
  return out;
};
