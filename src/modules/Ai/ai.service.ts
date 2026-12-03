// AI Daily Briefing: what the AI worker reads, what it writes, and the owner's approval to publish.
import axios from 'axios';
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import config from '../../config';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { getFinancialSummary } from '../Finance/finance.service';
import { ExpenseServices } from '../Expense/expense.service';
import { getLastCourierSync } from '../Steadfast/courierSync';
import { BriefingPayload, briefingPayload, postProblems, ymdMinus } from './ai.pure';
import { AiActionServices } from './ai.actions.service';
import { AiGrowthServices } from './ai.growth.service';

const ONLINE_SOURCES = new Set(['WEBSITE']);

/** Orders placed in a Dhaka date range, by channel and status. Totals only: no customer details. */
export const ordersByChannel = async (from: string, to: string) => {
  const rows = await prisma.order.groupBy({
    by: ['orderSource', 'status'],
    where: { orderTime: { gte: dhakaDayStart(from), lte: dhakaDayEnd(to) } },
    _count: { _all: true },
    _sum: { amount: true, shippingCost: true, discountAmount: true },
  });
  const channel = { online: { orders: 0, amount: 0 }, offline: { orders: 0, amount: 0 } };
  for (const r of rows) {
    const c = ONLINE_SOURCES.has(String(r.orderSource)) ? channel.online : channel.offline;
    c.orders += r._count._all;
    // Sales follow the admin's own rule: order amount without the delivery charge the customer pays.
    c.amount += (r._sum.amount ?? 0) - (r._sum.shippingCost ?? 0);
  }
  return {
    from,
    to,
    channel,
    rows: rows.map((r) => ({
      source: r.orderSource,
      status: r.status,
      orders: r._count._all,
      amount: r._sum.amount ?? 0,
      shipping: r._sum.shippingCost ?? 0,
      discount: r._sum.discountAmount ?? 0,
    })),
  };
};

/** Website orders old enough to have settled (placed 7 to 36 days before `day`): how many were delivered,
 *  lost before shipping or came back, and what the delivered ones earned. Totals only. */
const settledCohort = async (day: string) => {
  const from = ymdMinus(day, 36);
  const to = ymdMinus(day, 7);
  const orders = await prisma.order.findMany({
    where: { orderSource: 'WEBSITE', orderTime: { gte: dhakaDayStart(from), lte: dhakaDayEnd(to) } },
    select: { id: true, status: true, consignmentId: true, amount: true, shippingCost: true, discountAmount: true },
  });
  const sales = (o: (typeof orders)[number]) => o.amount - (o.shippingCost ?? 0);
  const delivered = orders.filter((o) => o.status === 'DELIVERED' || o.status === 'COMPLETED');
  const lost = orders.filter((o) => o.status === 'CANCELED' || o.status === 'RETURNED');
  const itemProfit = delivered.length
    ? await prisma.orderItemCost.aggregate({ where: { orderId: { in: delivered.map((o) => o.id) } }, _sum: { profit: true } })
    : null;
  return {
    from,
    to,
    placed: orders.length,
    delivered: delivered.length,
    lostBeforeShipping: lost.filter((o) => !o.consignmentId).length,
    cameBack: lost.filter((o) => !!o.consignmentId).length,
    stillOpen: orders.length - delivered.length - lost.length,
    deliveredSales: Math.round(delivered.reduce((s, o) => s + sales(o), 0)),
    // item profit (price minus liquid and packaging cost) less order-level discounts; before courier costs and overheads
    deliveredItemProfit: Math.round((itemProfit?._sum.profit ?? 0) - delivered.reduce((s, o) => s + (o.discountAmount ?? 0), 0)),
    lostSales: Math.round(lost.reduce((s, o) => s + sales(o), 0)),
  };
};

