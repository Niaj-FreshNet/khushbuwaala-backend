// Customer records: the rules, with no database (tested in tests/customer.test.ts).
// One person = one cleaned mobile number. Plan: KHUSHBUWAALA_CUSTOMER_JOURNEY_PLAN.md (sections 3 and 4).
import { bdPhone, cleanEmail } from '../Messaging/messaging.render';
import { asAddress } from '../../types/records';

export const DAY = 864e5;

/** Stage rules confirmed by the owner on 2026-12-19 (plan section 4). */
export const STAGE_RULES = {
  firstTimeDays: 120, // a first-time buyer gets 120 days of first-order care
  activeDays: 60, // Returning / Regular / VIP while the last order is at most this old
  lapsedDays: 120, // no order for longer than this = Lapsed
  regularOrders: 4,
  regularSpent12m: 5000,
  vipSpent12m: 15000,
} as const;

export const STAGES = [
  'NO_ORDER', // an account, or only cancelled/returned orders
  'FIRST_ORDER_ON_WAY',
  'FIRST_TIME',
  'RETURNING',
  'REGULAR',
  'VIP',
  'COOLING',
  'LAPSED',
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  NO_ORDER: 'No order yet',
  FIRST_ORDER_ON_WAY: 'First order on the way',
  FIRST_TIME: 'First-time buyer',
  RETURNING: 'Returning',
  REGULAR: 'Regular',
  VIP: 'VIP',
  COOLING: 'Cooling',
  LAPSED: 'Lapsed',
};

export const isStage = (v: unknown): v is Stage => typeof v === 'string' && (STAGES as readonly string[]).includes(v);

const BOUGHT = new Set(['DELIVERED', 'COMPLETED']);
const OPEN = new Set(['PENDING', 'PROCESSING', 'SHIPPED']);

/** The order fields the rebuild reads. */
export type OrderForProfile = {
  id: string;
  status: string;
  amount: number | null;
  orderTime: Date;
  orderSource: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  shipping?: unknown;
  customerId?: string | null;
  cartItems?: unknown;
};

export type AccountForProfile = {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  district?: string | null;
  createdAt: Date;
};

/** The mobile number an order belongs to: the number typed on the order (delivery details first). */
export const orderPhone = (o: Pick<OrderForProfile, 'shipping' | 'phone'>): string | null =>
  bdPhone(asAddress(o.shipping).phone) || bdPhone(o.phone);

/**
 * Which person an order belongs to. `phoneOwner` maps every known number (merged ones too) to the
 * profile's key; `accountKey` gives an account's key. No number and no account: null (not linked).
 */
export const orderKey = (
  o: Pick<OrderForProfile, 'shipping' | 'phone' | 'customerId'>,
  phoneOwner: Map<string, string>,
  accountKey: Map<string, string>,
): string | null => {
  const p = orderPhone(o);
  if (p) return phoneOwner.get(p) ?? p;
  if (o.customerId && accountKey.has(o.customerId)) return accountKey.get(o.customerId) ?? null;
  return null;
};

/** An account's key: its phone (or the profile that number was merged into), else the profile it was merged into, else "u:<id>". */
export const accountKeyOf = (
  a: Pick<AccountForProfile, 'id' | 'phone'>,
  phoneOwner: Map<string, string>,
  accountOwner: Map<string, string> = new Map(),
): string => {
  const p = bdPhone(a.phone);
  if (p) return phoneOwner.get(p) ?? p;
  return accountOwner.get(a.id) ?? `u:${a.id}`;
};

type Line = { productId: string; size: string; quantity: number };

const linesOf = (cartItems: unknown): Line[] => {
  if (!Array.isArray(cartItems)) return [];
  const out: Line[] = [];
  for (const raw of cartItems) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const productId = typeof r.productId === 'string' ? r.productId : '';
    if (!productId) continue;
    const q = Number(r.quantity);
    const sizeNum = Number(r.size);
    const unit = typeof r.unit === 'string' && r.unit.trim() ? r.unit.trim().toLowerCase() : 'ml';
    out.push({ productId, size: Number.isFinite(sizeNum) && sizeNum > 0 ? `${sizeNum} ${unit}` : '', quantity: Number.isFinite(q) && q > 0 ? q : 1 });
  }
  return out;
};

export type ProfileStats = {
  name: string | null;
  email: string | null;
  district: string | null;
  address: string | null;
  orders: number;
  spent: number;
  orders12m: number;
  spent12m: number;
  openOrders: number;
  canceled: number;
  returned: number;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
  lastActivityAt: Date | null;
  accountSince: Date | null;
  channels: string[];
  favourites: { productId: string; name: string; count: number }[];
  sizes: { size: string; count: number }[];
  userIds: string[];
  orderIds: string[]; // newest first, any status
  productIds: string[]; // everything bought
};

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Everything worked out for one person from their orders and accounts.
 * Names and addresses: the account's when there is one, else the newest order's.
 */
