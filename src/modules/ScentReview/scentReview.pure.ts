// Scent review: pure rules (no database). Tested in tests/scentReview.test.ts.
//
// Research proposes each product's scent facts (identity, accords, notes, seasons, ...); the
// Super Admin checks them, edits what is wrong, and approves. An approved decision is written to
// the product in two forms:
// - the old fields the shop search already reads (accords strongest first, perfumeNotes, bestFor),
//   written only with words from the fixed list in scentReview.vocab.ts;
// - `scentProfile`, the full structured record (for the "verified" mark and the shop assistant).
// Longevity, projection and sillage are written only when the owner tested our own oil.

import { ACCORDS, FAMILIES, OCCASIONS, SEASONS, TIMES, type AccordKey, type FamilyKey, type OccasionKey, type SeasonKey, type TimeKey } from './scentReview.vocab';

export const REVIEW_STATUSES = ['PENDING', 'NEEDS_WORK', 'APPROVED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const KINDS = ['INSPIRED', 'ARABIAN', 'LOCAL', 'NATURAL', 'BRAND', 'GIFT', 'OTHER'] as const;
export type Kind = (typeof KINDS)[number];

export const GENDERS = ['MALE', 'FEMALE', 'UNISEX'] as const;
export type Gender = (typeof GENDERS)[number];

// The product's stored codes (Discovery maps them to plain labels).
export const LONGEVITY_CODES = ['WEAK', 'MODERATE', 'LONG_LASTING', 'ETERNAL'] as const;
export const PROJECTION_CODES = ['CLOSE', 'MODERATE', 'STRONG', 'NUCLEAR'] as const;
export const SILLAGE_CODES = ['SOFT', 'MODERATE', 'HEAVY', 'ENORMOUS'] as const;

export type ScentDecision = {
  identity: { kind: Kind; inspiredBy: string | null; maker: string | null };
  family: FamilyKey;
  accords: { key: AccordKey; strength: number }[];
  notes: { top: string[]; middle: string[]; base: string[] };
  character: { sweetness: number; freshness: number; intensity: number };
  seasons: SeasonKey[];
  time: TimeKey;
  occasions: OccasionKey[];
  gender: Gender;
  /** Only when the owner tested our own oil; otherwise null and the product keeps its values */
  performance: { longevity: string; projection: string; sillage: string } | null;
  /** The owner smelled our oil and it matches this description */
  ownOilMatches: boolean;
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const oneOf = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);

/** A note name: trimmed, one space, no list punctuation, at most 40 characters */
export const cleanNote = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').replace(/^[\s,;.\-]+|[\s,;.]+$/g, '').trim();
  if (!s || s.length > 40 || /[<>{}]/.test(s)) return null;
  return s;
};

const scale = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? (v as number) : null);

/**
 * Checks a decision as typed in the admin. Returns the cleaned decision or the problems, in plain
 * words. Nothing is guessed: an unknown word is a problem, not dropped silently.
 */
