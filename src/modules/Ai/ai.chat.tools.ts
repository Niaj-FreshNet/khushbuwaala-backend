// The AI chat's tools (Phase 3 stage 4). Seven read the shop's own figures; three only *propose* a change, which
// becomes an action card the Super Admin approves (or not) in AI Daily Briefing > Actions. No tool returns a
// customer's name, phone number or address, and no tool changes anything by itself.
import type Anthropic from '@anthropic-ai/sdk';
import { ZodError, z } from 'zod';
import { prisma } from '../../../prisma/client';
import type { AuthUser } from '../../types';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { getFinancialSummary } from '../Finance/finance.service';
import { EXPENSE_CATEGORIES } from '../Expense/expense.constant';
import { ymdMinus } from './ai.pure';
import { OPEN_STATUSES } from './ai.actions.pure';
import { AiActionServices } from './ai.actions.service';
import { AiGrowthServices } from './ai.growth.service';
import { campaignResults, getCampaign, metaAdsConfig, metaAdsReady, metaError } from './ai.meta';
import { ordersByChannel, stockWatch } from './ai.service';
import { isProposeTool, proposalFromTool, rangeInput, rangeProblem, rankProducts } from './ai.chat.pure';

/** `readOnly`: proposals are refused (used for a test run that must not create cards). */
export type ToolCtx = { user: AuthUser; today: string; now: Date; readOnly?: boolean };
export type ToolOutcome = { content: string; isError?: boolean; actionId?: string };

const RANGE = {
  from: { type: 'string', description: 'First day, YYYY-MM-DD (Dhaka)' },
  to: { type: 'string', description: 'Last day, YYYY-MM-DD (Dhaka), inclusive' },
} as const;
const WHY = {
  why: { type: 'string', description: 'One or two plain sentences: why, from the figures you read' },
  expect: { type: 'string', description: 'What should happen if it works, and by when' },
} as const;

