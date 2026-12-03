// Weekly boardroom (Phase 3 stage 6): the week's figures for the AI worker, the review it sends back, and the
// moves the Super Admin ticks off. Figures come from the shop's own records; no customer details leave here.
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { getFinancialSummary } from '../Finance/finance.service';
import { ExpenseServices } from '../Expense/expense.service';
import { ordersByChannel, stockWatch } from './ai.service';
import { AiActionServices } from './ai.actions.service';
import { AiRadarServices } from './ai.radar.service';
import { dhakaYmd, ymdMinus } from './ai.pure';
import {
  CostRow,
  districtReturns,
  isCounted,
  isFriday,
  marginRows,
  mergeMoves,
  movePatch,
  repeatStats,
  StoredMove,
  weeklyPayload,
} from './ai.weekly.pure';

const DAY_MS = 86_400_000;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const range = (from: string, to: string) => ({ gte: dhakaDayStart(from), lte: dhakaDayEnd(to) });

// ---------------------------------------------------------------- figures

/** Item lines (price, cost, profit) of the orders placed between two Dhaka days; cancelled and returned left out. */
const itemCosts = async (from: string, to: string): Promise<CostRow[]> => {
  const orders = await prisma.order.findMany({ where: { orderTime: range(from, to) }, select: { id: true, status: true } });
  const ids = orders.filter((o) => isCounted(String(o.status))).map((o) => o.id);
  if (!ids.length) return [];
  return prisma.orderItemCost.findMany({
    where: { orderId: { in: ids } },
    select: { productId: true, comboId: true, quantity: true, totalRevenue: true, totalCost: true, profit: true, costMissing: true },
  });
};

/** What sold this week, with its margin, against the units of the week before. */
const products = async (from: string, to: string) => {
  const [rows, before] = await Promise.all([itemCosts(from, to), itemCosts(ymdMinus(from, 7), ymdMinus(to, 7))]);
  const pIds = [...new Set(rows.map((r) => r.productId).filter((x): x is string => !!x))];
  const cIds = [...new Set(rows.map((r) => r.comboId).filter((x): x is string => !!x))];
  const [ps, cs] = await Promise.all([
    pIds.length ? prisma.product.findMany({ where: { id: { in: pIds } }, select: { id: true, name: true } }) : [],
    cIds.length ? prisma.comboProduct.findMany({ where: { id: { in: cIds } }, select: { id: true, name: true } }) : [],
  ]);
  const names = new Map<string, string>([...ps, ...cs].map((x) => [x.id, x.name]));
  const all = marginRows(rows, names, before);
  const sum = (k: 'units' | 'sales' | 'profit' | 'costMissing') => all.reduce((s, r) => s + r[k], 0);
  const sales = sum('sales');
  const profit = sum('profit');
  return {
    items: all.length,
    units: sum('units'),
    sales,
    profit,
    marginPercent: sales > 0 ? Math.round((profit * 1000) / sales) / 10 : null,
    unitsSoldWithoutCost: sum('costMissing'),
    top: all.slice(0, 15),
    // the thinnest margins among items that sold at least twice
    thinnest: all
      .filter((r) => r.units >= 2 && r.marginPercent !== null)
      .sort((a, b) => (a.marginPercent ?? 0) - (b.marginPercent ?? 0))
      .slice(0, 5),
  };
};

/** New and returning buyers this week and the week before (told apart by mobile number). Counts only. */
const customers = async (from: string, to: string) => {
  const orders = await prisma.order.findMany({
    where: { orderTime: { gte: new Date(dhakaDayStart(from).getTime() - 730 * DAY_MS), lte: dhakaDayEnd(to) } },
    select: { phone: true, shipping: true, billing: true, orderTime: true, status: true },
  });
  const rows = orders.map((o) => ({ ...o, status: String(o.status) }));
  return {
    week: repeatStats(rows, dhakaDayStart(from), dhakaDayEnd(to)),
    weekBefore: repeatStats(rows, dhakaDayStart(ymdMinus(from, 7)), dhakaDayEnd(ymdMinus(to, 7))),
  };
};

/** Orders old enough to have settled (placed 8 weeks to 1 week before the week's end): handed to the courier, then
 *  delivered or back, per district; and how many were cancelled before they were ever shipped. */
