// Growth lists (Phase 3 stage 3) for the admin's AI Daily Briefing page:
// - Calls: website orders not yet booked with the courier, to confirm by phone (book or cancel on the order itself).
// - Refills: customers whose last delivered order is due for a refill, with a WhatsApp message ready to send.
// - Restock: what runs out before a new delivery could arrive, and how much to order.
// - Bundles: two products to sell together, from what people buy together, with a price and a cost check.
// Worked out live from the shop's data each time. Nothing is sent or changed here: a person presses send in WhatsApp,
// books the courier, or creates the bundle. Customer names and numbers stay in the admin panel; the worker (and the
// AI) only ever gets the counts from growthSummary().
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { dhakaYmd, ymdMinus } from './ai.pure';
import {
  CALL_GROUP_ORDER,
  DAY_MS,
  FollowKind,
  GrowthSettings,
  RestockRow,
  bdMobile,
  bundleOffer,
  bundlePairs,
  bundleSize,
  callGroup,
  cleanGrowth,
  fillMessage,
  followUpInput,
  growthPatch,
  hideUntil,
  localMobile,
  pairKey,
  refillsDue,
  restockPlan,
  supplierText,
  waLink,
} from './ai.growth.pure';

const SETTINGS_KEY = 'growth';
const json = (v: unknown) => v as Prisma.InputJsonValue;
const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// ---------------------------------------------------------------- settings

const loadSettings = async (): Promise<GrowthSettings> => {
  const row = await prisma.aiSetting.findUnique({ where: { key: SETTINGS_KEY } });
  return cleanGrowth(row?.data);
};

