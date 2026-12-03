// Competitor radar (Phase 3 stage 7): the competitor list the Super Admin keeps, and what the AI worker may send back.
// The worker reads competitors' public websites (robots.txt respected) and public Instagram business profiles through
// Meta's own API; it never logs in, never scrapes Facebook, Instagram or the Ad Library website. Pure helpers, no I/O.
import { z } from 'zod';
import { isFriday } from './ai.weekly.pure';
import { ymdMinus } from './ai.pure';

export const MAX_COMPETITORS = 15;
export const COMPETITOR_KINDS = ['RETAIL', 'WHOLESALE', 'BOTH'] as const;
export const RADAR_MOVE_KINDS = ['AD_HOOK', 'BUNDLE', 'CONTENT', 'STOCK', 'PRICE', 'OTHER'] as const;
export const RADAR_MOVE_STATUSES = ['OPEN', 'DONE', 'SKIPPED'] as const;
export type RadarMoveStatus = (typeof RADAR_MOVE_STATUSES)[number];

const OWN_HOSTS = ['khushbuwaala.com'];

// ---------------------------------------------------------------- competitor fields

/** "@shop", "shop" or an instagram.com link -> "shop". Null when it cannot be an Instagram username. */
export const normInstagram = (raw: string): string | null => {
  let v = raw.trim();
  const m = v.match(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([^/?#]+)/i);
  if (m) v = m[1];
  v = v.replace(/^@/, '').toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(v) && !/^\.|\.$|\.\./.test(v) ? v : null;
};

const isIpLiteral = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');

/** A shop's website as the address of its home page (https://shop.com). The worker visits it from the server, so
 *  addresses that point inside a network (localhost, IP numbers, .local) are refused; so is our own shop. */
export const normWebsite = (raw: string): string | null => {
  let v = raw.trim();
  if (!v) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || (u.port && u.port !== '80' && u.port !== '443')) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (isIpLiteral(host) || !host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) return null;
  if (OWN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null;
  return `${u.protocol}//${host}`;
};

/** A Facebook Page id is digits only (Page settings > About, or the Ad Library's "view_all_page_id"). */
export const normPageId = (raw: string): string | null => {
  const v = raw.trim();
  return /^\d{5,20}$/.test(v) ? v : null;
};

/** A link to the shop's Facebook Page (shown as a link, never visited by the worker). */
export const normFacebookUrl = (raw: string): string | null => {
  const v = raw.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    const host = u.hostname.toLowerCase();
    if (!['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com'].includes(host)) return null;
    return `https://www.facebook.com${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return null;
  }
};

/** The Meta Ad Library page that lists a competitor's ads in Bangladesh: by Page id when we have it, else a search
 *  by name. Opened by a person; the worker never reads it. */
export const adLibraryUrl = (c: { name: string; facebookPageId?: string | null }) => {
  const base = 'https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=BD&media_type=all';
  return c.facebookPageId
    ? `${base}&view_all_page_id=${c.facebookPageId}`
    : `${base}&q=${encodeURIComponent(c.name)}&search_type=keyword_unordered`;
};

const optional = (norm: (v: string) => string | null, message: string) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      if (v === null || !v.trim()) return null;
      const n = norm(v);
      if (!n) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return n;
    });

const competitorFields = {
  name: z.string().trim().min(1, 'Give the shop a name').max(80),
  kind: z.enum(COMPETITOR_KINDS),
  website: optional(normWebsite, 'Website: give the shop\'s web address, like https://shop.com (not an IP number, not our own shop)'),
  instagram: optional(normInstagram, 'Instagram: give the username, like @shopname, or the profile link'),
  facebookPageId: optional(normPageId, 'Facebook Page id: digits only'),
  facebookUrl: optional(normFacebookUrl, 'Facebook: give the Page link, like https://www.facebook.com/shopname'),
  notes: z.string().trim().max(2000).nullable().optional(),
  active: z.boolean().optional(),
};

export const competitorCreate = z.object(competitorFields).strict();
export const competitorUpdate = z
  .object({ ...competitorFields, name: competitorFields.name.optional(), kind: competitorFields.kind.optional() })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to change' });
export type CompetitorCreate = z.infer<typeof competitorCreate>;
export type CompetitorUpdate = z.infer<typeof competitorUpdate>;

export const nameKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ---------------------------------------------------------------- the nightly report

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');

export const radarPayload = z.object({
  day: ymd,
  headline: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(3000),
  moves: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        why: z.string().trim().max(1500).default(''),
        steps: z.string().trim().max(800).default(''),
        kind: z.enum(RADAR_MOVE_KINDS).default('OTHER'),
        competitor: z.string().trim().max(80).nullable().default(null),
      }),
    )
    .max(4)
    .default([]),
  // what the worker found, already formatted: competitors and their sources, changes, price checks (shown as given)
  facts: z.record(z.string(), z.unknown()).default({}),
  model: z.string().max(100).nullable().optional(),
  costUsd: z.number().min(0).max(1000).nullable().optional(),
});
export type RadarPayload = z.infer<typeof radarPayload>;
export type StoredRadarMove = RadarPayload['moves'][number] & {
  status: RadarMoveStatus;
  note: string | null;
  doneAt: string | null;
  doneByName: string | null;
};

/** A re-run of the same night replaces the moves but keeps what someone already did with a move of the same title. */
export const mergeRadarMoves = (fresh: RadarPayload['moves'], old: unknown): StoredRadarMove[] => {
  const before = new Map<string, StoredRadarMove>();
  for (const m of Array.isArray(old) ? (old as StoredRadarMove[]) : []) if (m && typeof m.title === 'string') before.set(nameKey(m.title), m);
  return fresh.map((m) => {
    const o = before.get(nameKey(m.title));
    return o && o.status !== 'OPEN'
      ? { ...m, status: o.status, note: o.note ?? null, doneAt: o.doneAt ?? null, doneByName: o.doneByName ?? null }
      : { ...m, status: 'OPEN', note: null, doneAt: null, doneByName: null };
  });
};

/** The radar night that belongs to a business week: any night from the week's Saturday to the Saturday after it
 *  (the weekly review runs on that Saturday afternoon, after the night's radar). */
export const radarWindow = (weekEnd: string) => {
  if (!isFriday(weekEnd)) throw new Error('weekEnd must be a Friday');
  return { from: ymdMinus(weekEnd, 6), to: ymdMinus(weekEnd, -1) };
};