const returns = async (weekEnd: string) => {
  const from = ymdMinus(weekEnd, 62);
  const to = ymdMinus(weekEnd, 7);
  const orders = await prisma.order.findMany({ where: { orderTime: range(from, to) }, select: { status: true, shipping: true, consignmentId: true } });
  const shipped = orders.filter((o) => o.consignmentId != null).map((o) => ({ status: String(o.status), shipping: o.shipping }));
  const notShipped = orders.filter((o) => o.consignmentId == null);
  return {
    from,
    to,
    placed: orders.length,
    cancelledBeforeShipping: notShipped.filter((o) => o.status === 'CANCELED' || o.status === 'RETURNED').length,
    neverShippedStillOpen: notShipped.filter((o) => isCounted(String(o.status)) && o.status !== 'DELIVERED' && o.status !== 'COMPLETED').length,
    ...districtReturns(shipped),
  };
};

/** Website orders placed per day (any status) and their value: what the worker compares before and after an ad change. */
const websiteDaily = async (from: string, to: string) => {
  const orders = await prisma.order.findMany({
    where: { orderSource: 'WEBSITE', orderTime: range(from, to) },
    select: { orderTime: true, amount: true, shippingCost: true },
  });
  const by: Record<string, { orders: number; amount: number }> = {};
  for (let d = from; d <= to; d = ymdMinus(d, -1)) by[d] = { orders: 0, amount: 0 };
  for (const o of orders) {
    const d = dhakaYmd(o.orderTime);
    if (!by[d]) continue;
    by[d].orders += 1;
    by[d].amount += Math.round(o.amount - (o.shippingCost ?? 0));
  }
  return by;
};

/** Units of one product sold (cancelled and returned left out) between two Dhaka days. */
const unitsOf = async (productId: string, from: string, to: string) =>
  (await itemCosts(from, to)).filter((r) => r.productId === productId).reduce((s, r) => s + r.quantity, 0);

type Payload = Record<string, unknown>;

/** Every proposal made, decided or carried out this week. A discount that ran is measured here (units before and
 *  during it); ad changes are measured by the worker, which has Meta's figures. */
const actionsThisWeek = async (from: string, to: string, today: string) => {
  const r = range(from, to);
  const rows = await prisma.aiAction.findMany({
    where: { OR: [{ createdAt: r }, { executedAt: r }, { decidedAt: r }] },
    orderBy: { createdAt: 'asc' },
    take: 100,
    select: { key: true, type: true, source: true, day: true, title: true, why: true, expect: true, status: true, payload: true, executedAt: true, decidedAt: true, revertedAt: true },
  });
  const lastDay = [to, ymdMinus(today, 1)].sort()[0];
  return Promise.all(
    rows.map(async (a) => {
      const p = (a.payload ?? {}) as Payload;
      let measured: Record<string, unknown> | null = null;
      if (a.type === 'CREATE_DISCOUNT' && a.status === 'EXECUTED' && a.executedAt && typeof p.productId === 'string') {
        const start = dhakaYmd(a.executedAt);
        const end = [typeof p.endDate === 'string' ? p.endDate : lastDay, lastDay].sort()[0];
        if (end >= start) {
          const days = Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;
          const [during, before] = await Promise.all([unitsOf(p.productId, start, end), unitsOf(p.productId, ymdMinus(start, days), ymdMinus(start, 1))]);
          measured = { days, unitsDuring: during, unitsSameDaysBefore: before };
        }
      }
      return {
        key: a.key,
        type: a.type,
        source: a.source,
        proposedOn: a.day,
        title: a.title,
        why: a.why,
        expect: a.expect,
        status: a.status,
        payload: a.type === 'RECORD_AD_SPEND' ? { day: p.day, spendUsd: p.spendUsd } : p,
        executedOn: a.executedAt ? dhakaYmd(a.executedAt) : null,
        decidedOn: a.decidedAt ? dhakaYmd(a.decidedAt) : null,
        undoneOn: a.revertedAt ? dhakaYmd(a.revertedAt) : null,
        measured,
      };
    }),
  );
};

const countBy = <T>(rows: T[], key: (r: T) => string) => rows.reduce<Record<string, number>>((m, r) => ((m[key(r)] = (m[key(r)] ?? 0) + 1), m), {});