export const statsOf = (
  orders: OrderForProfile[],
  accounts: AccountForProfile[],
  productName: (id: string) => string | undefined,
  now: Date,
): ProfileStats => {
  const byTime = [...orders].sort((a, b) => b.orderTime.getTime() - a.orderTime.getTime()); // newest first
  const yearAgo = now.getTime() - 365 * DAY;
  let orderCount = 0, spent = 0, orders12m = 0, spent12m = 0, openOrders = 0, canceled = 0, returned = 0;
  let first: Date | null = null, last: Date | null = null;
  const channels = new Set<string>();
  const products = new Map<string, number>();
  const sizes = new Map<string, number>();
  for (const o of byTime) {
    if (BOUGHT.has(o.status)) {
      const amount = Math.round(Number(o.amount) || 0);
      orderCount++;
      spent += amount;
      if (o.orderTime.getTime() >= yearAgo) { orders12m++; spent12m += amount; }
      if (!last) last = o.orderTime;
      first = o.orderTime;
      channels.add(o.orderSource);
      for (const l of linesOf(o.cartItems)) {
        products.set(l.productId, (products.get(l.productId) ?? 0) + l.quantity);
        if (l.size) sizes.set(l.size, (sizes.get(l.size) ?? 0) + l.quantity);
      }
    } else if (OPEN.has(o.status)) openOrders++;
    else if (o.status === 'CANCELED') canceled++;
    else if (o.status === 'RETURNED') returned++;
  }
  const account = [...accounts].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const accountSince = accounts.length ? new Date(Math.min(...accounts.map((a) => a.createdAt.getTime()))) : null;
  const fromOrders = (pick: (o: OrderForProfile) => string | null) => {
    for (const o of byTime) { const v = pick(o); if (v) return v; }
    return null;
  };
  const lastAny = byTime[0]?.orderTime ?? null;
  const activity = [lastAny, accountSince].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return {
    name: text(account?.name) || fromOrders((o) => text(asAddress(o.shipping).name) || text(o.name)),
    email: cleanEmail(account?.email) || fromOrders((o) => cleanEmail(asAddress(o.shipping).email) || cleanEmail(o.email)),
    district: fromOrders((o) => text(asAddress(o.shipping).district)) || text(account?.district),
    address: fromOrders((o) => text(asAddress(o.shipping).address) || text(o.address)) || text(account?.address),
    orders: orderCount,
    spent,
    orders12m,
    spent12m,
    openOrders,
    canceled,
    returned,
    firstOrderAt: first,
    lastOrderAt: last,
    lastActivityAt: activity,
    accountSince,
    channels: [...channels].sort(),
    favourites: [...products]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([productId, count]) => ({ productId, name: productName(productId) ?? 'Removed product', count })),
    sizes: [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([size, count]) => ({ size, count })),
    userIds: accounts.map((a) => a.id).sort(),
    orderIds: byTime.map((o) => o.id),
    productIds: [...products.keys()].sort(),
  };
};

/** The stage (plan section 4). `vip` = marked VIP by staff. */
export const stageOf = (
  s: Pick<ProfileStats, 'orders' | 'openOrders' | 'lastOrderAt' | 'spent12m'>,
  vip: boolean,
  now: Date,
): Stage => {
  const R = STAGE_RULES;
  if (!s.orders || !s.lastOrderAt) return s.openOrders ? 'FIRST_ORDER_ON_WAY' : 'NO_ORDER';
  const days = (now.getTime() - s.lastOrderAt.getTime()) / DAY;
  const vipLevel = vip || s.spent12m >= R.vipSpent12m;
  if (vipLevel && days <= R.activeDays) return 'VIP';
  if (s.orders === 1) return days <= R.firstTimeDays ? 'FIRST_TIME' : 'LAPSED';
  if (days > R.lapsedDays) return 'LAPSED';
  if (days > R.activeDays) return 'COOLING';
  if (s.orders >= R.regularOrders || s.spent12m >= R.regularSpent12m) return 'REGULAR';
  return 'RETURNING';
};

/** VIP badge: marked by staff, or ৳15,000+ in the last 12 months (kept while cooling or lapsed). */
export const isVip = (s: Pick<ProfileStats, 'spent12m'>, vip: boolean) => vip || s.spent12m >= STAGE_RULES.vipSpent12m;

export const AGE_GROUPS = ['under 20', '20–29', '30–39', '40–49', '50+'] as const;

/** Age group from a birthday with a real year (plan section 9). */
export const ageGroupOf = (birthday: Date | null | undefined, now: Date): string | null => {
  if (!birthday || Number.isNaN(birthday.getTime())) return null;
  const y = birthday.getUTCFullYear();
  if (y < 1900 || y > now.getUTCFullYear() - 5) return null;
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() < birthday.getUTCMonth() || (now.getUTCMonth() === birthday.getUTCMonth() && now.getUTCDate() < birthday.getUTCDate())) age--;
  if (age < 20) return AGE_GROUPS[0];
  if (age < 30) return AGE_GROUPS[1];
  if (age < 40) return AGE_GROUPS[2];
  if (age < 50) return AGE_GROUPS[3];
  return AGE_GROUPS[4];
};

/** A short fingerprint of the worked-out fields: unchanged = no write. */
export const statsHashOf = (s: ProfileStats, stage: Stage, phones: string[]): string =>
  JSON.stringify([s, stage, phones]);

/** Tags typed by staff: trimmed, short, no duplicates (case-insensitive), at most 12. */
export const cleanTags = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw) {
    const v = String(t ?? '').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 12);
};

/** A birthday typed by staff: YYYY-MM-DD, a real date, not in the future. null clears it. */
export const parseBirthday = (raw: unknown, now: Date): Date | null | 'invalid' => {
  if (raw === null || raw === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw ?? ''));
  if (!m) return 'invalid';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return 'invalid';
  if (d.getTime() > now.getTime() || Number(m[1]) < 1900) return 'invalid';
  return d;
};