const saveSettings = async (raw: unknown, user: AuthUser) => {
  const parsed = growthPatch.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, `Settings rejected: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const before = await loadSettings();
  const after = cleanGrowth({ ...before, ...parsed.data });
  await prisma.aiSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, data: json(after), updatedById: user.id },
    update: { data: json(after), updatedById: user.id },
  });
  await prisma.aiActionLog.create({ data: { event: 'SETTINGS', actor: user.id, actorName: user.name ?? null, detail: json({ area: 'growth', before, after }) } });
  return after;
};

// ---------------------------------------------------------------- follow-ups

type Follow = { outcome: string; note: string | null; at: Date; byName: string | null; hideUntil: Date | null; tries: number };

/** The latest outcome per row (and how many times anything was noted), for one list. */
const followUps = async (kind: FollowKind, refs: string[]) => {
  const map = new Map<string, Follow>();
  if (!refs.length) return map;
  const rows = await prisma.aiFollowUp.findMany({ where: { kind, ref: { in: refs } }, orderBy: { at: 'desc' }, take: 5000 });
  for (const r of rows) {
    const had = map.get(r.ref);
    if (had) had.tries += 1;
    else map.set(r.ref, { outcome: r.outcome, note: r.note, at: r.at, byName: r.byName, hideUntil: r.hideUntil, tries: 1 });
  }
  return map;
};

/** Refs currently kept out of a list (refill sent, bundle dismissed...). */
const hiddenRefs = async (kind: FollowKind, now: Date) => {
  const rows = await prisma.aiFollowUp.findMany({ where: { kind, hideUntil: { gt: now } }, select: { ref: true } });
  return new Set(rows.map((r) => r.ref));
};

const recordFollowUp = async (raw: unknown, user: AuthUser) => {
  const parsed = followUpInput.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, parsed.error.issues.map((i) => i.message).join('; '));
  const { kind, ref, outcome, note } = parsed.data;
  const now = new Date();
  return prisma.aiFollowUp.create({
    data: { kind, ref, outcome, note: note || null, hideUntil: hideUntil(kind, outcome, now), byId: user.id, byName: user.name ?? null, at: now },
    select: { id: true, kind: true, ref: true, outcome: true, note: true, hideUntil: true, byName: true, at: true },
  });
};

// ---------------------------------------------------------------- shared reads

type OrderLine = { quantity: number; size: number | null; unit: string | null; product: { id: string; name: string } | null };
const lineText = (l: OrderLine) => `${l.product?.name ?? 'Product'}${l.size ? ` ${l.size}${(l.unit ?? '').toLowerCase()}` : ''}${l.quantity > 1 ? ` x${l.quantity}` : ''}`;
const phoneOf = (o: { phone: string | null; shipping: unknown; billing: unknown }) =>
  bdMobile(o.phone) ?? bdMobile(asObj(o.shipping).phone) ?? bdMobile(asObj(o.billing).phone);
const nameOf = (o: { name: string | null; shipping: unknown }) => str(o.name) ?? str(asObj(o.shipping).name);

/** Liquid sold per product in the last 30 days (stock is kept per product, in ml or gm). */
const used30 = async (today: string) => {
  const used = await prisma.stockLog.groupBy({
    by: ['productId'],
    where: { reason: 'SALE', createdAt: { gte: dhakaDayStart(ymdMinus(today, 29)), lte: dhakaDayEnd(today) } },
    _sum: { change: true },
  });
  return new Map(used.map((u) => [u.productId, Math.round(Math.abs(u._sum.change ?? 0))]));
};

// ---------------------------------------------------------------- 1. calls

const calls = async (now: Date, s: GrowthSettings) => {
  const open = await prisma.order.findMany({
    where: { orderSource: 'WEBSITE', status: { in: ['PENDING', 'PROCESSING'] } },
    orderBy: { orderTime: 'desc' },
    take: 300,
    select: {
      id: true,
      invoice: true,
      orderTime: true,
      status: true,
      isPaid: true,
      method: true,
      amount: true,
      consignmentId: true,
      name: true,
      phone: true,
      address: true,
      shipping: true,
      billing: true,
      additionalNotes: true,
      orderItems: { select: { quantity: true, size: true, unit: true, product: { select: { id: true, name: true } } } },
    },
  });
  const waiting = open.filter((o) => !o.consignmentId);
  const notes = await followUps('CALL', waiting.map((o) => o.id));
  const rows = waiting.map((o) => {
    const days = Math.floor((now.getTime() - o.orderTime.getTime()) / DAY_MS);
    const intl = phoneOf(o);
    const name = nameOf(o);
    const items = o.orderItems.map(lineText);
    const ship = asObj(o.shipping);
    const message = fillMessage(s.confirmMessage, { name: name ?? '', invoice: o.invoice, product: items.slice(0, 2).join(', ') });
    return {
      id: o.id,
      invoice: o.invoice,
      orderTime: o.orderTime,
      days,
      group: callGroup(days),
      status: o.status,
      isPaid: o.isPaid,
      method: o.method,
      amount: o.amount,
      name,
      phone: intl ? localMobile(intl) : (str(o.phone) ?? str(ship.phone)),
      whatsapp: intl ? waLink(intl, message) : null,
      area: str(ship.district) ?? str(ship.city),
      address: str(ship.address) ?? str(o.address),
      customerNote: str(o.additionalNotes)?.slice(0, 200) ?? null,
      items,
      last: notes.get(o.id) ?? null,
    };
  });
  rows.sort((a, b) => CALL_GROUP_ORDER.indexOf(a.group) - CALL_GROUP_ORDER.indexOf(b.group) || b.orderTime.getTime() - a.orderTime.getTime());
  const count = (g: string) => rows.filter((r) => r.group === g).length;
  return { rows, counts: { FRESH: count('FRESH'), OLDER: count('OLDER'), STALE: count('STALE') } };
};

// ---------------------------------------------------------------- 2. refills

const refills = async (now: Date, s: GrowthSettings) => {
  const since = new Date(now.getTime() - (s.refillMaxDays + 365) * DAY_MS);
  const orders = await prisma.order.findMany({
    where: { orderTime: { gte: since } },
    select: {
      orderTime: true,
      status: true,
      amount: true,
      shippingCost: true,
      name: true,
      phone: true,
      shipping: true,
      billing: true,
      orderItems: { select: { product: { select: { name: true } } } },
    },
  });
  const buyers = orders.flatMap((o) => {
    const phone = phoneOf(o);
    if (!phone) return [];
    return [{ phone, name: nameOf(o), at: o.orderTime, status: o.status, amount: o.amount - (o.shippingCost ?? 0), products: o.orderItems.map((l) => l.product?.name ?? '').filter(Boolean) }];
  });
  const hidden = await hiddenRefs('REFILL', now);
  const due = refillsDue(buyers, now, { minDays: s.refillMinDays, maxDays: s.refillMaxDays }).filter((d) => !hidden.has(d.phone));
  const notes = await followUps('REFILL', due.map((d) => d.phone));
  return {
    rows: due.slice(0, 100).map((d) => {
      const product = d.products.slice(0, 2).join(' ও ');
      const message = fillMessage(s.refillMessage, { name: d.name ?? '', product, days: String(d.days), code: s.refillCode });
      return { ref: d.phone, name: d.name, phone: localMobile(d.phone), whatsapp: waLink(d.phone, message), lastAt: d.lastAt, days: d.days, orders: d.orders, spent: d.spent, products: d.products, last: notes.get(d.phone) ?? null };
    }),
    total: due.length,
  };
};

// ---------------------------------------------------------------- 3. restock

const restock = async (now: Date, s: GrowthSettings) => {
  const today = dhakaYmd(now);
  const [products, use] = await Promise.all([
    prisma.product.findMany({ where: { published: true }, select: { id: true, name: true, stock: true, supplier: true, variants: { select: { unit: true }, take: 1 } } }),
    used30(today),
  ]);
  const plan: RestockRow[] = restockPlan(
    products.map((p) => ({
      id: p.id,
      name: p.name,
      supplier: str(p.supplier),
      stock: Math.round(p.stock),
      used30: use.get(p.id) ?? 0,
      unit: /^(gm|g)$/i.test(p.variants[0]?.unit ?? '') ? 'gm' : 'ml',
    })),
    { coverDays: s.coverDays, leadDays: s.leadDays },
  );
  const notes = await followUps('RESTOCK', plan.map((r) => r.id));
  return {
    coverDays: s.coverDays,
    leadDays: s.leadDays,
    rows: plan.map((r) => ({ ...r, perDay: Math.round(r.perDay * 10) / 10, last: notes.get(r.id) ?? null })),
    supplierText: supplierText(plan),
  };
};

// ---------------------------------------------------------------- 4. bundles

const bundles = async (now: Date, s: GrowthSettings, showCost: boolean) => {
  const today = dhakaYmd(now);
  const since = new Date(now.getTime() - 180 * DAY_MS);
  const [orders, products, use, hidden] = await Promise.all([
    prisma.order.findMany({
      where: { orderTime: { gte: since }, status: { notIn: ['CANCELED'] } },
      select: { phone: true, shipping: true, billing: true, orderItems: { select: { productId: true } } },
    }),
    prisma.product.findMany({
      where: { published: true },
      select: { id: true, name: true, slug: true, stock: true, primaryImage: true, variants: { where: { published: true }, select: { id: true, sku: true, size: true, unit: true, price: true, isDefault: true, costPrice: true } } },
    }),
    used30(today),
    hiddenRefs('BUNDLE', now),
  ]);

  const byCustomer = new Map<string, string[]>();
  for (const o of orders) {
    const phone = phoneOf(o);
    if (phone) byCustomer.set(phone, [...(byCustomer.get(phone) ?? []), ...o.orderItems.map((l) => l.productId)]);
  }
  const inStock = products.filter((p) => p.stock > 0);
  const bestSellers = [...inStock].filter((p) => (use.get(p.id) ?? 0) > 0).sort((a, b) => (use.get(b.id) ?? 0) - (use.get(a.id) ?? 0)).slice(0, 5).map((p) => p.id);
  // Slow: plenty in stock (more than 6 months at the current pace, or not selling at all)
  const slow = [...inStock]
    .filter((p) => {
      const perDay = (use.get(p.id) ?? 0) / 30;
      return perDay === 0 ? p.stock >= 20 : p.stock / perDay > 180;
    })
    .sort((a, b) => b.stock - a.stock)
    .slice(0, 6)
    .map((p) => p.id);

  const pairs = bundlePairs({
    orders: orders.map((o) => o.orderItems.map((l) => l.productId)),
    customers: [...byCustomer.values()],
    bestSellers,
    slow,
    allowed: new Set(inStock.map((p) => p.id)),
    hidden,
  });

  // Cost per size: average liquid cost x size + packaging (the same rule the discount check uses).
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const pick = new Map(products.filter((p) => ids.includes(p.id)).map((p) => [p.id, p]));
  const skus = ids.flatMap((id) => pick.get(id)?.variants.map((v) => v.sku) ?? []);
  const [liquid, packaging] = await Promise.all([
    prisma.productCost.findMany({ where: { productId: { in: ids } }, select: { productId: true, avgCostPerUnit: true } }),
    prisma.variantPackagingCost.findMany({ where: { sku: { in: skus } }, select: { sku: true, totalCost: true } }),
  ]);
  const avg = new Map(liquid.map((l) => [l.productId, l.avgCostPerUnit]));
  const pack = new Map(packaging.map((p) => [p.sku, p.totalCost]));
  const notes = await followUps('BUNDLE', pairs.map((p) => pairKey(p.a, p.b)));

  const rows = pairs.flatMap((pair) => {
    const parts = [pair.a, pair.b].map((id) => {
      const p = pick.get(id);
      if (!p) return null;
      const sizes = p.variants.map((v) => {
        const a = avg.get(id) ?? 0;
        return { id: v.id, size: v.size, unit: v.unit, price: v.price, isDefault: v.isDefault, unitCost: a > 0 ? a * v.size + (pack.get(v.sku) ?? 0) : (v.costPrice ?? null) };
      });
      const size = bundleSize(sizes);
      return size ? { productId: id, name: p.name, slug: p.slug, image: p.primaryImage, variantId: size.id, size: size.size, unit: size.unit.toLowerCase(), price: size.price, unitCost: size.unitCost } : null;
    });
    if (parts.some((x) => !x)) return [];
    const both = parts as NonNullable<(typeof parts)[number]>[];
    const offer = bundleOffer(both, s.bundlePercent);
    const ref = pairKey(pair.a, pair.b);
    return [
      {
        ref,
        reason: pair.reason,
        count: pair.count,
        parts: both.map(({ unitCost: _cost, ...rest }) => rest),
        full: offer.full,
        price: offer.price,
        saving: offer.saving,
        aboveCost: offer.margin === null ? null : offer.margin > 0,
        // cost and margin are for the Super Admin's eyes only
        ...(showCost ? { cost: offer.cost, margin: offer.margin } : {}),
        last: notes.get(ref) ?? null,
      },
    ];
  });
  return { percent: s.bundlePercent, rows };
};

// ---------------------------------------------------------------- the page and the worker

const view = async (user: AuthUser) => {
  const now = new Date();
  const s = await loadSettings();
  const [c, r, st, b] = await Promise.all([calls(now, s), refills(now, s), restock(now, s), bundles(now, s, user.role === 'SUPER_ADMIN')]);
  return { generatedAt: now.toISOString(), settings: s, calls: c, refills: r, restock: st, bundles: b };
};

/** Counts and product names only (no customer names or numbers): what the morning briefing may mention. */
const summary = async (now = new Date()) => {
  const s = await loadSettings();
  const [c, r, st] = await Promise.all([calls(now, s), refills(now, s), restock(now, s)]);
  return {
    where: 'Admin panel > AI Daily Briefing > Grow sales (Calls, Refills, Restock, Bundles)',
    callsToMake: { ...c.counts, confirmedNotBooked: c.rows.filter((x) => x.last?.outcome === 'CONFIRMED').length },
    refillsDue: r.total,
    restock: {
      fixRecordFirst: st.rows.filter((x) => x.level === 'FIX').map((x) => x.name),
      orderNow: st.rows.filter((x) => x.level === 'NOW').map((x) => ({ name: x.name, daysLeft: x.daysLeft, suggest: x.suggest })),
      orderSoon: st.rows.filter((x) => x.level === 'SOON').length,
    },
  };
};

export const AiGrowthServices = { view, summary, recordFollowUp, saveSettings, loadSettings };
