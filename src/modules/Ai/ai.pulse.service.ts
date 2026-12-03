// AI watchdog: the figures the worker reads every 2 hours, the alerts it sends back, and "Seen it" in the admin panel.
// Counts and totals only: no customer names or phone numbers leave this file.
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import { dhakaDayStart } from '../../utils/dhakaTime';
import type { AuthUser } from '../../types';
import { getLastCourierSync } from '../Steadfast/courierSync';
import { dhakaYmd, ymdMinus } from './ai.pure';
import { ordersByChannel, stockWatch } from './ai.service';
import { alertOrder, median, nextStatus, pulseInput, toClear } from './ai.pulse.pure';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OFFLINE_PAYMENTS = ['CASH', 'OTHER'] as const;
const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Today so far (Dhaka), and what a normal day looked like by the same time. */
const pulseInputs = async (now = new Date()) => {
  const today = dhakaYmd(now);
  const start = dhakaDayStart(today);
  const elapsed = now.getTime() - start.getTime();
  const weekAgo = dhakaDayStart(ymdMinus(today, 7));

  const [todayOrders, sameTime, open, payments, stock, sold7, review, waiting, expiring] = await Promise.all([
    ordersByChannel(today, today),
    Promise.all(
      [1, 2, 3, 4, 5, 6, 7].map((i) => {
        const s = dhakaDayStart(ymdMinus(today, i));
        return prisma.order.count({ where: { orderSource: 'WEBSITE', orderTime: { gte: s, lte: new Date(s.getTime() + elapsed) } } });
      }),
    ),
    prisma.order.findMany({
      where: { orderSource: 'WEBSITE', status: { in: ['PENDING', 'PROCESSING'] } },
      select: { orderTime: true, consignmentId: true },
    }),
    prisma.payment.groupBy({
      by: ['status'],
      where: { provider: { notIn: [...OFFLINE_PAYMENTS] }, createdAt: { gte: weekAgo } },
      _count: { _all: true },
    }),
    stockWatch(today),
    prisma.stockLog.groupBy({ by: ['productId'], where: { reason: 'SALE', createdAt: { gte: weekAgo } }, _sum: { change: true } }),
    prisma.order.count({ where: { courierReview: { not: null } } }),
    prisma.aiAction.count({ where: { status: 'PROPOSED', expiresAt: { gt: now } } }),
    prisma.aiAction.count({ where: { status: 'PROPOSED', expiresAt: { gt: now, lte: new Date(now.getTime() + 6 * HOUR) } } }),
  ]);

  // Website orders still waiting to be booked with the courier, by age.
  const ages = open.filter((o) => !o.consignmentId).map((o) => (now.getTime() - o.orderTime.getTime()) / DAY);
  const unbooked = {
    total: ages.length,
    underOneDay: ages.filter((d) => d < 1).length,
    oneToSevenDays: ages.filter((d) => d >= 1 && d <= 7).length,
    olderThanSevenDays: ages.filter((d) => d > 7).length,
    oldestDays: ages.length ? Math.floor(Math.max(...ages)) : null,
  };

  const byState = Object.fromEntries(payments.map((p) => [p.status, p._count._all]));
  const attempts = payments.reduce((n, p) => n + p._count._all, 0);

  // Products sold in the last 7 days whose stock record is zero or below.
  const soldIds = sold7.map((r) => r.productId).filter((id): id is string => !!id);
  const soldNoStock = soldIds.length
    ? await prisma.product.findMany({ where: { id: { in: soldIds }, stock: { lte: 0 } }, select: { id: true, name: true, stock: true } })
    : [];
  const used7 = new Map(sold7.map((r) => [r.productId, Math.round(Math.abs(r._sum.change ?? 0))]));

  const last = getLastCourierSync();
  return {
    now: now.toISOString(),
    day: today,
    minutesIntoDay: Math.floor(elapsed / 60_000),
    orders: {
      today: todayOrders.channel,
      todayByStatus: todayOrders.rows.map((r) => ({ source: r.source, status: r.status, orders: r.orders })),
      websiteSoFar: todayOrders.channel.online.orders,
      websiteSameTimeLast7: sameTime,
      websiteTypicalSoFar: median(sameTime),
    },
    unbooked,
    onlinePaymentsLast7: { attempts, completed: byState.COMPLETED ?? 0, failed: byState.FAILED ?? 0, abandoned: (byState.INITIATED ?? 0) + (byState.CANCELED ?? 0) },
    stock: {
      unit: 'ml or gm of liquid, per product',
      soldWithNoStock: soldNoStock.map((p) => ({ id: p.id, name: p.name, stock: Math.round(p.stock), soldLast7: used7.get(p.id) ?? 0 })),
      runningLow: stock.selling
        .filter((r) => r.stock > 0 && r.coverDays !== null && r.coverDays <= 3)
        .map((r) => ({ id: r.id, name: r.name, stock: r.stock, coverDays: r.coverDays })),
    },
    courier: {
      lastSync: last ? { at: last.at, ok: last.ok, error: last.error ?? null } : null,
      ordersNeedingReview: review,
    },
    actions: { waiting, expiringWithin6h: expiring },
  };
};

