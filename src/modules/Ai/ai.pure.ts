// Rules for the AI worker's briefings that need no database (tested in tests/aiWorker.test.ts).
import crypto from 'crypto';
import { z } from 'zod';

/** sha256 of the worker's key, as stored in AI_SERVICE_KEY_SHA256 (the key itself is never stored here). */
export const hashAiKey = (key: string) => crypto.createHash('sha256').update(key, 'utf8').digest('hex');

/** Does the key sent by the worker match the stored hash? Constant-time; false when nothing is configured. */
export const aiKeyMatches = (sent: string | undefined, storedHash: string | undefined): boolean => {
  if (!sent || !storedHash || !/^[0-9a-f]{64}$/i.test(storedHash)) return false;
  const a = Buffer.from(hashAiKey(sent), 'hex');
  const b = Buffer.from(storedHash.toLowerCase(), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const BN_DIGITS: Record<string, string> = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
const toAsciiDigits = (s: string) => s.replace(/[০-৯]/g, (d) => BN_DIGITS[d] ?? d);

const CURRENCY = /৳|\$|€|£|₹|টাকা|ডলার|\/-|\/=|\b(?:tk|taka|bdt|usd|dollars?|rupees?)\b/i;
const PRICE_TAG = /(?:price|দাম|মূল্য|rate|only|মাত্র)\s*[:=\-–]?\s*\d[\d,]{1,6}(?!\s*(?:ml|মিলি|gm|g\b|%))/i;
const DISCOUNT = /\bdiscount\b|ডিসকাউন্ট|%\s*off\b/i;

/** No Page post may state a price: a reason when the text does, null when it is clean. Links are ignored. */
export const priceProblem = (text: string): string | null => {
  const t = toAsciiDigits(text).replace(/https?:\/\/\S+/g, ' ');
  const m = t.match(CURRENCY) || t.match(PRICE_TAG) || t.match(DISCOUNT);
  return m ? `the post states a price or discount ("${m[0].trim()}"); prices are only on the website and in the inbox` : null;
};

/** Links in a Page post may only point to the shop. */
export const linkProblem = (text: string): string | null => {
  for (const url of text.match(/https?:\/\/[^\s)]+/g) ?? []) {
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return `the post has a broken link (${url})`;
    }
    if (host !== 'khushbuwaala.com' && host !== 'www.khushbuwaala.com') return `the post links outside the shop (${host})`;
  }
  return null;
};

/** The picture must be on the shop's own Cloudinary account. */
export const imageProblem = (url: string | null | undefined, cloudName: string | undefined): string | null => {
  if (!url) return 'the post has no picture';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'the picture link is not a web address';
  }
  if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com') return 'the picture is not on the shop\'s Cloudinary';
  if (cloudName && !u.pathname.startsWith(`/${cloudName}/`)) return 'the picture is not on the shop\'s own Cloudinary account';
  return null;
};

/** Every reason the caption and picture cannot be published (empty when they can). */
export const postProblems = (caption: string, imageUrl: string | null | undefined, cloudName: string | undefined): string[] => {
  const out: string[] = [];
  if (!caption.trim()) out.push('the caption is empty');
  if (caption.length > 3000) out.push('the caption is longer than 3000 characters');
  for (const p of [priceProblem(caption), linkProblem(caption), imageProblem(imageUrl, cloudName)]) if (p) out.push(p);
  return out;
};

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');

/** What the worker sends. Text is bounded so a broken run cannot fill the database. */
export const briefingPayload = z.object({
  day: ymd,
  dataDay: ymd,
  headline: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(4000),
  decisions: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        why: z.string().trim().max(1000).default(''),
        metric: z.string().trim().max(120).default(''),
        expect: z.string().trim().max(300).default(''),
      }),
    )
    .max(5),
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        detail: z.string().trim().max(1500).default(''),
        area: z.enum(['sales', 'ads', 'stock', 'page', 'courier', 'expenses', 'other']).default('other'),
        priority: z.number().int().min(1).max(3).default(2),
      }),
    )
    .max(10),
  figures: z.record(z.string(), z.unknown()).default({}),
  pagePost: z
    .object({
      product: z.string().trim().max(200).default(''),
      caption: z.string().max(3000),
      imageUrl: z.string().url().nullable().default(null),
      heldReason: z.string().trim().max(500).nullable().default(null),
    })
    .nullable()
    .default(null),
  model: z.string().max(100).optional(),
  costUsd: z.number().min(0).max(1000).optional(),
});
export type BriefingPayload = z.infer<typeof briefingPayload>;

/** Dhaka calendar day (YYYY-MM-DD) for an instant. */
export const dhakaYmd = (d: Date) => new Date(d.getTime() + 6 * 3600 * 1000).toISOString().slice(0, 10);

/** The Dhaka day `n` days before `day` (YYYY-MM-DD). */
export const ymdMinus = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