/** Stock against the last 30 days of sales, per product (stock is kept per product in its liquid unit, ml or gm). */
export const stockWatch = async (day: string) => {
  const from = ymdMinus(day, 29);
  const [products, used] = await Promise.all([
    prisma.product.findMany({ where: { published: true }, select: { id: true, name: true, slug: true, stock: true, supplier: true } }),
    prisma.stockLog.groupBy({
      by: ['productId'],
      where: { reason: 'SALE', createdAt: { gte: dhakaDayStart(from), lte: dhakaDayEnd(day) } },
      _sum: { change: true },
    }),
  ]);
  const use = new Map(used.map((u) => [u.productId, Math.abs(u._sum.change ?? 0)]));
  const rows = products.map((p) => {
    const used30 = Math.round(use.get(p.id) ?? 0);
    const stock = Math.round(p.stock);
    return { id: p.id, name: p.name, slug: p.slug, supplier: p.supplier, stock, used30, coverDays: used30 > 0 ? Math.max(0, Math.round(stock / (used30 / 30))) : null };
  });
  return {
    from,
    to: day,
    selling: rows.filter((r) => r.used30 > 0).sort((a, b) => b.used30 - a.used30).slice(0, 12),
    slow: rows.filter((r) => r.stock > 0 && (r.coverDays === null || r.coverDays > 180)).sort((a, b) => b.stock - a.stock).slice(0, 10),
    negative: rows.filter((r) => r.stock < 0),
    zeroStockCount: rows.filter((r) => r.stock <= 0).length,
  };
};

/** Everything the worker needs for one day's briefing, from the admin's own calculations. */
const dailyInputs = async (day: string) => {
  const w7 = ymdMinus(day, 6);
  const p7from = ymdMinus(day, 13);
  const p7to = ymdMinus(day, 7);
  const w30 = ymdMinus(day, 29);
  const monthStart = `${day.slice(0, 7)}-01`;

  const [fDay, f7, fPrev7, f30, fMonth, oDay, o7, oPrev7, eDay, e7, e30, reviewCount, payouts30, cohort, stock, actions] = await Promise.all([
    getFinancialSummary({ startDate: day, endDate: day }),
    getFinancialSummary({ startDate: w7, endDate: day }),
    getFinancialSummary({ startDate: p7from, endDate: p7to }),
    getFinancialSummary({ startDate: w30, endDate: day }),
    getFinancialSummary({ startDate: monthStart, endDate: day }),
    ordersByChannel(day, day),
    ordersByChannel(w7, day),
    ordersByChannel(p7from, p7to),
    ExpenseServices.getExpenseAnalytics({ startDate: day, endDate: day }),
    ExpenseServices.getExpenseAnalytics({ startDate: w7, endDate: day }),
    ExpenseServices.getExpenseAnalytics({ startDate: w30, endDate: day }),
    prisma.order.count({ where: { courierReview: { not: null } } }),
    prisma.courierPayout.aggregate({
      where: { paidAt: { gte: dhakaDayStart(w30), lte: dhakaDayEnd(day) } },
      _count: { _all: true },
      _sum: { amount: true, charges: true, dueBills: true, total: true, parcelCount: true },
    }),
    settledCohort(day),
    stockWatch(day),
    AiActionServices.workerContext(),
  ]);
  // Counts only (no customer details): the lists themselves are in the admin panel.
  const growth = await AiGrowthServices.summary().catch(() => null);

  return {
    day,
    generatedAt: new Date().toISOString(),
    finance: { day: fDay, last7: f7, previous7: fPrev7, last30: f30, monthToDate: fMonth },
    orders: { day: oDay, last7: o7, previous7: oPrev7 },
    expenses: { day: eDay, last7: e7, last30: e30 },
    cohort,
    stock,
    actions,
    growth,
    courier: {
      ordersNeedingReview: reviewCount,
      lastSync: getLastCourierSync(),
      payoutsLast30: { count: payouts30._count._all, ...payouts30._sum },
    },
  };
};

const withTasks = { tasks: { orderBy: [{ priority: 'asc' as const }, { createdAt: 'asc' as const }] } };

/** Store (or replace) the worker's briefing for a day. A post the owner already acted on is left alone,
 *  and so are tasks someone already marked done or skipped. */
