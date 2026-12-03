// Growth lists (Phase 3 stage 3): the rules behind the call list, refill reminders, restock plan and bundle ideas.
// Pure functions only (no database, no network), so every rule is tested in tests/aiGrowth.test.ts.
// Nothing here sends a message: the admin page opens WhatsApp with the text filled in and a person presses send.
import { z } from 'zod';

export const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- phone numbers and messages

/** A Bangladeshi mobile number in international form (8801XXXXXXXXX), or null when it is not one. */
export const bdMobile = (raw: unknown): string | null => {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let d = String(raw).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('880')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^1[3-9]\d{8}$/.test(d) ? `880${d}` : null;
};

/** 8801712345678 -> 01712345678 (how people write it here). */
export const localMobile = (intl: string) => `0${intl.slice(3)}`;

/** A WhatsApp click-to-chat link with the message filled in. Opening it sends nothing. */
export const waLink = (intl: string, text: string) => `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;

export const MESSAGE_FIELDS = ['name', 'invoice', 'product', 'days', 'code'] as const;
export type MessageVars = Partial<Record<(typeof MESSAGE_FIELDS)[number], string>>;

/** Fill {name}, {invoice}, {product}, {days} and {code}. A line that mentions {code} is left out when there is no
 *  code, and an empty name leaves no stray space or comma behind. */
export const fillMessage = (template: string, vars: MessageVars) =>
  template
    .split('\n')
    .filter((line) => !(line.includes('{code}') && !vars.code))
    .map((line) =>
      line
        .replace(/\{(\w+)\}/g, (m, k: string) => ((MESSAGE_FIELDS as readonly string[]).includes(k) ? (vars[k as keyof MessageVars] ?? '').trim() : m))
        .replace(/[ \t]+([,.!?।])/g, '$1')
        .replace(/[ \t]{2,}/g, ' ')
        .trim(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// ---------------------------------------------------------------- settings

export const DEFAULT_GROWTH = {
  /** Remind a customer this many days after their last delivered order... */
  refillMinDays: 25,
  /** ...until this many days (after that they are no longer "due", they are lost; a different job). */
  refillMaxDays: 75,
  /** Restock enough for this many days of sales... */
  coverDays: 30,
  /** ...counting how many days a supplier takes to deliver. */
  leadDays: 7,
  /** Bundle price = the two sizes' prices less this percent, rounded down to ৳10. */
  bundlePercent: 10,
  /** Optional coupon code mentioned in refill reminders (the line with {code} is left out while it is empty). */
  refillCode: '',
  confirmMessage:
    'আসসালামু আলাইকুম {name}, খুশবুওয়ালা থেকে বলছি। আপনার অর্ডার #{invoice} ({product}) কনফার্ম করার জন্য মেসেজ দিচ্ছি। ঠিকানা ঠিক থাকলে "হ্যাঁ" লিখে জানাবেন, আমরা কুরিয়ারে পাঠিয়ে দেব।',
  refillMessage:
    'আসসালামু আলাইকুম {name}, খুশবুওয়ালা থেকে বলছি। {days} দিন আগে আপনি {product} নিয়েছিলেন, আশা করি ভালো লেগেছে। শেষ হয়ে এলে রিফিল লাগলে এখানে জানাবেন, আমরা পাঠিয়ে দেব।\nরিফিল কোড: {code}',
};
export type GrowthSettings = typeof DEFAULT_GROWTH;

const growthShape = z
  .object({
    refillMinDays: z.number().int().min(7).max(180),
    refillMaxDays: z.number().int().min(14).max(365),
    coverDays: z.number().int().min(7).max(120),
    leadDays: z.number().int().min(1).max(60),
    bundlePercent: z.number().min(0).max(30),
    refillCode: z.string().trim().max(30).regex(/^[A-Za-z0-9_-]*$/, 'letters, digits, - and _ only'),
    confirmMessage: z.string().trim().min(10).max(700),
    refillMessage: z.string().trim().min(10).max(700),
  })
  .strict();

/** What the Super Admin may change (any subset). */
export const growthPatch = growthShape.partial().strict();

/** Stored settings over the defaults; anything malformed falls back to the default. */
export const cleanGrowth = (raw: unknown): GrowthSettings => {
  const merged = { ...DEFAULT_GROWTH, ...(raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) };
  const parsed = growthShape.safeParse(merged);
  if (!parsed.success) return { ...DEFAULT_GROWTH };
  return parsed.data.refillMinDays < parsed.data.refillMaxDays ? parsed.data : { ...parsed.data, refillMaxDays: Math.max(parsed.data.refillMinDays + 30, 60) };
};

// ---------------------------------------------------------------- what a person did with a row

export const FOLLOW_KINDS = ['CALL', 'REFILL', 'RESTOCK', 'BUNDLE'] as const;
export type FollowKind = (typeof FOLLOW_KINDS)[number];

/** Booking and cancelling are done on the order itself (the courier button and the status); these only note the call. */
export const OUTCOMES: Record<FollowKind, readonly string[]> = {
  CALL: ['NO_ANSWER', 'CALL_BACK', 'CONFIRMED', 'WRONG_NUMBER', 'NOT_INTERESTED'],
  REFILL: ['SENT', 'REPLIED', 'NOT_INTERESTED'],
  RESTOCK: ['ORDERED'],
  BUNDLE: ['KEEP', 'DISMISS'],
};

/** How long a row stays out of its list after this outcome (days). Not listed: it stays in the list. */
export const HIDE_DAYS: Record<string, number> = {
  'REFILL:SENT': 30,
  'REFILL:REPLIED': 30,
  'REFILL:NOT_INTERESTED': 180,
  'BUNDLE:DISMISS': 90,
};

export const followUpInput = z
  .object({
    kind: z.enum(FOLLOW_KINDS),
    ref: z.string().min(1).max(120).regex(/^[A-Za-z0-9|:_-]+$/),
    outcome: z.string().min(1).max(30),
    note: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((v) => OUTCOMES[v.kind].includes(v.outcome), { message: 'That outcome does not fit this list', path: ['outcome'] });

export const hideUntil = (kind: FollowKind, outcome: string, now: Date): Date | null => {
  const days = HIDE_DAYS[`${kind}:${outcome}`];
  return days ? new Date(now.getTime() + days * DAY_MS) : null;
};

// ---------------------------------------------------------------- call list

export type CallGroup = 'FRESH' | 'OLDER' | 'STALE';
/** Up to a week: call today. Up to two months: still worth a call. Older: close it one way or the other. */
export const callGroup = (days: number): CallGroup => (days <= 7 ? 'FRESH' : days <= 60 ? 'OLDER' : 'STALE');
export const CALL_GROUP_ORDER: CallGroup[] = ['FRESH', 'OLDER', 'STALE'];

// ---------------------------------------------------------------- restock plan

export type StockRow = { id: string; name: string; supplier: string | null; stock: number; used30: number; unit?: string };
export type RestockLevel = 'FIX' | 'NOW' | 'SOON';
export type RestockRow = StockRow & { perDay: number; daysLeft: number | null; suggest: number | null; level: RestockLevel };

/** Order amounts: at least 10, in steps of 5 below 100 and of 10 from 100. */
const roundUp = (n: number) => (n <= 0 ? 0 : n <= 10 ? 10 : n < 100 ? Math.ceil(n / 5) * 5 : Math.ceil(n / 10) * 10);

/** Products that sold in the last 30 days and will run out within the supplier's delivery time plus two weeks.
 *  FIX: the stock record is below zero, so count the shelf before ordering. NOW: gone before a new order arrives. */
export const restockPlan = (rows: StockRow[], opts: { coverDays: number; leadDays: number }): RestockRow[] => {
  const out: RestockRow[] = [];
  for (const r of rows) {
    if (!(r.used30 > 0)) continue;
    const perDay = r.used30 / 30;
    if (r.stock < 0) {
      out.push({ ...r, perDay, daysLeft: null, suggest: null, level: 'FIX' });
      continue;
    }
    const daysLeft = r.stock / perDay;
    if (daysLeft > opts.leadDays + 14) continue;
    const suggest = roundUp(perDay * (opts.coverDays + opts.leadDays) - r.stock);
    if (!suggest) continue;
    out.push({ ...r, perDay, daysLeft: Math.floor(daysLeft), suggest, level: daysLeft <= opts.leadDays ? 'NOW' : 'SOON' });
  }
  const rank: Record<RestockLevel, number> = { FIX: 0, NOW: 1, SOON: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || b.used30 - a.used30);
};

/** A plain list for the supplier: product and amount, grouped by supplier. No prices, no costs. */
export const supplierText = (rows: Pick<RestockRow, 'name' | 'supplier' | 'suggest' | 'unit'>[]) => {
  const groups = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.suggest) continue;
    const key = r.supplier?.trim() || 'No supplier on file';
    groups.set(key, [...(groups.get(key) ?? []), `- ${r.name}: ${r.suggest} ${r.unit ?? 'ml'}`]);
  }
  return [...groups.entries()].map(([s, lines]) => `${s}\n${lines.join('\n')}`).join('\n\n');
};

// ---------------------------------------------------------------- refill reminders

export type BuyerOrder = { phone: string; name: string | null; at: Date; status: string; amount: number; products: string[] };
export type RefillDue = { phone: string; name: string | null; lastAt: Date; days: number; orders: number; spent: number; products: string[] };

const DONE = new Set(['DELIVERED', 'COMPLETED']);
const DEAD = new Set(['CANCELED', 'RETURNED']);

/** Customers whose last delivered order is `minDays` to `maxDays` old and who have not ordered since.
 *  Best customers first. `phone` must already be normalised (see bdMobile). */
export const refillsDue = (orders: BuyerOrder[], now: Date, opts: { minDays: number; maxDays: number }): RefillDue[] => {
  const byPhone = new Map<string, BuyerOrder[]>();
  for (const o of orders) byPhone.set(o.phone, [...(byPhone.get(o.phone) ?? []), o]);
  const out: RefillDue[] = [];
  for (const [phone, list] of byPhone) {
    const delivered = list.filter((o) => DONE.has(o.status)).sort((a, b) => b.at.getTime() - a.at.getTime());
    const last = delivered[0];
    if (!last) continue;
    const days = Math.floor((now.getTime() - last.at.getTime()) / DAY_MS);
    if (days < opts.minDays || days > opts.maxDays) continue;
    if (list.some((o) => o.at > last.at && !DEAD.has(o.status))) continue; // ordered again (or has an order on the way)
    const named = [...list].sort((a, b) => b.at.getTime() - a.at.getTime()).find((o) => o.name?.trim());
    out.push({
      phone,
      name: named?.name?.trim() ?? null,
      lastAt: last.at,
      days,
      orders: delivered.length,
      spent: Math.round(delivered.reduce((s, o) => s + o.amount, 0)),
      products: [...new Set(last.products)],
    });
  }
  return out.sort((a, b) => b.orders - a.orders || b.spent - a.spent || a.days - b.days);
};

// ---------------------------------------------------------------- bundle ideas

export type Basket = string[]; // product ids bought together (one order) or by one customer
export type BundleReason = 'TOGETHER' | 'SAME_BUYER' | 'MOVE_SLOW';
export type BundlePair = { a: string; b: string; reason: BundleReason; count: number };

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** How many baskets hold both products, for every pair (each basket counts a pair once). */
export const pairCounts = (baskets: Basket[]) => {
  const counts = new Map<string, number>();
  for (const basket of baskets) {
    const ids = [...new Set(basket)].sort();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) counts.set(pairKey(ids[i], ids[j]), (counts.get(pairKey(ids[i], ids[j])) ?? 0) + 1);
  }
  return counts;
};

/** Up to `limit` pairs, each product at most twice: first what people buy in one order, then what the same people
 *  buy over time, then a best seller with a slow product (to move stock that sits). `allowed` is what can be sold now. */
export const bundlePairs = (
  input: { orders: Basket[]; customers: Basket[]; bestSellers: string[]; slow: string[]; allowed: Set<string>; hidden: Set<string> },
  limit = 6,
): BundlePair[] => {
  const out: BundlePair[] = [];
  const seen = new Set<string>();
  const uses = new Map<string, number>();
  const add = (a: string, b: string, reason: BundleReason, count: number) => {
    const key = pairKey(a, b);
    if (out.length >= limit || a === b || seen.has(key) || input.hidden.has(key)) return;
    if (!input.allowed.has(a) || !input.allowed.has(b) || (uses.get(a) ?? 0) >= 2 || (uses.get(b) ?? 0) >= 2) return;
    seen.add(key);
    uses.set(a, (uses.get(a) ?? 0) + 1);
    uses.set(b, (uses.get(b) ?? 0) + 1);
    const [x, y] = key.split('|');
    out.push({ a: x, b: y, reason, count });
  };
  const ranked = (m: Map<string, number>, min: number) => [...m.entries()].filter(([, n]) => n >= min).sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1));
  for (const [key, n] of ranked(pairCounts(input.orders), 2)) add(key.split('|')[0], key.split('|')[1], 'TOGETHER', n);
  for (const [key, n] of ranked(pairCounts(input.customers), 2)) add(key.split('|')[0], key.split('|')[1], 'SAME_BUYER', n);
  for (const s of input.slow) {
    // the best seller that is still free (in fewer than two bundles) and not already paired with this product
    const best = input.bestSellers.find((b) => b !== s && (uses.get(b) ?? 0) < 2 && !seen.has(pairKey(b, s)) && !input.hidden.has(pairKey(b, s)) && input.allowed.has(b));
    if (best) add(best, s, 'MOVE_SLOW', 0);
  }
  return out;
};

export type SizeOption = { id: string; size: number; unit: string; price: number; isDefault: boolean; unitCost: number | null };

/** The size a bundle uses: the product's default retail size, else its smallest size up to 12 ml or gm (larger sizes
 *  are bulk). Products sold by the piece or package (sets, combos) are not bundled again. */
export const bundleSize = (sizes: SizeOption[]): SizeOption | null => {
  const retail = sizes.filter((s) => /^(ml|gm|g)$/i.test(s.unit.trim()) && s.size > 0 && s.size <= 12 && s.price > 0);
  return retail.find((s) => s.isDefault) ?? [...retail].sort((a, b) => a.size - b.size)[0] ?? null;
};

/** Bundle price: the sizes' prices less `percent`, rounded down to ৳10. Margin only when every cost is known. */
export const bundleOffer = (parts: Pick<SizeOption, 'price' | 'unitCost'>[], percent: number) => {
  const full = parts.reduce((s, p) => s + p.price, 0);
  const price = Math.floor((full * (1 - percent / 100)) / 10) * 10;
  const cost = parts.every((p) => p.unitCost !== null && p.unitCost > 0) ? parts.reduce((s, p) => s + (p.unitCost ?? 0), 0) : null;
  return { full, price, saving: full - price, cost: cost === null ? null : Math.round(cost), margin: cost === null ? null : Math.round(price - cost) };
};