export const CHAT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'sales_and_profit',
    description:
      'Sales, orders and profit for a date range, from the admin panel\'s own ledger. Money in taka. grossSales = item prices; revenue = grossSales less coupon discounts; ' +
      'grossProfit = revenue less product cost (liquid + packaging); netProfit also takes off courier costs (returns, free shipping, cash-on-delivery fee) and the expenses recorded in Expenses. ' +
      'Canceled orders are left out; delivery charges paid by customers are not sales. orders.website = orders placed on the website, orders.other = showroom, wholesale and manual sales.',
    input_schema: { type: 'object', properties: RANGE, required: ['from', 'to'], additionalProperties: false },
  },
  {
    name: 'top_products',
    description:
      'Products (and combos) ranked by revenue, units or profit for a date range, from sold items (canceled and returned orders left out). Profit and margin are null when some units were sold with no cost on file.',
    input_schema: {
      type: 'object',
      properties: {
        ...RANGE,
        sortBy: { type: 'string', enum: ['revenue', 'units', 'profit'] },
        channel: { type: 'string', enum: ['all', 'website', 'other'], description: 'website orders only, everything else, or all (default)' },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
      required: ['from', 'to', 'sortBy'],
      additionalProperties: false,
    },
  },
  {
    name: 'product_details',
    description:
      'Look up products by (part of) the name: ids, stock (kept per product in ml or gm), how much sold in the last 7 and 30 days, days of stock left, supplier, and each size with price, cost and margin. Use the ids it returns when proposing a discount.',
    input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Part of the product name, e.g. "kathgolap"' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'stock_overview',
    description:
      'Stock against the last 30 days of sales: best sellers with days of stock left, slow stock (over 180 days of cover or not selling), products with a negative stock record, and the restock list (order now / soon, suggested amounts).',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'expenses',
    description: 'Expenses recorded in the admin panel for a date range, by category, in taka (canceled ones left out), with how much is still unpaid.',
    input_schema: { type: 'object', properties: RANGE, required: ['from', 'to'], additionalProperties: false },
  },
  {
    name: 'ads_results',
    description:
      'Meta (Facebook/Instagram) ad results per campaign for a date range, in US dollars: spend, impressions, reach, link clicks, purchases and Messenger chats started, ' +
      'plus the website orders placed in the same days, the live state and daily budget of the campaigns the shop allows changes on, and the limits for a budget change.',
    input_schema: { type: 'object', properties: RANGE, required: ['from', 'to'], additionalProperties: false },
  },
  {
    name: 'shop_status',
    description:
      'What needs attention now: the watchdog\'s open alerts, action cards waiting for approval, the growth lists (orders to call, refills due, restock), and the latest morning briefing\'s headline and decisions.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'propose_budget_change',
    description:
      'Propose changing a campaign\'s daily budget. This does NOT change anything: it creates a card the owner must approve in AI Daily Briefing > Actions, where the limits (highest budget, biggest step, days between increases) are checked again. ' +
      'Use only when the owner asks for it or agrees. Take campaignId and the current budget from ads_results.',
    input_schema: {
      type: 'object',
      properties: {
        campaignId: { type: 'string' },
        fromDailyUsd: { type: 'number', description: 'The budget now, in dollars' },
        toDailyUsd: { type: 'number', description: 'The new budget, in dollars, at most two decimals' },
        ...WHY,
      },
      required: ['campaignId', 'fromDailyUsd', 'toDailyUsd', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_ad_status',
    description:
      'Propose pausing or restarting a campaign or one ad. This does NOT change anything: it creates a card the owner must approve in AI Daily Briefing > Actions. Use only when the owner asks for it or agrees.',
    input_schema: {
      type: 'object',
      properties: {
        level: { type: 'string', enum: ['campaign', 'ad'] },
        objectId: { type: 'string', description: 'The campaign or ad id' },
        to: { type: 'string', enum: ['PAUSED', 'ACTIVE'] },
        ...WHY,
      },
      required: ['level', 'objectId', 'to', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_discount',
    description:
      'Propose a discount (on the whole order with a coupon code, on one product, or on one size). This does NOT create it: it creates a card the owner must approve in AI Daily Briefing > Actions, which checks it against the limits (largest percent or taka off, longest run) and refuses a price below cost. ' +
      'Use only when the owner asks for it or agrees. Take productId / variantId from product_details. Dates are YYYY-MM-DD.',
    input_schema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['ORDER', 'PRODUCT', 'VARIANT'] },
        productId: { type: 'string', description: 'For PRODUCT or VARIANT' },
        variantId: { type: 'string', description: 'For VARIANT' },
        code: { type: 'string', description: 'Coupon code (4 to 20 letters, digits or dashes); needed for ORDER' },
        type: { type: 'string', enum: ['percentage', 'fixed'] },
        value: { type: 'number', description: 'Percent off, or taka off for fixed' },
        maxUsage: { type: 'integer', description: 'How many times it may be used' },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
        ...WHY,
      },
      required: ['scope', 'type', 'value', 'endDate', 'why'],
      additionalProperties: false,
    },
  },
];

// ---------------------------------------------------------------- helpers

const round = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : null);
const issues = (e: ZodError) => e.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
const out = (data: unknown): ToolOutcome => ({ content: JSON.stringify(data) });
const fail = (message: string): ToolOutcome => ({ content: message, isError: true });

const readRange = (raw: unknown, ctx: ToolCtx) => {
  const r = rangeInput.safeParse(raw);
  if (!r.success) throw new Error(issues(r.error));
  const problem = rangeProblem(r.data.from, r.data.to, ctx.today);
  if (problem) throw new Error(problem);
  return { from: r.data.from, to: r.data.to > ctx.today ? ctx.today : r.data.to };
};

const soldWhere = (from: string, to: string) => ({ reason: 'SALE', createdAt: { gte: dhakaDayStart(from), lte: dhakaDayEnd(to) } });

// ---------------------------------------------------------------- the read tools

const salesAndProfit = async (raw: unknown, ctx: ToolCtx) => {
  const { from, to } = readRange(raw, ctx);
  const [fin, orders] = await Promise.all([getFinancialSummary({ startDate: from, endDate: to }), ordersByChannel(from, to)]);
  const byStatus: Record<string, number> = {};
  for (const r of orders.rows) byStatus[String(r.status)] = (byStatus[String(r.status)] ?? 0) + r.orders;
  const m = fin.metrics;
  return out({
    from,
    to,
    orders: {
      website: { orders: orders.channel.online.orders, sales: round(orders.channel.online.amount) },
      other: { orders: orders.channel.offline.orders, sales: round(orders.channel.offline.amount) },
      byStatus,
      note: 'orders and sales here count every order placed, by status; the money figures below leave canceled and returned orders out',
    },
    money: {
      grossSales: round(m.grossSales),
      couponDiscounts: round(m.totalOrderDiscounts),
      revenue: round(m.totalRevenue),
      productCost: round(m.totalCOGS),
      grossProfit: round(m.grossProfit),
      grossMarginPercent: m.grossMarginPercentage,
      courierCosts: round(m.totalFulfillmentCosts),
      expenses: round(m.totalOperatingExpenses),
      netProfit: round(m.netProfit),
      netMarginPercent: m.netMarginPercentage,
      stockBought: round(m.totalInventoryInvestment),
    },
    counted: {
      validOrders: fin.breakdown.orderCount,
      returned: fin.breakdown.returnedCount,
      itemsSoldWithoutCost: fin.breakdown.missingCostItemCount,
      ordersNotInLedgerYet: fin.breakdown.unsyncedOrderCount,
    },
  });
};

