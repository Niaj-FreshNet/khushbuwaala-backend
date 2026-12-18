// Customer records (Phase 1 of KHUSHBUWAALA_CUSTOMER_JOURNEY_PLAN.md): one record per person, linked by
// mobile number, rebuilt from orders and accounts. Orders, accounts and payments are only READ here;
// the only collections written are customer_profiles, customer_notes, customer_follow_ups and
// (the offers switch) message_opt_outs.
import httpStatus from 'http-status';
import { Prisma, type CustomerProfile } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { nextRef } from '../../utils/shortRef';
import { errorMessage } from '../../utils/errorInfo';
import { bdPhone } from '../Messaging/messaging.render';
import { asAddress } from '../../types/records';
import {
  DAY, STAGE_LABELS, STAGE_RULES, accountKeyOf, ageGroupOf, cleanTags, isStage, isVip, orderKey, orderPhone, parseBirthday,
  stageOf, statsHashOf, statsOf, type AccountForProfile, type OrderForProfile, type ProfileStats, type Stage,
} from './customer.pure';

const notMerged: Prisma.CustomerProfileWhereInput = { OR: [{ mergedInto: null }, { mergedInto: { isSet: false } }] };

// ── Indexes ─────────────────────────────────────────────────────────────────────────────────────
/** Unique key per person and unique short number (made here, never by `prisma db push`). */
export async function ensureCustomerIndexes(): Promise<void> {
  await prisma.$runCommandRaw({
    createIndexes: 'customer_profiles',
    indexes: [
      { key: { key: 1 }, name: 'key_1', unique: true },
      { key: { ref: 1 }, name: 'ref_1', unique: true, partialFilterExpression: { ref: { $type: 'string' } } },
      { key: { phones: 1 }, name: 'phones_1' },
      { key: { userIds: 1 }, name: 'userIds_1' },
    ],
  });
}

// ── Rebuild ─────────────────────────────────────────────────────────────────────────────────────
export type RebuildResult = {
  dryRun: boolean;
  people: number;
  created: number;
  updated: number;
  unchanged: number;
  emptied: number;
  ordersLinked: number;
  ordersNotLinked: number; // no usable mobile number and no account
  phoneRefused: number;
  stages: Record<string, number>;
  ms: number;
};

let running: Promise<RebuildResult> | null = null;
let lastRebuildAt = 0;

