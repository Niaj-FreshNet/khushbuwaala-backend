import { Prisma, ExpenseStatus } from '@prisma/client';
import { PrismaQueryBuilder } from '../../builder/QueryBuilder';
import { prisma } from '../../../prisma/client';
import httpStatus from 'http-status';
import AppError from '../../errors/AppError';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { nextRef } from '../../utils/shortRef';
import { EXPENSE_CATEGORY_VALUES, NOT_COST_CATEGORIES, UNCATEGORIZED, guessCategory } from './expense.constant';

const normalizeCategory = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  const v = String(value).toUpperCase();
  if (!EXPENSE_CATEGORY_VALUES.includes(v)) {
    throw new AppError(httpStatus.BAD_REQUEST, `Unknown expense category: ${value}`);
  }
  return v;
};

const createExpense = async (
  payload: {
    expenseTime: string;
    title: string;
    description?: string;
    amount: number;
    method: string;
    isPaid?: boolean;
    status?: ExpenseStatus;
    reference?: string;
    category?: string;
  },
  userId: string
) => {
  const { expenseTime, title, description, amount, method, isPaid, status, reference } = payload;
  const category = normalizeCategory(payload.category);
  if (!(Number(amount) > 0)) throw new AppError(httpStatus.BAD_REQUEST, 'Amount must be greater than 0');
  // No date = now; a date that can't be read is the caller's mistake (it used to crash with a 500)
  const when = expenseTime ? new Date(expenseTime) : new Date();
  if (Number.isNaN(when.getTime())) throw new AppError(httpStatus.BAD_REQUEST, 'Expense date is not valid');

  const expense = await prisma.expense.create({
    data: {
      ref: await nextRef('expense'),
      expenseTime: when,
      title,
      description: description || '',
      amount: Number(amount),
      method,
      isPaid: isPaid ?? false,
      status: status || 'PENDING',
      reference: reference || '',
      category,
      expenseById: userId,
    },
    include: {
      expenseBy: { select: { id: true, name: true } },
    },
  });

  return expense;
};