export const checkDecision = (input: unknown): { decision: ScentDecision | null; problems: string[] } => {
  const p: string[] = [];
  if (!isObj(input)) return { decision: null, problems: ['Nothing to approve.'] };
  const d = input;

  const id = isObj(d.identity) ? d.identity : {};
  if (!oneOf(KINDS, id.kind)) p.push('Choose what kind of product this is.');
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const inspiredBy = text(id.inspiredBy, 120);
  const maker = text(id.maker, 80);
  if (id.kind === 'INSPIRED' && !inspiredBy) p.push('An inspired oil needs the name of the original perfume.');

  if (!has(FAMILIES, d.family)) p.push('Choose the main scent family.');

  const accords: { key: AccordKey; strength: number }[] = [];
  if (!Array.isArray(d.accords) || d.accords.length === 0) p.push('Add at least one accord.');
  else {
    for (const a of d.accords) {
      if (!isObj(a) || !has(ACCORDS, a.key)) { p.push(`"${isObj(a) ? String(a.key) : String(a)}" is not in the scent word list.`); continue; }
      const strength = Math.round(Number(a.strength));
      if (!Number.isFinite(strength) || strength < 1 || strength > 100) { p.push(`Strength of ${ACCORDS[a.key].en} must be 1 to 100.`); continue; }
      if (accords.some((x) => x.key === a.key)) { p.push(`${ACCORDS[a.key].en} is listed twice.`); continue; }
      accords.push({ key: a.key, strength });
    }
    if (accords.length > 10) p.push('At most 10 accords.');
  }
  accords.sort((a, b) => b.strength - a.strength);

  const n = isObj(d.notes) ? d.notes : {};
  const layer = (name: string, v: unknown) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) { p.push(`${name} notes must be a list.`); return []; }
    const out: string[] = [];
    for (const x of v) {
      const c = cleanNote(x);
      if (!c) { p.push(`${name} note "${String(x).slice(0, 50)}" is not a clean note name.`); continue; }
      if (!out.some((o) => o.toLowerCase() === c.toLowerCase())) out.push(c);
    }
    if (out.length > 15) p.push(`At most 15 ${name.toLowerCase()} notes.`);
    return out;
  };
  const notes = { top: layer('Top', n.top), middle: layer('Middle', n.middle), base: layer('Base', n.base) };
  if (!notes.top.length && !notes.middle.length && !notes.base.length) p.push('Add the notes (at least one).');

  const c = isObj(d.character) ? d.character : {};
  const sweetness = scale(c.sweetness), freshness = scale(c.freshness), intensity = scale(c.intensity);
  if (sweetness === null || freshness === null || intensity === null) p.push('Set sweetness, freshness and strength (1 to 5).');

  const keys = <T extends object>(src: T, v: unknown, label: string): (keyof T)[] => {
    if (!Array.isArray(v)) return [];
    const out: (keyof T)[] = [];
    for (const k of v) {
      if (!has(src, k)) p.push(`"${String(k)}" is not a known ${label}.`);
      else if (!out.includes(k)) out.push(k);
    }
    return out;
  };
  const seasons = keys(SEASONS, d.seasons, 'season') as SeasonKey[];
  if (!seasons.length) p.push('Choose at least one season.');
  if (seasons.includes('all') && seasons.length > 1) p.push('"All year" cannot be combined with other seasons.');
  if (!has(TIMES, d.time)) p.push('Choose day, night or both.');
  const occasions = keys(OCCASIONS, d.occasions, 'occasion') as OccasionKey[];
  if (!occasions.length) p.push('Choose at least one occasion.');
  if (!oneOf(GENDERS, d.gender)) p.push('Choose who it is for (men, women or everyone).');

  let performance: ScentDecision['performance'] = null;
  if (d.performance !== undefined && d.performance !== null) {
    const pf = isObj(d.performance) ? d.performance : {};
    if (!oneOf(LONGEVITY_CODES, pf.longevity) || !oneOf(PROJECTION_CODES, pf.projection) || !oneOf(SILLAGE_CODES, pf.sillage)) {
      p.push('Performance needs longevity, projection and sillage from the lists (or leave it untested).');
    } else performance = { longevity: pf.longevity, projection: pf.projection, sillage: pf.sillage };
  }
  if (performance && d.ownOilMatches !== true) p.push('Performance can only be saved after you tested our own oil (tick "I smelled our oil").');

  if (p.length) return { decision: null, problems: p };
  return {
    decision: {
      identity: { kind: id.kind as Kind, inspiredBy, maker },
      family: d.family as FamilyKey,
      accords,
      notes,
      character: { sweetness: sweetness!, freshness: freshness!, intensity: intensity! },
      seasons,
      time: d.time as TimeKey,
      occasions,
      gender: d.gender as Gender,
      performance,
      ownOilMatches: d.ownOilMatches === true,
    },
    problems: [],
  };
};

/** "best for" words the shop search already understands (Discovery taxonomy aliases). */
const SEASON_WORDS: Record<SeasonKey, string[]> = { summer: ['Summer'], monsoon: ['Rainy season'], winter: ['Winter'], all: ['Summer', 'Rainy season', 'Winter'] };
const TIME_WORDS: Record<TimeKey, string[]> = { day: ['Daytime'], night: ['Night'], both: ['Daytime', 'Night'] };

/** The product fields an approved decision writes. */
export const productFields = (d: ScentDecision) => {
  const bestFor: string[] = [];
  const add = (w: string) => { if (!bestFor.includes(w)) bestFor.push(w); };
  d.occasions.forEach((o) => add(OCCASIONS[o].en));
  d.seasons.forEach((s) => SEASON_WORDS[s].forEach(add));
  TIME_WORDS[d.time].forEach(add);
  return {
    accords: d.accords.map((a) => ACCORDS[a.key].en),
    perfumeNotes: { top: d.notes.top, middle: d.notes.middle, base: d.notes.base },
    bestFor,
    gender: d.gender,
    ...(d.performance ? { longevity: d.performance.longevity, projection: d.performance.projection, sillage: d.performance.sillage } : {}),
  };
};

/** The structured record kept on the product (`scentProfile`). */
export const scentProfile = (d: ScentDecision, meta: { reviewId: string; by: string; at: Date; sources: { label: string; url?: string }[] }) => ({
  version: 1,
  verified: d.ownOilMatches,
  kind: d.identity.kind,
  inspiredBy: d.identity.inspiredBy,
  maker: d.identity.maker,
  family: d.family,
  families: [...new Set(d.accords.slice(0, 5).map((a) => ACCORDS[a.key].family))],
  accords: d.accords,
  notes: d.notes,
  character: d.character,
  seasons: d.seasons,
  time: d.time,
  occasions: d.occasions,
  gender: d.gender,
  performanceTested: !!d.performance,
  sources: meta.sources.slice(0, 8),
  reviewId: meta.reviewId,
  approvedBy: meta.by,
  approvedAt: meta.at.toISOString(),
});

/** Status moves a person may make (APPROVED only through approve, which checks the decision). */
export const canMove = (from: ReviewStatus, to: ReviewStatus): boolean => {
  if (from === to) return true;
  if (to === 'APPROVED') return false;
  if (from === 'APPROVED') return false; // undo first
  return true;
};