async function doRebuild(dryRun: boolean): Promise<RebuildResult> {
  const t0 = Date.now();
  const now = new Date();
  const [profiles, accounts, orders, products] = await Promise.all([
    prisma.customerProfile.findMany({ select: { id: true, key: true, phones: true, userIds: true, mergedInto: true, vip: true, statsHash: true, orders: true, lastActivityAt: true } }),
    prisma.user.findMany({ where: { role: 'USER' }, select: { id: true, name: true, email: true, phone: true, address: true, district: true, createdAt: true } }),
    prisma.order.findMany({
      select: { id: true, status: true, amount: true, orderTime: true, orderSource: true, name: true, phone: true, email: true, address: true, shipping: true, customerId: true, cartItems: true, phoneRefused: true },
    }),
    prisma.product.findMany({ select: { id: true, name: true } }),
  ]);
  const productName = new Map(products.map((p) => [p.id, p.name]));

  // Numbers and accounts that belong to an existing (active) profile, merges included
  const active = profiles.filter((p) => !p.mergedInto);
  const phoneOwner = new Map<string, string>();
  const accountOwner = new Map<string, string>();
  for (const p of active) {
    for (const ph of p.phones) phoneOwner.set(ph, p.key);
    for (const u of p.userIds) accountOwner.set(u, p.key);
  }

  const groups = new Map<string, { orders: OrderForProfile[]; accounts: AccountForProfile[]; phones: Set<string> }>();
  const group = (key: string) => {
    let g = groups.get(key);
    if (!g) { g = { orders: [], accounts: [], phones: new Set() }; groups.set(key, g); }
    return g;
  };
  const accountKey = new Map<string, string>();
  for (const a of accounts) {
    const key = accountKeyOf(a, phoneOwner, accountOwner);
    accountKey.set(a.id, key);
    const g = group(key);
    g.accounts.push(a);
    const p = bdPhone(a.phone);
    if (p) g.phones.add(p);
  }
  let ordersLinked = 0, ordersNotLinked = 0, phoneRefused = 0;
  for (const o of orders) {
    if (o.phoneRefused) phoneRefused++;
    const key = orderKey(o, phoneOwner, accountKey);
    if (!key) { ordersNotLinked++; continue; }
    ordersLinked++;
    const g = group(key);
    g.orders.push(o);
    const p = orderPhone(o);
    if (p) g.phones.add(p);
  }

  const byKey = new Map(active.map((p) => [p.key, p]));
  const byAccount = new Map<string, (typeof active)[number]>();
  for (const p of active) for (const u of p.userIds) byAccount.set(u, p);

  const result: RebuildResult = { dryRun, people: groups.size, created: 0, updated: 0, unchanged: 0, emptied: 0, ordersLinked, ordersNotLinked, phoneRefused, stages: {}, ms: 0 };
  const seen = new Set<string>();

  for (const [key, g] of groups) {
    // the record this person already has: same key, else one of their accounts' record (a key that changed)
    const existing = byKey.get(key) ?? g.accounts.map((a) => byAccount.get(a.id)).find((p) => p && !seen.has(p.id));
    const stats = statsOf(g.orders, g.accounts, (id) => productName.get(id), now);
    const vip = existing?.vip ?? false;
    const stage = stageOf(stats, vip, now);
    result.stages[stage] = (result.stages[stage] ?? 0) + 1;
    // the key's own number first, then the rest (merged numbers stay on the record)
    const phones = [...new Set([...(key.startsWith('8801') ? [key] : []), ...(existing?.phones ?? []), ...g.phones])];
    const hash = statsHashOf(stats, stage, phones);
    if (existing) {
      seen.add(existing.id);
      if (existing.statsHash === hash && existing.key === key) { result.unchanged++; continue; }
      result.updated++;
      if (!dryRun) await prisma.customerProfile.update({ where: { id: existing.id }, data: { key, phones, stage, statsHash: hash, statsAt: now, ...statsData(stats) } });
    } else {
      result.created++;
      if (!dryRun) {
        try {
          await prisma.customerProfile.create({
            data: { key, phones, stage, statsHash: hash, statsAt: now, mergedInto: null, vip: false, tags: [], ref: await nextRef('customer'), ...statsData(stats) },
          });
        } catch (e) {
          // another rebuild made it a moment ago: the next run fills it in
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        }
      }
    }
  }
  // records nobody belongs to any more (an order's number was corrected): emptied, notes kept
  for (const p of active) {
    if (seen.has(p.id) || groups.has(p.key)) continue;
    if (p.orders === 0 && p.statsHash === 'empty') continue;
    result.emptied++;
    if (!dryRun) {
      await prisma.customerProfile.update({
        where: { id: p.id },
        data: { orders: 0, spent: 0, orders12m: 0, spent12m: 0, openOrders: 0, canceled: 0, returned: 0, orderIds: [], productIds: [], stage: 'NO_ORDER', statsHash: 'empty', statsAt: now },
      });
    }
  }
  result.ms = Date.now() - t0;
  return result;
}

const statsData = (s: ProfileStats) => ({
  name: s.name, email: s.email, district: s.district, address: s.address,
  orders: s.orders, spent: s.spent, orders12m: s.orders12m, spent12m: s.spent12m,
  openOrders: s.openOrders, canceled: s.canceled, returned: s.returned,
  firstOrderAt: s.firstOrderAt, lastOrderAt: s.lastOrderAt, lastActivityAt: s.lastActivityAt, accountSince: s.accountSince,
  channels: s.channels, userIds: s.userIds, orderIds: s.orderIds, productIds: s.productIds,
  favourites: s.favourites as unknown as Prisma.InputJsonValue,
  sizes: s.sizes as unknown as Prisma.InputJsonValue,
});

/** Rebuild every record from orders and accounts (one at a time; a second call waits for the first). */
export async function rebuildProfiles(opts: { dryRun?: boolean } = {}): Promise<RebuildResult> {
  if (opts.dryRun) return doRebuild(true);
  if (running) return running;
  running = doRebuild(false)
    .then((r) => { lastRebuildAt = Date.now(); return r; })
    .finally(() => { running = null; });
  return running;
}

/** Records are at most `maxAgeMs` old when staff look at them. */
export async function ensureFresh(maxAgeMs = 2 * 60_000): Promise<void> {
  if (Date.now() - lastRebuildAt < maxAgeMs) return;
  await rebuildProfiles();
}