/** The shop's own work this week: briefing tasks, growth-list calls, Page posts, watchdog alerts, inbox replies. */
const work = async (from: string, to: string) => {
  const r = range(from, to);
  const [tasks, followUps, posts, alerts, replies, drafts] = await Promise.all([
    prisma.aiTask.findMany({ where: { day: { gte: from, lte: to } }, select: { status: true, area: true } }),
    prisma.aiFollowUp.findMany({ where: { at: r }, select: { kind: true, outcome: true } }),
    prisma.aiDailyBriefing.findMany({ where: { day: { gte: from, lte: to } }, select: { pagePostStatus: true } }),
    prisma.aiAlert.findMany({ where: { firstSeenAt: r }, select: { code: true, severity: true, title: true } }),
    prisma.aiInboxReply.count({ where: { at: r, status: 'SENT' } }),
    prisma.aiInboxDraft.count({ where: { at: r } }),
  ]);
  return {
    briefingTasks: countBy(tasks, (t) => String(t.status)),
    growthFollowUps: countBy(followUps, (f) => `${f.kind} ${f.outcome}`),
    pagePosts: countBy(posts, (p) => String(p.pagePostStatus)),
    watchdogAlerts: {
      byCheck: countBy(alerts, (a) => a.code.split(':')[0]),
      bySeverity: countBy(alerts, (a) => a.severity),
      critical: alerts.filter((a) => a.severity === 'CRITICAL').slice(0, 8).map((a) => a.title),
    },
    inbox: { repliesSent: replies, aiDrafts: drafts },
  };
};

/** Everything the worker needs for one week's review (Saturday to Friday, Dhaka). */
const weeklyInputs = async (weekEnd: string) => {
  if (!isFriday(weekEnd)) throw new AppError(httpStatus.BAD_REQUEST, 'weekEnd must be a Friday (YYYY-MM-DD).');
  const today = dhakaYmd(new Date());
  if (weekEnd >= today) throw new AppError(httpStatus.BAD_REQUEST, 'That week has not ended yet.');
  const weekStart = ymdMinus(weekEnd, 6);
  const prevStart = ymdMinus(weekStart, 7);
  const prevEnd = ymdMinus(weekEnd, 7);
  const fourStart = ymdMinus(weekStart, 28);

  const [fWeek, fPrev, fFour, oWeek, oPrev, oFour, eWeek, ePrev, prods, buyers, back, stock, limits, actions, daily, done, last, radar] = await Promise.all([
    getFinancialSummary({ startDate: weekStart, endDate: weekEnd }),
    getFinancialSummary({ startDate: prevStart, endDate: prevEnd }),
    getFinancialSummary({ startDate: fourStart, endDate: prevEnd }),
    ordersByChannel(weekStart, weekEnd),
    ordersByChannel(prevStart, prevEnd),
    ordersByChannel(fourStart, prevEnd),
    ExpenseServices.getExpenseAnalytics({ startDate: weekStart, endDate: weekEnd }),
    ExpenseServices.getExpenseAnalytics({ startDate: prevStart, endDate: prevEnd }),
    products(weekStart, weekEnd),
    customers(weekStart, weekEnd),
    returns(weekEnd),
    stockWatch(weekEnd),
    AiActionServices.workerContext(),
    actionsThisWeek(weekStart, weekEnd, today),
    websiteDaily(ymdMinus(weekEnd, 34), weekEnd),
    work(weekStart, weekEnd),
    prisma.aiWeeklyReport.findUnique({ where: { weekEnd: prevEnd }, select: { headline: true, moves: true } }),
    AiRadarServices.forWeek(weekEnd),
  ]);

  return {
    weekStart,
    weekEnd,
    generatedAt: new Date().toISOString(),
    // `fourWeeksBefore` is the four weeks before this one taken together (divide by four for a usual week)
    finance: { week: fWeek, weekBefore: fPrev, fourWeeksBefore: fFour },
    orders: { week: oWeek, weekBefore: oPrev, fourWeeksBefore: oFour },
    expenses: { week: eWeek, weekBefore: ePrev },
    products: prods,
    customers: buyers,
    returns: back,
    stock,
    actionLimits: limits,
    actionsThisWeek: actions,
    websiteDaily: daily,
    work: done,
    lastWeek: last
      ? {
          headline: last.headline,
          moves: ((last.moves ?? []) as StoredMove[]).map((m) => ({ title: m.title, metric: m.metric, expect: m.expect, status: m.status, note: m.note })),
        }
      : null,
    // the competitor radar's newest night of the week (stage 7), or null when no shop is watched yet
    radar,
  };
};