// ownerId: set for SALESMAN callers, who only see and update the expenses they recorded (A-25).
const getAllExpenses = async (queryParams: Record<string, unknown>, ownerId?: string) => {
  const { searchTerm, status, isPaid, method, dateFrom, dateTo, category, ...rest } = queryParams as {
    category?: string;
    searchTerm?: string;
    status?: string;
    isPaid?: string | boolean;
    method?: string;
    dateFrom?: string;
    dateTo?: string;
  };

  const queryBuilder = new PrismaQueryBuilder(rest);
  const prismaQuery = queryBuilder
    .buildWhere()
    .buildSort()
    .buildPagination()
    .getQuery();

  const where: Prisma.ExpenseWhereInput = {
    ...prismaQuery.where,
    ...(ownerId ? { expenseById: ownerId } : {}),
  };

  // Exact Match Filters
  if (status && status !== 'ALL') {
    where.status = status as ExpenseStatus;
  }

  if (method && method !== 'ALL') {
    where.method = method;
  }

  if (category && category !== 'ALL') {
    if (category === UNCATEGORIZED) {
      where.AND = [{ OR: [{ category: null }, { category: { isSet: false } }] }];
    } else {
      where.category = String(category).toUpperCase();
    }
  }

  if (isPaid !== undefined && isPaid !== 'ALL') {
    where.isPaid = isPaid === 'true' || isPaid === true;
  }

  // Financial Period Alignment
  if (dateFrom || dateTo) {
    // Calendar days in Bangladesh time (the server runs in UTC)
    where.expenseTime = {
      ...(dateFrom ? { gte: dhakaDayStart(String(dateFrom)) } : {}),
      ...(dateTo ? { lte: dhakaDayEnd(String(dateTo)) } : {}),
    };
  }

  // Fuzzy Search
  if (searchTerm && searchTerm.trim()) {
    const s = searchTerm.trim();
    const words = s.split(/\s+/).filter(Boolean);
    const asAmount = /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
    where.OR = [
      { ref: s.replace(/^#/, '') }, // the expense number
      { title: { contains: s, mode: 'insensitive' } },
      { description: { contains: s, mode: 'insensitive' } },
      { reference: { contains: s, mode: 'insensitive' } },
      { category: { contains: s, mode: 'insensitive' } },
      { method: { contains: s, mode: 'insensitive' } },
      // several words: each one may be in the title or the description ("courier box sheet")
      ...(words.length > 1 ? [{ AND: words.map((w) => ({ OR: [{ title: { contains: w, mode: 'insensitive' as const } }, { description: { contains: w, mode: 'insensitive' as const } }] })) }] : []),
      ...(asAmount !== null ? [{ amount: asAmount }] : []),
      {
        expenseBy: {
          name: { contains: s, mode: 'insensitive' },
        },
      },
    ];
  }

  // Default Sort if none provided
  const orderBy = prismaQuery.orderBy || { expenseTime: 'desc' as const };

  const data = await prisma.expense.findMany({
    ...prismaQuery,
    where,
    orderBy,
    include: {
      expenseBy: { select: { id: true, name: true } },
    },
  });

  const [meta, byPaid] = await Promise.all([
    queryBuilder.getPaginationMeta(() => prisma.expense.count({ where })),
    // Totals for every matching expense (the page used to add up only the rows it showed)
    prisma.expense.groupBy({ by: ['isPaid'], where, _count: { _all: true }, _sum: { amount: true } }),
  ]);
  // anything not marked paid counts as due (older records may have no isPaid at all)
  const add = (rows: typeof byPaid) => ({
    count: rows.reduce((s, g) => s + g._count._all, 0),
    amount: rows.reduce((s, g) => s + (g._sum.amount ?? 0), 0),
  });
  const paid = add(byPaid.filter((g) => g.isPaid === true));
  const due = add(byPaid.filter((g) => g.isPaid !== true));
  const summary = {
    totalCount: paid.count + due.count,
    totalAmount: paid.amount + due.amount,
    paidCount: paid.count,
    paidAmount: paid.amount,
    dueCount: due.count,
    dueAmount: due.amount,
  };

  return { meta, summary, data };
};

const getExpenseById = async (id: string, ownerId?: string) => {
  const expense = await prisma.expense.findUnique({
    where: { id },
    include: {
      expenseBy: { select: { id: true, name: true } },
    },
  });

  if (!expense || (ownerId && expense.expenseById !== ownerId)) throw new AppError(httpStatus.NOT_FOUND, 'Expense not found');

  return expense;
};

const updateExpenseStatus = async (
  id: string,
  payload: Partial<Pick<Prisma.ExpenseUpdateInput, 'status' | 'isPaid'>>,
  ownerId?: string
) => {
  if (ownerId) {
    const own = await prisma.expense.findFirst({ where: { id, expenseById: ownerId }, select: { id: true } });
    if (!own) throw new AppError(httpStatus.NOT_FOUND, 'Expense not found');
  }
  const data: Prisma.ExpenseUpdateInput = {};
  if (payload.status) data.status = payload.status as ExpenseStatus;
  if (typeof payload.isPaid === 'boolean') data.isPaid = payload.isPaid;

  const updated = await prisma.expense.update({
    where: { id },
    data,
    include: {
      expenseBy: { select: { id: true, name: true } },
    },
  });

  return updated;
};

// Full edit (admins): fix the amount, title, date, category, etc.
const updateExpense = async (id: string, payload: Record<string, unknown>) => {
  const existing = await prisma.expense.findUnique({ where: { id } });
  if (!existing) throw new AppError(httpStatus.NOT_FOUND, 'Expense not found');

  const data: Prisma.ExpenseUpdateInput = {};
  if (payload.title !== undefined) {
    const t = String(payload.title).trim();
    if (!t) throw new AppError(httpStatus.BAD_REQUEST, 'Title is required');
    data.title = t;
  }
  if (payload.description !== undefined) data.description = String(payload.description ?? '');
  if (payload.reference !== undefined) data.reference = String(payload.reference ?? '');
  if (payload.method !== undefined) data.method = String(payload.method);
  if (payload.amount !== undefined) {
    const a = Number(payload.amount);
    if (!(a > 0)) throw new AppError(httpStatus.BAD_REQUEST, 'Amount must be greater than 0');
    data.amount = a;
  }
  if (payload.expenseTime !== undefined) {
    const d = new Date(String(payload.expenseTime));
    if (Number.isNaN(d.getTime())) throw new AppError(httpStatus.BAD_REQUEST, 'Invalid expense time');
    data.expenseTime = d;
  }
  if (payload.category !== undefined) data.category = normalizeCategory(payload.category);
  if (payload.status !== undefined) {
    const st = String(payload.status).toUpperCase();
    if (!(Object.values(ExpenseStatus) as string[]).includes(st)) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Invalid status');
    }
    data.status = st as ExpenseStatus;
  }
  if (typeof payload.isPaid === 'boolean') data.isPaid = payload.isPaid;

  return prisma.expense.update({
    where: { id },
    data,
    include: { expenseBy: { select: { id: true, name: true } } },
  });
};

const deleteExpense = async (id: string) => {
  const expense = await prisma.expense.findUnique({ where: { id } });
  if (!expense) throw new AppError(httpStatus.NOT_FOUND, 'Expense not found');

  return await prisma.expense.delete({
    where: { id },
  });
};

const getExpenseAnalytics = async (queryParams: Record<string, unknown>) => {
  const { startDate, endDate } = queryParams as {
    startDate?: string;
    endDate?: string;
  };

  const where: Prisma.ExpenseWhereInput = {};

  if (startDate || endDate) {
    where.expenseTime = {
      ...(startDate ? { gte: dhakaDayStart(String(startDate)) } : {}),
      ...(endDate ? { lte: dhakaDayEnd(String(endDate)) } : {}),
    };
  }

  const [count, sum, byStatus, byCategory] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.aggregate({ where, _sum: { amount: true } }),
    prisma.expense.groupBy({
      by: ['status'],
      _count: { _all: true },
      _sum: { amount: true },
      where,
    }),
    prisma.expense.groupBy({
      by: ['category'],
      _count: { _all: true },
      _sum: { amount: true },
      where: { ...where, status: 'COMPLETED' },
    }),
  ]);

  const completed = byCategory.map((c) => ({ notCost: !!c.category && NOT_COST_CATEGORIES.includes(c.category), amount: c._sum.amount ?? 0 }));
  return {
    totalExpenses: count,
    totalAmount: sum._sum.amount ?? 0,
    // Completed only: business costs vs money out that is not a cost (staff advance, owner took, supplier)
    costAmount: completed.reduce((t, c) => t + (c.notCost ? 0 : c.amount), 0),
    notCostAmount: completed.reduce((t, c) => t + (c.notCost ? c.amount : 0), 0),
    byStatus,
    // Completed expenses per category
    byCategory: byCategory.map((c) => ({
      category: c.category ?? UNCATEGORIZED,
      count: c._count._all,
      amount: c._sum.amount ?? 0,
    })),
  };
};