/** Every 10 minutes (production only), and once shortly after start. */
export function startCustomerSchedule(): void {
  if (process.env.NODE_ENV !== 'production' || process.env.CUSTOMERS_REBUILD === '0') return;
  const run = () => void rebuildProfiles().catch((e) => console.error('[customers] rebuild', errorMessage(e)));
  setTimeout(run, 30_000).unref();
  setInterval(run, 10 * 60_000).unref();
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────
const days = (d: Date | null | undefined, now: number) => (d ? Math.floor((now - d.getTime()) / DAY) : null);

const optedOutSet = async (contacts: string[]) =>
  new Set((contacts.length ? await prisma.messageOptOut.findMany({ where: { contact: { in: contacts } }, select: { contact: true } }) : []).map((o) => o.contact));

const contactsOf = (p: Pick<CustomerProfile, 'phones' | 'email'>) => [...p.phones, ...(p.email ? [p.email] : [])];

/** One row of the list (and of the order-list badge). */
const rowOf = (p: CustomerProfile, optedOut: Set<string>, now: number) => ({
  id: p.id,
  ref: p.ref,
  name: p.name,
  phone: p.phones[0] ? `0${p.phones[0].slice(3)}` : null,
  phones: p.phones.map((x) => `0${x.slice(3)}`),
  email: p.email,
  district: p.district,
  stage: p.stage,
  stageLabel: isStage(p.stage) ? STAGE_LABELS[p.stage] : p.stage,
  vip: isVip(p, p.vip),
  vipMarked: p.vip,
  orders: p.orders,
  spent: p.spent,
  spent12m: p.spent12m,
  avgOrder: p.orders ? Math.round(p.spent / p.orders) : 0,
  openOrders: p.openOrders,
  firstOrderAt: p.firstOrderAt,
  lastOrderAt: p.lastOrderAt,
  daysSinceOrder: days(p.lastOrderAt, now),
  channels: p.channels,
  hasAccount: p.userIds.length > 0,
  tags: p.tags,
  offers: !contactsOf(p).some((c) => optedOut.has(c)),
  createdAt: p.createdAt,
});

export type CustomerListQuery = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) ? n : null; };
const list = (v: unknown) => str(v).split(',').map((x) => x.trim()).filter(Boolean);

const SORTS: Record<string, (a: CustomerProfile, b: CustomerProfile) => number> = {
  recent: (a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0),
  lastOrder: (a, b) => (b.lastOrderAt?.getTime() ?? 0) - (a.lastOrderAt?.getTime() ?? 0),
  spent: (a, b) => b.spent - a.spent,
  spent12m: (a, b) => b.spent12m - a.spent12m,
  orders: (a, b) => b.orders - a.orders,
  name: (a, b) => (a.name ?? '').localeCompare(b.name ?? ''),
  newest: (a, b) => (b.firstOrderAt?.getTime() ?? b.createdAt.getTime()) - (a.firstOrderAt?.getTime() ?? a.createdAt.getTime()),
};

/**
 * The customer list: search, filters and sorting over every record, totals of the whole result,
 * stage counts with every other filter on. `all=1` returns every row (for the CSV export, max 5000).
 */