// ---------------------------------------------------------------- the review

/** Store (or replace) a week's review. Moves someone already marked done or skipped keep that mark. */
const upsertReport = async (raw: unknown) => {
  const parsed = weeklyPayload.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(httpStatus.BAD_REQUEST, `Weekly review rejected: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const p = parsed.data;
  const existing = await prisma.aiWeeklyReport.findUnique({ where: { weekEnd: p.weekEnd } });
  const data = {
    weekStart: p.weekStart,
    headline: p.headline,
    summary: p.summary,
    sections: json(p.sections),
    scorecard: json(p.scorecard),
    moves: json(mergeMoves(p.moves, existing?.moves)),
    figures: json(p.figures),
    model: p.model ?? null,
    costUsd: p.costUsd ?? null,
  };
  const saved = existing
    ? await prisma.aiWeeklyReport.update({ where: { id: existing.id }, data })
    : await prisma.aiWeeklyReport.create({ data: { ...data, weekEnd: p.weekEnd } });
  return { id: saved.id, weekEnd: saved.weekEnd, replaced: !!existing };
};

const listReports = (limit: number) =>
  prisma.aiWeeklyReport.findMany({
    orderBy: { weekEnd: 'desc' },
    take: Math.min(52, Math.max(1, limit || 12)),
    select: { id: true, weekStart: true, weekEnd: true, headline: true, createdAt: true, costUsd: true },
  });

/** One week's review ("latest" for the newest), with the action cards its moves proposed. */
const getReport = async (weekEnd: string) => {
  const r =
    weekEnd === 'latest'
      ? await prisma.aiWeeklyReport.findFirst({ orderBy: { weekEnd: 'desc' } })
      : await prisma.aiWeeklyReport.findUnique({ where: { weekEnd } });
  if (!r) {
    throw new AppError(httpStatus.NOT_FOUND, weekEnd === 'latest' ? 'No weekly review yet. The first one comes on Saturday afternoon.' : `No weekly review for the week ending ${weekEnd}.`);
  }
  const keys = ((r.moves ?? []) as StoredMove[]).map((m) => m.actionKey).filter((k): k is string => !!k);
  const cards = keys.length
    ? await prisma.aiAction.findMany({ where: { key: { in: keys } }, select: { id: true, key: true, title: true, type: true, status: true } })
    : [];
  return { ...r, cards };
};

/** Mark one move done, skipped or open again. Refused when the review changed since it was read (a re-run). */
const updateMove = async (id: string, index: number, raw: unknown, user: AuthUser) => {
  const parsed = movePatch.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, parsed.error.issues.map((i) => i.message).join('; '));
  const r = await prisma.aiWeeklyReport.findUnique({ where: { id } });
  if (!r) throw new AppError(httpStatus.NOT_FOUND, 'Weekly review not found');
  const moves = [...((r.moves ?? []) as StoredMove[])];
  if (!Number.isInteger(index) || index < 0 || index >= moves.length) throw new AppError(httpStatus.NOT_FOUND, 'That move is not in this review.');
  const { status, note } = parsed.data;
  moves[index] = {
    ...moves[index],
    status,
    ...(note !== undefined ? { note: note || null } : {}),
    doneAt: status === 'OPEN' ? null : new Date().toISOString(),
    doneByName: status === 'OPEN' ? null : (user.name ?? null),
  };
  const n = await prisma.aiWeeklyReport.updateMany({ where: { id, updatedAt: r.updatedAt }, data: { moves: json(moves) } });
  if (!n.count) throw new AppError(httpStatus.CONFLICT, 'This review changed a moment ago. Refresh and try again.');
  return getReport(r.weekEnd);
};

export const AiWeeklyServices = { weeklyInputs, upsertReport, listReports, getReport, updateMove };