const topProductsInput = z
  .object({
    from: z.string(),
    to: z.string(),
    sortBy: z.enum(['revenue', 'units', 'profit']),
    channel: z.enum(['all', 'website', 'other']).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const topProducts = async (raw: unknown, ctx: ToolCtx) => {
  const p = topProductsInput.parse(raw);
  const { from, to } = readRange({ from: p.from, to: p.to }, ctx);
  const channel = p.channel ?? 'all';
  const orders = await prisma.order.findMany({
    where: {
      orderTime: { gte: dhakaDayStart(from), lte: dhakaDayEnd(to) },
      status: { notIn: ['CANCELED', 'RETURNED'] },
      ...(channel === 'website' ? { orderSource: 'WEBSITE' as const } : channel === 'other' ? { orderSource: { not: 'WEBSITE' as const } } : {}),
    },
    select: { id: true },
  });
  if (!orders.length) return out({ from, to, channel, products: [], note: 'no orders in these days' });
  const items = await prisma.orderItemCost.findMany({
    where: { orderId: { in: orders.map((o) => o.id) } },
    select: { productId: true, comboId: true, quantity: true, totalRevenue: true, profit: true, costMissing: true },
  });
  const ranked = rankProducts(items, p.sortBy, p.limit ?? 10);
  const ids = (kind: 'product' | 'combo') => ranked.filter((r) => r.kind === kind).map((r) => r.id);
  const [products, combos] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids('product') } }, select: { id: true, name: true } }),
    prisma.comboProduct.findMany({ where: { id: { in: ids('combo') } }, select: { id: true, name: true } }),
  ]);
  const name = new Map([...products, ...combos].map((x) => [x.id, x.name]));
  return out({
    from,
    to,
    channel,
    sortBy: p.sortBy,
    ordersCounted: orders.length,
    products: ranked.map((r) => ({ name: name.get(r.id) ?? '(deleted product)', kind: r.kind, units: r.units, revenue: r.revenue, profit: r.profit, marginPercent: r.marginPercent })),
  });
};

const productDetails = async (raw: unknown, ctx: ToolCtx) => {
  const { name } = z.object({ name: z.string().trim().min(2).max(80) }).strict().parse(raw);
  const products = await prisma.product.findMany({
    where: { name: { contains: name, mode: 'insensitive' } },
    take: 5,
    orderBy: { salesCount: 'desc' },
    select: {
      id: true,
      name: true,
      published: true,
      stock: true,
      supplier: true,
      variants: { select: { id: true, sku: true, size: true, unit: true, price: true, compareAtPrice: true, costPrice: true, published: true, isDefault: true } },
    },
  });
  if (!products.length) return out({ found: 0, note: `No product name contains "${name}". Try a shorter part of the name.` });
  const ids = products.map((p) => p.id);
  const skus = products.flatMap((p) => p.variants.map((v) => v.sku));
  const [sold7, sold30, liquid, packaging] = await Promise.all([
    prisma.stockLog.groupBy({ by: ['productId'], where: { productId: { in: ids }, ...soldWhere(ymdMinus(ctx.today, 6), ctx.today) }, _sum: { change: true } }),
    prisma.stockLog.groupBy({ by: ['productId'], where: { productId: { in: ids }, ...soldWhere(ymdMinus(ctx.today, 29), ctx.today) }, _sum: { change: true } }),
    prisma.productCost.findMany({ where: { productId: { in: ids } }, select: { productId: true, avgCostPerUnit: true } }),
    prisma.variantPackagingCost.findMany({ where: { sku: { in: skus } }, select: { sku: true, totalCost: true } }),
  ]);
  const used = (rows: typeof sold7, id: string) => Math.round(Math.abs(rows.find((r) => r.productId === id)?._sum.change ?? 0));
  const avg = new Map(liquid.map((l) => [l.productId, l.avgCostPerUnit]));
  const pack = new Map(packaging.map((p) => [p.sku, p.totalCost]));
  return out({
    found: products.length,
    products: products.map((p) => {
      const last30 = used(sold30, p.id);
      const unit = /^(gm|g)$/i.test(p.variants[0]?.unit ?? '') ? 'gm' : 'ml';
      return {
        productId: p.id,
        name: p.name,
        onSale: p.published,
        stock: `${Math.round(p.stock)} ${unit}`,
        sold7days: `${used(sold7, p.id)} ${unit}`,
        sold30days: `${last30} ${unit}`,
        daysOfStockLeft: last30 > 0 ? Math.max(0, Math.round(p.stock / (last30 / 30))) : null,
        supplier: p.supplier || null,
        sizes: p.variants
          .sort((a, b) => a.size - b.size)
          .map((v) => {
            const a = avg.get(p.id) ?? 0;
            const cost = a > 0 ? a * v.size + (pack.get(v.sku) ?? 0) : (v.costPrice ?? null);
            return {
              variantId: v.id,
              size: `${v.size} ${v.unit}`,
              price: v.price,
              wasPrice: v.compareAtPrice ?? null,
              cost: round(cost),
              marginPercent: cost !== null && v.price > 0 ? Math.round(((v.price - cost) / v.price) * 1000) / 10 : null,
              onSale: v.published,
              wholesaleSize: v.size >= 50,
            };
          }),
      };
    }),
  });
};

