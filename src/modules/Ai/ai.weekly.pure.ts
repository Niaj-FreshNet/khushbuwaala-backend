// Weekly boardroom (Phase 3 stage 6): the rules that need no database (tested in tests/aiWeekly.test.ts).
// The backend works out every figure; the worker adds Meta's side and the AI writes the words.
import { z } from 'zod';
import { bdMobile } from './ai.growth.pure';
import { ymdMinus } from './ai.pure';

// ---------------------------------------------------------------- the business week

/** Day of the week of a YYYY-MM-DD date (0 Sunday ... 5 Friday, 6 Saturday). */
const weekday = (day: string) => new Date(`${day}T00:00:00.000Z`).getUTCDay();

/** The last complete business week (Saturday to Friday, Dhaka) before `today`. Run on a Saturday it is the week
 *  that ended yesterday. */
export const lastWeek = (today: string): { weekStart: string; weekEnd: string } => {
  let end = ymdMinus(today, 1);
  while (weekday(end) !== 5) end = ymdMinus(end, 1);
  return { weekStart: ymdMinus(end, 6), weekEnd: end };
};

export const isFriday = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && weekday(day) === 5;

// ---------------------------------------------------------------- products and margins

const DEAD = new Set(['CANCELED', 'RETURNED']);
export const isCounted = (status: string) => !DEAD.has(status);