export async function listCustomers(q: CustomerListQuery) {
  await ensureFresh();
  const now = Date.now();
  const all = await prisma.customerProfile.findMany({ where: notMerged });
  const optedOut = new Set((await prisma.messageOptOut.findMany({ select: { contact: true } })).map((o) => o.contact));

  const search = str(q.searchTerm).toLowerCase().replace(/^#/, '');
  const digits = search.replace(/\D/g, '').replace(/^(880|0)/, '');
  const stages = list(q.stage).filter(isStage);
  const channels = list(q.channel).map((c) => c.toUpperCase());
  const districts = list(q.district).map((d) => d.toLowerCase());
  const tag = str(q.tag).toLowerCase();
  const minSpent = num(q.minSpent), maxSpent = num(q.maxSpent), minOrders = num(q.minOrders);
  const lastFrom = num(q.lastOrderMinDays), lastTo = num(q.lastOrderMaxDays);
  const productId = str(q.productId);
  const account = str(q.account); // yes | no
  const offers = str(q.offers); // yes | no
  const vipOnly = str(q.vip) === 'yes';

  const matchesExceptStage = (p: CustomerProfile) => {
    if (search) {
      const hit = (p.name ?? '').toLowerCase().includes(search)
        || (p.email ?? '').includes(search)
        || (p.ref ?? '') === search
        || (digits.length >= 4 && p.phones.some((ph) => ph.slice(3).includes(digits)))
        || p.tags.some((t) => t.toLowerCase().includes(search));
      if (!hit) return false;
    }
    if (channels.length && !channels.some((c) => p.channels.includes(c))) return false;
    if (districts.length && !districts.some((d) => (p.district ?? '').toLowerCase().includes(d))) return false;
    if (tag && !p.tags.some((t) => t.toLowerCase() === tag)) return false;
    if (minSpent !== null && p.spent < minSpent) return false;
    if (maxSpent !== null && p.spent > maxSpent) return false;
    if (minOrders !== null && p.orders < minOrders) return false;
    const d = days(p.lastOrderAt, now);
    if (lastFrom !== null && (d === null || d < lastFrom)) return false;
    if (lastTo !== null && (d === null || d > lastTo)) return false;
    if (productId && !p.productIds.includes(productId)) return false;
    if (account === 'yes' && !p.userIds.length) return false;
    if (account === 'no' && p.userIds.length) return false;
    const allowed = !contactsOf(p).some((c) => optedOut.has(c));
    if (offers === 'yes' && !allowed) return false;
    if (offers === 'no' && allowed) return false;
    if (vipOnly && !isVip(p, p.vip)) return false;
    return true;
  };

  const base = all.filter(matchesExceptStage);
  const stageCounts: Record<string, number> = {};
  for (const p of base) stageCounts[p.stage] = (stageCounts[p.stage] ?? 0) + 1;
  const rows = stages.length ? base.filter((p) => stages.includes(p.stage as Stage)) : base;
  rows.sort(SORTS[str(q.sort)] ?? SORTS.recent);

  const summary = {
    total: rows.length,
    buyers: rows.filter((p) => p.orders > 0).length,
    orders: rows.reduce((s, p) => s + p.orders, 0),
    spent: rows.reduce((s, p) => s + p.spent, 0),
    repeatBuyers: rows.filter((p) => p.orders > 1).length,
    vip: rows.filter((p) => isVip(p, p.vip)).length,
  };

  const exportAll = str(q.all) === '1';
  const limit = exportAll ? 5000 : Math.min(100, Math.max(1, num(q.limit) ?? 20));
  const page = exportAll ? 1 : Math.max(1, num(q.page) ?? 1);
  const slice = rows.slice((page - 1) * limit, page * limit);
  return {
    meta: { page, limit, total: rows.length, totalPage: Math.max(1, Math.ceil(rows.length / limit)) },
    summary,
    counts: { stage: stageCounts },
    data: slice.map((p) => rowOf(p, optedOut, now)),
    rules: STAGE_RULES,
  };
}

/** A record by its id, its short number, or a linked account's id (old links used the account id). */
async function findProfile(idOrRef: string): Promise<CustomerProfile> {
  const v = idOrRef.trim().replace(/^#/, '');
  let p: CustomerProfile | null = null;
  if (/^[a-f0-9]{24}$/.test(v)) {
    p = await prisma.customerProfile.findFirst({ where: { id: v } })
      ?? await prisma.customerProfile.findFirst({ where: { AND: [notMerged, { userIds: { has: v } }] } });
  } else if (/^\d{6}$/.test(v)) {
    p = await prisma.customerProfile.findFirst({ where: { ref: v } });
  } else {
    const ph = bdPhone(v);
    if (ph) p = await prisma.customerProfile.findFirst({ where: { AND: [notMerged, { phones: { has: ph } }] } });
  }
  if (!p) throw new AppError(httpStatus.NOT_FOUND, 'Customer not found');
  if (p.mergedInto) {
    const target = await prisma.customerProfile.findFirst({ where: { id: p.mergedInto } });
    if (target) return target;
  }
  return p;
}

type TimelineItem = { at: Date; kind: 'ORDER' | 'MESSAGE' | 'REVIEW' | 'WISHLIST' | 'NOTE' | 'FOLLOW_UP' | 'ACCOUNT' | 'AI_CHAT'; title: string; detail?: string | null; link?: string | null; tone?: string };

/** The customer page: the record, every order, messages, reviews, wishlist, AI chats, notes and follow-ups. */
export async function getCustomer(idOrRef: string) {
  await ensureFresh();
  const p = await findProfile(idOrRef);
  const now = new Date();
  const contacts = contactsOf(p);
  const [orders, messages, reviews, wishlist, chats, notes, followUps, optedOut, merged] = await Promise.all([
    p.orderIds.length
      ? prisma.order.findMany({
        where: { id: { in: p.orderIds } },
        select: { id: true, invoice: true, orderTime: true, status: true, amount: true, orderSource: true, platform: true, isPaid: true, cartItems: true, shipping: true },
        orderBy: { orderTime: 'desc' },
      })
      : [],
    prisma.messageLog.findMany({
      where: { OR: [...(p.orderIds.length ? [{ orderId: { in: p.orderIds } }] : []), ...(contacts.length ? [{ to: { in: contacts } }] : [])] },
      select: { id: true, event: true, channel: true, status: true, subject: true, body: true, invoice: true, sentAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.review.findMany({
      where: { OR: [...(p.orderIds.length ? [{ orderId: { in: p.orderIds } }] : []), ...(p.userIds.length ? [{ userId: { in: p.userIds } }] : [])] },
      select: { id: true, rating: true, comment: true, isPublished: true, createdAt: true, product: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    p.userIds.length
      ? prisma.wishlist.findMany({ where: { userId: { in: p.userIds } }, select: { createdAt: true, product: { select: { id: true, name: true, slug: true } } }, orderBy: { createdAt: 'desc' } })
      : [],
    p.userIds.length
      ? prisma.consultantChat.findMany({ where: { userId: { in: p.userIds }, preview: false }, select: { id: true, createdAt: true, updatedAt: true, messageCount: true, picks: true }, orderBy: { updatedAt: 'desc' }, take: 20 })
      : [],
    prisma.customerNote.findMany({ where: { profileId: p.id }, orderBy: { createdAt: 'desc' } }),
    prisma.customerFollowUp.findMany({ where: { profileId: p.id }, orderBy: { dueAt: 'asc' } }),
    optedOutSet(contacts),
    prisma.customerProfile.findMany({ where: { mergedInto: p.id }, select: { id: true, ref: true, name: true, phones: true } }),
  ]);
  const productIds = new Set<string>();
  for (const o of orders) for (const l of Array.isArray(o.cartItems) ? o.cartItems : []) {
    const id = l && typeof l === 'object' && !Array.isArray(l) ? (l as Record<string, unknown>).productId : null;
    if (typeof id === 'string') productIds.add(id);
  }
  const names = new Map((await prisma.product.findMany({ where: { id: { in: [...productIds] } }, select: { id: true, name: true } })).map((x) => [x.id, x.name]));
  const orderRows = orders.map((o) => {
    const items = (Array.isArray(o.cartItems) ? o.cartItems : []).flatMap((l) => {
      if (!l || typeof l !== 'object' || Array.isArray(l)) return [];
      const r = l as Record<string, unknown>;
      const size = Number(r.size) > 0 ? `${Number(r.size)} ${typeof r.unit === 'string' ? r.unit : 'ml'}` : '';
      return [{ name: names.get(String(r.productId)) ?? 'Removed product', size, quantity: Number(r.quantity) || 1 }];
    });
    return { id: o.id, invoice: o.invoice, orderTime: o.orderTime, status: o.status, amount: o.amount, source: o.orderSource, platform: o.platform, isPaid: o.isPaid, items, district: asAddress(o.shipping).district ?? null };
  });

  const timeline: TimelineItem[] = [
    ...orderRows.map((o): TimelineItem => ({
      at: o.orderTime, kind: 'ORDER', title: `Order #${o.invoice} · ${o.status.toLowerCase()} · ৳${Math.round(o.amount ?? 0).toLocaleString('en-US')}`,
      detail: o.items.map((i) => `${i.name}${i.size ? ` ${i.size}` : ''}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', '),
      link: `/orders/${o.id}`, tone: o.status,
    })),
    ...messages.map((m): TimelineItem => ({
      at: m.sentAt ?? m.createdAt, kind: 'MESSAGE', title: `${m.channel.toLowerCase()} · ${m.event.replace(/_/g, ' ')} · ${m.status.toLowerCase()}`,
      detail: (m.subject || m.body || '').slice(0, 160),
    })),
    ...reviews.map((r): TimelineItem => ({ at: r.createdAt, kind: 'REVIEW', title: `Review ${r.rating}★ · ${r.product?.name ?? ''}${r.isPublished ? '' : ' (not published)'}`, detail: r.comment.slice(0, 200), link: '/reviews' })),
    ...wishlist.map((w): TimelineItem => ({ at: w.createdAt, kind: 'WISHLIST', title: `Saved to wishlist · ${w.product?.name ?? ''}` })),
    ...chats.map((c): TimelineItem => ({ at: c.updatedAt, kind: 'AI_CHAT', title: `Khushbuwaala AI chat · ${c.messageCount} messages`, detail: c.picks.length ? `Suggested: ${c.picks.slice(-4).join(', ')}` : null })),
    ...notes.map((n): TimelineItem => ({ at: n.createdAt, kind: 'NOTE', title: `Note by ${n.byName ?? 'staff'}`, detail: n.text })),
    ...followUps.filter((f) => f.status !== 'OPEN').map((f): TimelineItem => ({ at: f.doneAt ?? f.updatedAt, kind: 'FOLLOW_UP', title: `Follow-up ${f.status === 'DONE' ? 'done' : 'cancelled'}${f.doneByName ? ` by ${f.doneByName}` : ''}: ${f.reason}`, detail: f.outcome })),
    ...(p.accountSince ? [{ at: p.accountSince, kind: 'ACCOUNT' as const, title: 'Created a shop account' }] : []),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return {
    ...rowOf(p, optedOut, now.getTime()),
    address: p.address,
    accountSince: p.accountSince,
    canceled: p.canceled,
    returned: p.returned,
    orders12m: p.orders12m,
    favourites: p.favourites ?? [],
    sizes: p.sizes ?? [],
    birthday: p.birthday ? p.birthday.toISOString().slice(0, 10) : null,
    ageGroup: ageGroupOf(p.birthday, now),
    accounts: p.userIds.length ? await prisma.user.findMany({ where: { id: { in: p.userIds } }, select: { id: true, email: true, createdAt: true, isVerified: true } }) : [],
    optedOutContacts: contacts.filter((c) => optedOut.has(c)),
    orderList: orderRows,
    notes,
    followUps: followUps.filter((f) => f.status === 'OPEN'),
    mergedFrom: merged.map((m) => ({ ...m, phones: m.phones.map((x) => `0${x.slice(3)}`) })),
    timeline: timeline.slice(0, 200),
    rules: STAGE_RULES,
  };
}

// ── Staff changes ───────────────────────────────────────────────────────────────────────────────
export async function updateCustomer(idOrRef: string, body: Record<string, unknown>) {
  const p = await findProfile(idOrRef);
  const data: Prisma.CustomerProfileUpdateInput = {};
  if ('vip' in body) data.vip = body.vip === true;
  if ('tags' in body) data.tags = cleanTags(body.tags);
  if ('birthday' in body) {
    const b = parseBirthday(body.birthday, new Date());
    if (b === 'invalid') throw new AppError(httpStatus.BAD_REQUEST, 'Birthday must be a real date (year-month-day), not in the future');
    data.birthday = b;
  }
  if (!Object.keys(data).length) throw new AppError(httpStatus.BAD_REQUEST, 'Nothing to change');
  const saved = await prisma.customerProfile.update({ where: { id: p.id }, data });
  if ('vip' in data) {
    // the VIP mark changes the stage straight away
    const stage = stageOf({ orders: saved.orders, openOrders: saved.openOrders, lastOrderAt: saved.lastOrderAt, spent12m: saved.spent12m }, saved.vip, new Date());
    if (stage !== saved.stage) await prisma.customerProfile.update({ where: { id: p.id }, data: { stage, statsHash: null } });
  }
  return { id: p.id };
}

const actorName = (u?: AuthUser | null) => u?.name || u?.email || 'Staff';

export async function addNote(idOrRef: string, body: Record<string, unknown>, user?: AuthUser | null) {
  const p = await findProfile(idOrRef);
  const text = str(body.text).slice(0, 1000);
  if (!text) throw new AppError(httpStatus.BAD_REQUEST, 'Write the note first');
  return prisma.customerNote.create({ data: { profileId: p.id, text, byId: user?.id ?? null, byName: actorName(user) } });
}

export async function deleteNote(noteId: string, user?: AuthUser | null) {
  const n = await prisma.customerNote.findFirst({ where: { id: noteId } });
  if (!n) throw new AppError(httpStatus.NOT_FOUND, 'Note not found');
  if (n.byId !== user?.id && user?.role !== 'SUPER_ADMIN') throw new AppError(httpStatus.FORBIDDEN, 'Only the person who wrote a note (or the Super Admin) can remove it');
  await prisma.customerNote.delete({ where: { id: n.id } });
  return { id: n.id };
}

export async function addFollowUp(idOrRef: string, body: Record<string, unknown>, user?: AuthUser | null) {
  const p = await findProfile(idOrRef);
  const reason = str(body.reason).slice(0, 300);
  if (!reason) throw new AppError(httpStatus.BAD_REQUEST, 'Say why to contact them');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(body.dueDate));
  if (!m) throw new AppError(httpStatus.BAD_REQUEST, 'Pick the day to contact them');
  // 10:00 in Dhaka on that day
  const dueAt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 4, 0));
  if (Number.isNaN(dueAt.getTime())) throw new AppError(httpStatus.BAD_REQUEST, 'Pick the day to contact them');
  return prisma.customerFollowUp.create({ data: { profileId: p.id, dueAt, reason, status: 'OPEN', byId: user?.id ?? null, byName: actorName(user) } });
}

export async function updateFollowUp(id: string, body: Record<string, unknown>, user?: AuthUser | null) {
  const f = await prisma.customerFollowUp.findFirst({ where: { id } });
  if (!f) throw new AppError(httpStatus.NOT_FOUND, 'Follow-up not found');
  const status = str(body.status).toUpperCase();
  if (!['DONE', 'CANCELED', 'OPEN'].includes(status)) throw new AppError(httpStatus.BAD_REQUEST, 'Status must be DONE, CANCELED or OPEN');
  return prisma.customerFollowUp.update({
    where: { id },
    data: status === 'OPEN'
      ? { status, doneAt: null, doneById: null, doneByName: null, outcome: null }
      : { status, outcome: str(body.outcome).slice(0, 300) || null, doneAt: new Date(), doneById: user?.id ?? null, doneByName: actorName(user) },
  });
}

/** Follow-ups: due (today or earlier), upcoming, or done in the last 30 days. */
export async function listFollowUps(scope: string) {
  const endOfToday = new Date(Date.now() + 6 * 3600e3); // Dhaka is UTC+6
  endOfToday.setUTCHours(23, 59, 59, 999);
  const end = new Date(endOfToday.getTime() - 6 * 3600e3);
  const where: Prisma.CustomerFollowUpWhereInput =
    scope === 'upcoming' ? { status: 'OPEN', dueAt: { gt: end } }
      : scope === 'done' ? { status: { in: ['DONE', 'CANCELED'] }, doneAt: { gte: new Date(Date.now() - 30 * DAY) } }
        : { status: 'OPEN', dueAt: { lte: end } };
  const rows = await prisma.customerFollowUp.findMany({ where, orderBy: scope === 'done' ? { doneAt: 'desc' } : { dueAt: 'asc' }, take: 300 });
  const profiles = new Map((await prisma.customerProfile.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.profileId))] } } })).map((p) => [p.id, p]));
  const dueCount = scope === 'due' || !scope ? rows.length : await prisma.customerFollowUp.count({ where: { status: 'OPEN', dueAt: { lte: end } } });
  return {
    dueCount,
    data: rows.map((r) => {
      const p = profiles.get(r.profileId);
      return { ...r, customer: p ? { id: p.id, ref: p.ref, name: p.name, phone: p.phones[0] ? `0${p.phones[0].slice(3)}` : null, stage: p.stage, stageLabel: isStage(p.stage) ? STAGE_LABELS[p.stage] : p.stage, vip: isVip(p, p.vip) } : null };
    }),
  };
}

/** Offers on or off for all of this person's numbers and email (order messages always go). */
export async function setOffers(idOrRef: string, allow: boolean) {
  const p = await findProfile(idOrRef);
  const contacts = contactsOf(p);
  if (!contacts.length) throw new AppError(httpStatus.BAD_REQUEST, 'This customer has no number or email');
  if (allow) await prisma.messageOptOut.deleteMany({ where: { contact: { in: contacts } } });
  else {
    const have = await optedOutSet(contacts);
    for (const c of contacts.filter((x) => !have.has(x))) await prisma.messageOptOut.create({ data: { contact: c, reason: 'Set by staff on the customer page' } });
  }
  return { offers: allow };
}

/**
 * Two records that are one person (two numbers): `fromId` goes into `intoId`. Orders are never
 * changed; the merged record keeps `mergedInto` and its numbers move, so the next rebuild puts
 * all orders on one record. Notes and follow-ups move too.
 */
export async function mergeCustomers(intoIdOrRef: string, fromIdOrRef: string) {
  const into = await findProfile(intoIdOrRef);
  const from = await findProfile(fromIdOrRef);
  if (into.id === from.id) throw new AppError(httpStatus.BAD_REQUEST, 'That is the same customer');
  await prisma.$transaction([
    prisma.customerProfile.update({ where: { id: from.id }, data: { mergedInto: into.id, stage: 'MERGED', statsHash: null } }),
    prisma.customerProfile.update({
      where: { id: into.id },
      data: {
        phones: [...new Set([...into.phones, ...from.phones])],
        userIds: [...new Set([...into.userIds, ...from.userIds])],
        tags: cleanTags([...into.tags, ...from.tags]),
        vip: into.vip || from.vip,
        birthday: into.birthday ?? from.birthday,
        statsHash: null,
      },
    }),
    prisma.customerNote.updateMany({ where: { profileId: from.id }, data: { profileId: into.id } }),
    prisma.customerFollowUp.updateMany({ where: { profileId: from.id }, data: { profileId: into.id } }),
  ]);
  lastRebuildAt = 0;
  await rebuildProfiles();
  return { id: into.id };
}

/** Sale form: who is this number? (showroom staff too; no notes text beyond the latest one) */
export async function lookupByPhone(raw: string) {
  const ph = bdPhone(raw);
  if (!ph) throw new AppError(httpStatus.BAD_REQUEST, 'Enter an 11-digit mobile number');
  await ensureFresh(5 * 60_000);
  const p = await prisma.customerProfile.findFirst({ where: { AND: [notMerged, { phones: { has: ph } }] } });
  if (!p || (!p.orders && !p.openOrders && !p.userIds.length)) return null;
  const now = Date.now();
  const [note, openFollowUps] = await Promise.all([
    prisma.customerNote.findFirst({ where: { profileId: p.id }, orderBy: { createdAt: 'desc' }, select: { text: true, byName: true, createdAt: true } }),
    prisma.customerFollowUp.count({ where: { profileId: p.id, status: 'OPEN' } }),
  ]);
  return {
    ...rowOf(p, new Set(), now),
    address: p.address,
    favourites: p.favourites ?? [],
    sizes: p.sizes ?? [],
    latestNote: note,
    openFollowUps,
  };
}

/** Order lists: stage and order count next to each customer's name (by the number on the order). */
export async function badgesForPhones(phones: string[]) {
  const clean = [...new Set(phones.map((x) => bdPhone(x)).filter((x): x is string => !!x))];
  const out = new Map<string, { id: string; ref: string | null; stage: string; stageLabel: string; orders: number; vip: boolean }>();
  if (!clean.length) return out;
  try {
    const rows = await prisma.customerProfile.findMany({
      where: { AND: [notMerged, { phones: { hasSome: clean } }] },
      select: { id: true, ref: true, stage: true, orders: true, vip: true, spent12m: true, phones: true },
    });
    for (const r of rows) {
      const badge = { id: r.id, ref: r.ref, stage: r.stage, stageLabel: isStage(r.stage) ? STAGE_LABELS[r.stage] : r.stage, orders: r.orders, vip: isVip(r, r.vip) };
      for (const ph of r.phones) out.set(ph, badge);
    }
  } catch (e) {
    console.error('[customers] badges', errorMessage(e)); // a badge must never break an order list
  }
  return out;
}

export const CustomerServices = {
  rebuildProfiles, ensureFresh, listCustomers, getCustomer, updateCustomer, addNote, deleteNote, addFollowUp, updateFollowUp,
  listFollowUps, setOffers, mergeCustomers, lookupByPhone, badgesForPhones,
};