const stockOverview = async (_raw: unknown, ctx: ToolCtx) => {
  const [stock, growth] = await Promise.all([stockWatch(ctx.today), AiGrowthServices.summary(ctx.now).catch(() => null)]);
  const strip = <T extends { id?: string; slug?: string; supplier?: string | null }>(r: T) => {
    const { id: _id, slug: _slug, ...rest } = r;
    return rest;
  };
  return out({
    note: 'stock and used30 are in each product\'s own unit (ml or gm); coverDays = days of stock left at the last 30 days\' pace',
    bestSellers: stock.selling.map(strip),
    slow: stock.slow.map(strip),
    negativeStockRecord: stock.negative.map(strip),
    productsAtZeroOrBelow: stock.zeroStockCount,
    restock: growth?.restock ?? null,
  });
};

const expenses = async (raw: unknown, ctx: ToolCtx) => {
  const { from, to } = readRange(raw, ctx);
  const where = { expenseTime: { gte: dhakaDayStart(from), lte: dhakaDayEnd(to) }, status: { not: 'CANCELED' as const } };
  const [byCategory, unpaid] = await Promise.all([
    prisma.expense.groupBy({ by: ['category'], where, _sum: { amount: true }, _count: { _all: true } }),
    prisma.expense.aggregate({ where: { ...where, isPaid: false }, _sum: { amount: true }, _count: { _all: true } }),
  ]);
  const label = new Map<string, string>(EXPENSE_CATEGORIES.map((c) => [c.value, c.label]));
  const kind = new Map<string, string>(EXPENSE_CATEGORIES.map((c) => [c.value, c.kind]));
  const rows = byCategory
    .map((r) => ({
      category: r.category ? (label.get(r.category) ?? r.category) : 'Not categorised',
      // NOT_COST: money out that is not a business cost (staff advance, owner took, supplier) and is left out of profit
      ...(r.category && kind.get(r.category) === 'NOT_COST' ? { notACost: true } : {}),
      amount: round(r._sum.amount ?? 0) ?? 0,
      entries: r._count._all,
    }))
    .sort((a, b) => b.amount - a.amount);
  return out({ from, to, total: rows.reduce((s, r) => s + r.amount, 0), byCategory: rows, unpaid: { amount: round(unpaid._sum.amount ?? 0), entries: unpaid._count._all } });
};