export type CostRow = { productId: string | null; comboId: string | null; quantity: number; totalRevenue: number; totalCost: number; profit: number; costMissing: boolean };
export type MarginRow = {
  id: string;
  kind: 'PRODUCT' | 'COMBO';
  name: string;
  units: number;
  sales: number;
  cost: number;
  profit: number;
  marginPercent: number | null;
  costMissing: number;
  unitsWeekBefore: number;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Item lines of the week's orders (cancelled and returned left out) -> one row per product or combo, biggest sales
 *  first. Profit is price minus liquid and packaging cost, as the shop records it when the order is placed. */
export const marginRows = (rows: CostRow[], names: Map<string, string>, before: CostRow[] = []): MarginRow[] => {
  const keyOf = (r: CostRow) => (r.comboId ? `C:${r.comboId}` : r.productId ? `P:${r.productId}` : null);
  const prev = new Map<string, number>();
  for (const r of before) {
    const k = keyOf(r);
    if (k) prev.set(k, (prev.get(k) ?? 0) + r.quantity);
  }
  const by = new Map<string, MarginRow>();
  for (const r of rows) {
    const k = keyOf(r);
    if (!k) continue;
    const id = k.slice(2);
    const row = by.get(k) ?? {
      id,
      kind: k.startsWith('C:') ? 'COMBO' : 'PRODUCT',
      name: names.get(id) ?? 'Unknown item',
      units: 0,
      sales: 0,
      cost: 0,
      profit: 0,
      marginPercent: null,
      costMissing: 0,
      unitsWeekBefore: prev.get(k) ?? 0,
    };
    row.units += r.quantity;
    row.sales += r.totalRevenue;
    row.cost += r.totalCost;
    row.profit += r.profit;
    if (r.costMissing) row.costMissing += r.quantity;
    by.set(k, row);
  }
  return [...by.values()]
    .map((r) => ({
      ...r,
      sales: Math.round(r.sales),
      cost: Math.round(r.cost),
      profit: Math.round(r.profit),
      marginPercent: r.sales > 0 ? round1((r.profit * 100) / r.sales) : null,
    }))
    .sort((a, b) => b.sales - a.sales || b.units - a.units);
};

// ---------------------------------------------------------------- customers

export type BuyerOrder = { phone: string | null; shipping: unknown; billing: unknown; orderTime: Date; status: string };

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The customer's mobile, from the order or its addresses (8801... form), or null. */
export const buyerPhone = (o: { phone: string | null; shipping: unknown; billing: unknown }) =>
  bdMobile(o.phone) ?? bdMobile(asObj(o.shipping).phone) ?? bdMobile(asObj(o.billing).phone);

/** Of the people who ordered between `from` and `to` (cancelled and returned orders left out), how many had ordered
 *  before (any earlier order that was not cancelled or returned). Customers are told apart by mobile number; orders
 *  without one are counted separately. Counts only. */
export const repeatStats = (orders: BuyerOrder[], from: Date, to: Date) => {
  const firstAt = new Map<string, number>();
  const inWeek = new Set<string>();
  let noPhone = 0;
  for (const o of orders) {
    if (!isCounted(o.status)) continue;
    const phone = buyerPhone(o);
    const at = o.orderTime.getTime();
    const inside = at >= from.getTime() && at <= to.getTime();
    if (!phone) {
      if (inside) noPhone += 1;
      continue;
    }
    if (at <= to.getTime()) firstAt.set(phone, Math.min(firstAt.get(phone) ?? Infinity, at));
    if (inside) inWeek.add(phone);
  }
  const buyers = inWeek.size;
  const returning = [...inWeek].filter((p) => (firstAt.get(p) ?? 0) < from.getTime()).length;
  return {
    buyers,
    returning,
    new: buyers - returning,
    returningPercent: buyers ? round1((returning * 100) / buyers) : null,
    ordersWithoutMobile: noPhone,
  };
};

// ---------------------------------------------------------------- delivery and returns by district

/** "dhaka city", " Dhaka  District " -> "Dhaka". Empty -> "Not given". */
export const normDistrict = (raw: unknown): string => {
  const s = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b(district|zila|zilla|city|division|sadar)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return 'Not given';
  return s
    .toLowerCase()
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
};

export type ShippedOrder = { status: string; shipping: unknown };
export type DistrictRow = { district: string; shipped: number; delivered: number; returned: number; open: number; returnPercent: number | null };

const DELIVERED = new Set(['DELIVERED', 'COMPLETED']);

/** Orders handed to the courier (they have a consignment) -> delivered, came back or still open, per district.
 *  Districts with fewer than `minShipped` parcels are folded into "Other districts". */
export const districtReturns = (orders: ShippedOrder[], minShipped = 3) => {
  const by = new Map<string, DistrictRow>();
  const total: DistrictRow = { district: 'All districts', shipped: 0, delivered: 0, returned: 0, open: 0, returnPercent: null };
  for (const o of orders) {
    const d = normDistrict(asObj(o.shipping).district);
    const row = by.get(d) ?? { district: d, shipped: 0, delivered: 0, returned: 0, open: 0, returnPercent: null };
    for (const r of [row, total]) {
      r.shipped += 1;
      if (DELIVERED.has(o.status)) r.delivered += 1;
      else if (DEAD.has(o.status)) r.returned += 1;
      else r.open += 1;
    }
    by.set(d, row);
  }
  const rate = (r: DistrictRow) => ({ ...r, returnPercent: r.delivered + r.returned ? round1((r.returned * 100) / (r.delivered + r.returned)) : null });
  const big: DistrictRow[] = [];
  const other: DistrictRow = { district: 'Other districts', shipped: 0, delivered: 0, returned: 0, open: 0, returnPercent: null };
  for (const r of by.values()) {
    if (r.shipped >= minShipped) big.push(r);
    else {
      other.shipped += r.shipped;
      other.delivered += r.delivered;
      other.returned += r.returned;
      other.open += r.open;
    }
  }
  const rows = big.sort((a, b) => b.shipped - a.shipped).map(rate);
  if (other.shipped) rows.push(rate(other));
  return { rows, total: rate(total) };
};

// ---------------------------------------------------------------- what the worker sends

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');

export const SECTION_KEYS = ['sales', 'products', 'customers', 'returns', 'ads', 'operations'] as const;
export const VERDICTS = ['WORKED', 'MIXED', 'DID_NOT_WORK', 'TOO_EARLY', 'NOT_DONE'] as const;
export const MOVE_AREAS = ['sales', 'products', 'customers', 'ads', 'stock', 'courier', 'page', 'other'] as const;
export const MOVE_STATUSES = ['OPEN', 'DONE', 'SKIPPED'] as const;
export type MoveStatus = (typeof MOVE_STATUSES)[number];

export const weeklyPayload = z
  .object({
    weekStart: ymd,
    weekEnd: ymd,
    headline: z.string().trim().min(1).max(200),
    summary: z.string().trim().min(1).max(4000),
    sections: z
      .array(z.object({ key: z.enum(SECTION_KEYS), text: z.string().trim().min(1).max(3000) }))
      .max(SECTION_KEYS.length)
      .default([]),
    scorecard: z
      .array(
        z.object({
          subject: z.string().trim().min(1).max(200),
          kind: z.enum(['ACTION', 'MOVE']),
          verdict: z.enum(VERDICTS),
          note: z.string().trim().max(1000).default(''),
        }),
      )
      .max(12)
      .default([]),
    moves: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(200),
          why: z.string().trim().max(1500).default(''),
          metric: z.string().trim().max(160).default(''),
          expect: z.string().trim().max(400).default(''),
          area: z.enum(MOVE_AREAS).default('other'),
          actionKey: z.string().trim().max(200).nullable().default(null),
        }),
      )
      .max(5)
      .default([]),
    figures: z.record(z.string(), z.unknown()).default({}),
    model: z.string().max(100).optional(),
    costUsd: z.number().min(0).max(1000).optional(),
  })
  .refine((p) => isFriday(p.weekEnd), { message: 'weekEnd must be a Friday', path: ['weekEnd'] })
  .refine((p) => p.weekStart === ymdMinus(p.weekEnd, 6), { message: 'weekStart must be the Saturday six days before weekEnd', path: ['weekStart'] });
export type WeeklyPayload = z.infer<typeof weeklyPayload>;

export type StoredMove = WeeklyPayload['moves'][number] & { status: MoveStatus; note: string | null; doneAt: string | null; doneByName: string | null };

const titleKey = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A re-run of the same week replaces the moves but keeps what someone already did with a move of the same title. */
export const mergeMoves = (fresh: WeeklyPayload['moves'], old: unknown): StoredMove[] => {
  const before = new Map<string, StoredMove>();
  for (const m of Array.isArray(old) ? (old as StoredMove[]) : []) if (m && typeof m.title === 'string') before.set(titleKey(m.title), m);
  return fresh.map((m) => {
    const o = before.get(titleKey(m.title));
    return o && o.status !== 'OPEN'
      ? { ...m, status: o.status, note: o.note ?? null, doneAt: o.doneAt ?? null, doneByName: o.doneByName ?? null }
      : { ...m, status: 'OPEN', note: null, doneAt: null, doneByName: null };
  });
};

/** Marking a move done or skipped (or open again) in the admin panel. */
export const movePatch = z
  .object({ status: z.enum(MOVE_STATUSES), note: z.string().trim().max(500).optional() })
  .strict();