// ---------------------------------------------------------------- quick add
const dhakaYmd = (d: Date) => new Date(d.getTime() + 6 * 3600_000).toISOString().slice(0, 10);
const titleKey = (t: string) => t.trim().toLowerCase().replace(/\s+/g, ' ');
/** "Advance: Araf", "Borrowed by Araf", "borrow from shihab" -> the person's name */
export const advanceName = (title: string): string | null => {
  const m = title.trim().match(/^(?:advance\s*:|borrowed\s+by|borrow(?:ed)?\s+from|loan\s*:)\s*([^\-–(,:]+)/i);
  if (!m) return null;
  const name = m[1].trim().replace(/\s+/g, ' ');
  if (!name || name.length > 30 || /khushbu/i.test(name)) return null; // the shop itself is not a person
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/**
 * What the Add Expense page needs to make daily entry quick: the things this shop records most
 * (last 365 days) with their usual category, method and last amount; the people who take
 * advances; today's and this month's totals; the latest entries. ownerId: a salesman sees only
 * their own entries.
 */
const getQuickPicks = async (ownerId?: string) => {
  const now = new Date();
  const today = dhakaYmd(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const own = ownerId ? { expenseById: ownerId } : {};
  const live = { ...own, status: { not: 'CANCELED' as const } };

  const [history, monthRows, recent] = await Promise.all([
    prisma.expense.findMany({
      where: { ...live, expenseTime: { gte: new Date(now.getTime() - 365 * 86400_000) } },
      orderBy: { expenseTime: 'desc' },
      take: 600,
      select: { title: true, category: true, method: true, amount: true, isPaid: true, expenseTime: true },
    }),
    prisma.expense.findMany({
      where: { ...live, expenseTime: { gte: dhakaDayStart(monthStart), lte: dhakaDayEnd(today) } },
      select: { amount: true, category: true, expenseTime: true },
    }),
    prisma.expense.findMany({
      where: own,
      orderBy: { id: 'desc' }, // newest entered first (ids grow with time; old rows may lack createdAt)
      take: 6,
      select: { id: true, ref: true, title: true, category: true, method: true, amount: true, isPaid: true, status: true, expenseTime: true },
    }),
  ]);

  // Group by title; newest row decides the spelling, category, method and amount
  type Pick = { title: string; category: string | null; method: string; lastAmount: number; isPaid: boolean; count: number; lastTime: Date };
  const picks = new Map<string, Pick>();
  const people = new Map<string, { name: string; count: number; lastTime: Date }>();
  for (const e of history) {
    const title = (e.title ?? '').trim();
    const name = advanceName(title);
    if (name || e.category === 'STAFF_ADVANCE') {
      if (name) {
        const k = name.toLowerCase();
        const p = people.get(k);
        if (p) p.count += 1;
        else people.set(k, { name, count: 1, lastTime: e.expenseTime });
      }
      continue; // advances are picked by person, not as a repeat title
    }
    const k = titleKey(title);
    if (!k) continue;
    const p = picks.get(k);
    if (p) {
      p.count += 1;
      if (!p.category && e.category) p.category = e.category;
    } else {
      picks.set(k, { title, category: e.category ?? null, method: e.method || 'cash', lastAmount: e.amount, isPaid: e.isPaid, count: 1, lastTime: e.expenseTime });
    }
  }
  const ageDays = (d: Date) => (now.getTime() - d.getTime()) / 86400_000;
  const topPicks = [...picks.values()]
    .filter((p) => p.count >= 2 || ageDays(p.lastTime) <= 45)
    .sort((a, b) => b.count - a.count || b.lastTime.getTime() - a.lastTime.getTime())
    .slice(0, 12);

  const notCost = (c: string | null) => !!c && NOT_COST_CATEGORIES.includes(c);
  const sum = (rows: { amount: number; category: string | null }[], wantNotCost: boolean) =>
    rows.reduce((t, r) => t + (notCost(r.category) === wantNotCost ? r.amount : 0), 0);
  const todayRows = monthRows.filter((r) => dhakaYmd(r.expenseTime) === today);

  let usdRate = 0;
  let metaVatPercent = 0;
  if (!ownerId) {
    // the dollar rate the AI uses for Meta ads (saved by the Super Admin), as a starting value
    const { AiActionServices } = await import('../Ai/ai.actions.service');
    const s = (await AiActionServices.getSettings()).settings;
    usdRate = s.usdBdtRate || 0;
    metaVatPercent = s.metaVatPercent || 0;
  }

  return {
    today,
    totals: {
      todayCost: sum(todayRows, false),
      todayNotCost: sum(todayRows, true),
      todayCount: todayRows.length,
      monthCost: sum(monthRows, false),
      monthNotCost: sum(monthRows, true),
      monthCount: monthRows.length,
    },
    picks: topPicks.map((p) => ({ title: p.title, category: p.category ?? guessCategory(p.title), method: p.method, lastAmount: p.lastAmount, isPaid: p.isPaid, count: p.count })),
    people: [...people.values()].sort((a, b) => b.count - a.count || b.lastTime.getTime() - a.lastTime.getTime()).slice(0, 10).map((p) => p.name),
    recent,
    usdRate,
    metaVatPercent,
  };
};

export const ExpenseServices = {
  getQuickPicks,
  createExpense,
  getAllExpenses,
  getExpenseById,
  updateExpenseStatus,
  updateExpense,
  deleteExpense,
  getExpenseAnalytics,
};