const issues = (e: ZodError) => e.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');

/** One watchdog check arrives: alerts are opened, updated or cleared; the check itself is kept for the page. */
const receivePulse = async (raw: unknown) => {
  const parsed = pulseInput.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, `Pulse rejected: ${issues(parsed.error)}`);
  const p = parsed.data;
  const now = new Date();
  let opened = 0;

  for (const a of p.alerts) {
    const ex = await prisma.aiAlert.findUnique({ where: { key: a.key } });
    const status = nextStatus(ex, a.severity);
    const text = { code: a.code, severity: a.severity, title: a.title, detail: a.detail ?? null };
    if (!ex) {
      await prisma.aiAlert.create({ data: { key: a.key, ...text, status, firstSeenAt: now, lastSeenAt: now } });
      opened++;
      continue;
    }
    const reopened = ex.status !== status && status === 'OPEN';
    if (reopened) opened++;
    await prisma.aiAlert.update({
      where: { id: ex.id },
      data: {
        ...text,
        status,
        lastSeenAt: now,
        seenCount: ex.status === 'CLEARED' ? 1 : ex.seenCount + 1,
        ...(ex.status === 'CLEARED' ? { firstSeenAt: now, clearedAt: null } : {}),
        ...(reopened ? { ackedAt: null, ackedById: null, ackedByName: null } : {}),
      },
    });
  }

  const current = await prisma.aiAlert.findMany({ where: { status: { in: ['OPEN', 'ACKED'] } }, select: { id: true, key: true, code: true } });
  const gone = toClear(current, new Set(p.alerts.map((a) => a.key)), p.checked);
  if (gone.length) await prisma.aiAlert.updateMany({ where: { id: { in: gone.map((a) => a.id) } }, data: { status: 'CLEARED', clearedAt: now } });

  const pulse = await prisma.aiPulse.create({
    data: {
      at: now,
      day: p.day,
      figures: json(p.figures),
      note: p.note ?? null,
      model: p.model ?? null,
      costUsd: p.costUsd ?? null,
      problems: json(p.problems),
      alertCount: p.alerts.length,
    },
  });
  await prisma.aiPulse.deleteMany({ where: { at: { lt: new Date(now.getTime() - 60 * DAY) } } });
  return { pulseId: pulse.id, alerts: p.alerts.length, opened, cleared: gone.length };
};

/** The admin page: the latest check, the alerts that are open or seen, and what cleared in the last day. */
const view = async () => {
  const since = new Date(Date.now() - DAY);
  const [latest, active, cleared] = await Promise.all([
    prisma.aiPulse.findFirst({ orderBy: { at: 'desc' } }),
    prisma.aiAlert.findMany({ where: { status: { in: ['OPEN', 'ACKED'] } } }),
    prisma.aiAlert.findMany({ where: { status: 'CLEARED', clearedAt: { gte: since } }, orderBy: { clearedAt: 'desc' }, take: 20 }),
  ]);
  return { latest, alerts: active.sort(alertOrder), cleared };
};

/** "Seen it": the alert stays listed, quietly, until it clears or gets worse. */
const ack = async (id: string, user: AuthUser) => {
  const n = await prisma.aiAlert.updateMany({
    where: { id, status: 'OPEN' },
    data: { status: 'ACKED', ackedAt: new Date(), ackedById: user.id, ackedByName: user.name },
  });
  if (!n.count) throw new AppError(httpStatus.CONFLICT, 'This alert is already marked as seen, or it has cleared.');
  return prisma.aiAlert.findUnique({ where: { id } });
};

export const AiPulseServices = { pulseInputs, receivePulse, view, ack };