const adsResults = async (raw: unknown, ctx: ToolCtx) => {
  const { from, to } = readRange(raw, ctx);
  if (!metaAdsReady()) return out({ note: 'Meta ads are not set up on the server yet, so results cannot be read here.' });
  const cfg = metaAdsConfig();
  const [results, orders, settings, live] = await Promise.all([
    campaignResults(cfg.account as string, from, to),
    ordersByChannel(from, to),
    AiActionServices.getSettings(),
    Promise.all(
      cfg.allow.map((id) =>
        getCampaign(id)
          .then((c) => ({ campaignId: c.id, name: c.name, status: c.status, dailyBudgetUsd: c.dailyUsd }))
          .catch((e) => ({ campaignId: id, error: metaError(e) })),
      ),
    ),
  ]);
  const websiteOrders = orders.rows.filter((r) => r.source === 'WEBSITE' && r.status !== 'CANCELED').reduce((s, r) => s + r.orders, 0);
  const spend = Math.round(results.reduce((s, r) => s + r.spendUsd, 0) * 100) / 100;
  const s = settings.settings;
  return out({
    from,
    to,
    campaigns: results.filter((r) => r.spendUsd > 0 || r.impressions > 0),
    totalSpendUsd: spend,
    websiteOrdersNotCanceled: websiteOrders,
    spendPerWebsiteOrderUsd: websiteOrders ? Math.round((spend / websiteOrders) * 100) / 100 : null,
    takaPerDollar: s.usdBdtRate || null,
    campaignsThatCanBeChanged: live,
    limits: {
      highestDailyBudgetUsd: s.adsCeilingUsd,
      biggestStepPercent: s.adsMaxStepPercent,
      daysBetweenIncreases: s.adsMinDaysBetweenIncreases,
      dryRun: s.dryRun,
    },
  });
};

const shopStatus = async (_raw: unknown, ctx: ToolCtx) => {
  const [alerts, actions, growth, briefing] = await Promise.all([
    prisma.aiAlert.findMany({
      where: { status: { in: ['OPEN', 'ACKED'] } },
      orderBy: { lastSeenAt: 'desc' },
      take: 20,
      select: { severity: true, title: true, detail: true, status: true, firstSeenAt: true },
    }),
    prisma.aiAction.findMany({
      where: { status: { in: [...OPEN_STATUSES] } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { type: true, source: true, title: true, status: true, risk: true, expiresAt: true },
    }),
    AiGrowthServices.summary(ctx.now).catch(() => null),
    prisma.aiDailyBriefing.findFirst({ orderBy: { day: 'desc' }, select: { day: true, headline: true, summary: true, decisions: true, pagePostStatus: true } }),
  ]);
  return out({
    alerts: alerts.map((a) => ({ ...a, status: a.status === 'ACKED' ? 'seen' : 'new' })),
    actionCardsWaiting: actions,
    growthLists: growth,
    latestBriefing: briefing,
  });
};

// ---------------------------------------------------------------- the proposing tools

const propose = async (name: string, raw: unknown, ctx: ToolCtx): Promise<ToolOutcome> => {
  if (!isProposeTool(name)) return fail(`Unknown tool ${name}`);
  let proposal;
  try {
    proposal = proposalFromTool(name, raw);
  } catch (e) {
    return fail(e instanceof ZodError ? issues(e) : 'The proposal could not be read.');
  }
  const [result] = await AiActionServices.stage({ day: ctx.today, actions: [proposal] }, { id: ctx.user.id, name: `${ctx.user.name} (AI chat)` });
  if (!result || result.outcome === 'rejected') return fail(`Not staged: ${result?.reason ?? 'unknown reason'}`);
  if (result.outcome === 'skipped') return out({ staged: false, reason: result.reason });
  const card = result.key
    ? await prisma.aiAction.findUnique({ where: { key: result.key }, select: { id: true, title: true, status: true, risk: true, preview: true, expiresAt: true } })
    : null;
  if (!card) return out({ staged: false, outcome: result.outcome, reason: result.reason ?? null });
  return {
    content: JSON.stringify({
      staged: result.outcome !== 'kept',
      outcome: result.outcome,
      card,
      next: 'Nothing has changed yet. The owner reviews this card in AI Daily Briefing > Actions and presses Approve (or Reject). Problems listed in the preview block approval until fixed.',
    }),
    actionId: card.id,
  };
};

const READERS: Record<string, (raw: unknown, ctx: ToolCtx) => Promise<ToolOutcome>> = {
  sales_and_profit: salesAndProfit,
  top_products: topProducts,
  product_details: productDetails,
  stock_overview: stockOverview,
  expenses,
  ads_results: adsResults,
  shop_status: shopStatus,
};

/** Runs one tool call. Errors come back as an error result for the model to explain, never as a crash. */
export const runChatTool = async (name: string, raw: unknown, ctx: ToolCtx): Promise<ToolOutcome> => {
  try {
    if (isProposeTool(name)) return ctx.readOnly ? fail('Proposals are switched off in this test run.') : await propose(name, raw, ctx);
    const read = READERS[name];
    if (!read) return fail(`Unknown tool ${name}`);
    return await read(raw, ctx);
  } catch (e) {
    if (e instanceof ZodError) return fail(issues(e));
    return fail(e instanceof Error ? e.message.slice(0, 300) : 'The tool failed.');
  }
};