const upsertBriefing = async (raw: unknown) => {
  const parsed = briefingPayload.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(httpStatus.BAD_REQUEST, `Briefing rejected: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const p: BriefingPayload = parsed.data;

  const existing = await prisma.aiDailyBriefing.findUnique({ where: { day: p.day } });
  const postLocked = !!existing && ['PUBLISHING', 'PUBLISHED', 'SKIPPED'].includes(existing.pagePostStatus);

  let post: Prisma.AiDailyBriefingUpdateInput = {};
  if (!postLocked) {
    if (!p.pagePost) {
      post = { pagePostStatus: 'NONE', pagePostProduct: null, pagePostCaption: null, pagePostImageUrl: null, pagePostHeldReason: null };
    } else {
      const problems = postProblems(p.pagePost.caption, p.pagePost.imageUrl, config.cloud_name);
      const held = [p.pagePost.heldReason, ...problems].filter((x): x is string => !!x);
      post = {
        pagePostStatus: held.length ? 'HELD' : 'DRAFT',
        pagePostProduct: p.pagePost.product || null,
        pagePostCaption: p.pagePost.caption,
        pagePostImageUrl: p.pagePost.imageUrl,
        pagePostHeldReason: held.length ? held.join('; ') : null,
        pagePostError: null,
      };
    }
  }

  const base = {
    dataDay: p.dataDay,
    headline: p.headline,
    summary: p.summary,
    decisions: p.decisions as Prisma.InputJsonValue,
    figures: p.figures as Prisma.InputJsonValue,
    model: p.model ?? null,
    costUsd: p.costUsd ?? null,
  };

  return prisma.$transaction(async (tx) => {
    const briefing = existing
      ? await tx.aiDailyBriefing.update({ where: { id: existing.id }, data: { ...base, ...post } })
      : await tx.aiDailyBriefing.create({ data: { ...base, ...(post as Omit<Prisma.AiDailyBriefingCreateInput, 'day'>), day: p.day } });
    await tx.aiTask.deleteMany({ where: { briefingId: briefing.id, status: 'OPEN' } });
    if (p.tasks.length) {
      await tx.aiTask.createMany({
        data: p.tasks.map((t) => ({
          briefingId: briefing.id,
          day: p.day,
          title: t.title,
          detail: t.detail || null,
          area: t.area,
          priority: t.priority,
        })),
      });
    }
    return tx.aiDailyBriefing.findUniqueOrThrow({ where: { id: briefing.id }, include: withTasks });
  });
};

const listBriefings = async (limit: number) =>
  prisma.aiDailyBriefing.findMany({
    orderBy: { day: 'desc' },
    take: Math.min(60, Math.max(1, limit || 14)),
    select: { id: true, day: true, headline: true, pagePostStatus: true, createdAt: true, costUsd: true },
  });

const getBriefing = async (day: string) => {
  const b = await prisma.aiDailyBriefing.findUnique({ where: { day }, include: withTasks });
  if (!b) throw new AppError(httpStatus.NOT_FOUND, `No AI briefing for ${day} yet.`);
  return b;
};

const updateTask = async (id: string, body: { status?: unknown; note?: unknown }, userId: string) => {
  const status = body.status;
  if (status !== 'OPEN' && status !== 'DONE' && status !== 'SKIPPED') {
    throw new AppError(httpStatus.BAD_REQUEST, 'status must be OPEN, DONE or SKIPPED');
  }
  const note = typeof body.note === 'string' ? body.note.slice(0, 1000) : undefined;
  return prisma.aiTask.update({
    where: { id },
    data: {
      status,
      ...(note !== undefined ? { note } : {}),
      doneAt: status === 'OPEN' ? null : new Date(),
      doneById: status === 'OPEN' ? null : userId,
    },
  });
};

/** The owner edits the caption before publishing. The same checks run again. */
const editPost = async (id: string, caption: unknown) => {
  if (typeof caption !== 'string') throw new AppError(httpStatus.BAD_REQUEST, 'caption is required');
  const b = await prisma.aiDailyBriefing.findUnique({ where: { id } });
  if (!b) throw new AppError(httpStatus.NOT_FOUND, 'Briefing not found');
  if (!['DRAFT', 'HELD', 'FAILED'].includes(b.pagePostStatus)) {
    throw new AppError(httpStatus.CONFLICT, `This post can no longer be edited (it is ${b.pagePostStatus.toLowerCase()}).`);
  }
  const problems = postProblems(caption, b.pagePostImageUrl, config.cloud_name);
  return prisma.aiDailyBriefing.update({
    where: { id },
    data: {
      pagePostCaption: caption,
      pagePostStatus: problems.length ? 'HELD' : 'DRAFT',
      pagePostHeldReason: problems.length ? problems.join('; ') : null,
      pagePostError: null,
    },
    include: withTasks,
  });
};

const skipPost = async (id: string) => {
  const n = await prisma.aiDailyBriefing.updateMany({
    where: { id, pagePostStatus: { in: ['DRAFT', 'HELD', 'FAILED'] } },
    data: { pagePostStatus: 'SKIPPED' },
  });
  if (!n.count) throw new AppError(httpStatus.CONFLICT, 'This post cannot be skipped now.');
  return getBriefingById(id);
};

const getBriefingById = (id: string) => prisma.aiDailyBriefing.findUniqueOrThrow({ where: { id }, include: withTasks });

const graphError = (e: unknown): string => {
  if (axios.isAxiosError(e)) {
    const data = e.response?.data as { error?: { message?: string } } | undefined;
    return data?.error?.message || e.message;
  }
  return e instanceof Error ? e.message : 'unknown error';
};

/** "Approve & Publish": the Super Admin's click is the approval. Posts the photo once, as the Page. */
const publishPost = async (id: string, userId: string) => {
  const pageId = process.env.FB_PAGE_ID;
  const token = process.env.FB_PAGE_ACCESS_TOKEN;
  const version = process.env.FB_GRAPH_VERSION || 'v23.0';
  if (!pageId || !token) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'Page publishing is not set up on the server (FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN).');
  }
  const b = await prisma.aiDailyBriefing.findUnique({ where: { id } });
  if (!b) throw new AppError(httpStatus.NOT_FOUND, 'Briefing not found');
  const problems = postProblems(b.pagePostCaption ?? '', b.pagePostImageUrl, config.cloud_name);
  if (problems.length) throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, `Not published: ${problems.join('; ')}`);

  // Only one click can win: the post moves to PUBLISHING before Facebook is called.
  const claimed = await prisma.aiDailyBriefing.updateMany({
    where: { id, pagePostStatus: { in: ['DRAFT', 'FAILED'] } },
    data: { pagePostStatus: 'PUBLISHING', approvedById: userId, approvedAt: new Date(), pagePostError: null },
  });
  if (!claimed.count) throw new AppError(httpStatus.CONFLICT, `This post is ${b.pagePostStatus.toLowerCase()} and cannot be published.`);

  try {
    const form = new URLSearchParams({ url: b.pagePostImageUrl as string, caption: b.pagePostCaption as string, access_token: token });
    const res = await axios.post(`https://graph.facebook.com/${version}/${pageId}/photos`, form, { timeout: 60_000 });
    const data = res.data as { id?: string; post_id?: string };
    return prisma.aiDailyBriefing.update({
      where: { id },
      data: { pagePostStatus: 'PUBLISHED', pagePostId: data.post_id || data.id || null, publishedAt: new Date() },
      include: withTasks,
    });
  } catch (e) {
    const msg = graphError(e).slice(0, 500);
    await prisma.aiDailyBriefing.update({ where: { id }, data: { pagePostStatus: 'FAILED', pagePostError: msg } });
    throw new AppError(httpStatus.BAD_GATEWAY, `Facebook refused the post: ${msg}`);
  }
};

export const AiServices = {
  dailyInputs,
  upsertBriefing,
  listBriefings,
  getBriefing,
  getBriefingById,
  updateTask,
  editPost,
  skipPost,
  publishPost,
};
