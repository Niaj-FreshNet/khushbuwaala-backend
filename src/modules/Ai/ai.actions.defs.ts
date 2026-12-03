// The four things an approved AI action can do. Each one: checks live state (`inspect`, run when the
// proposal arrives and again right before executing), does exactly one change (`execute`) and knows how
// to put it back (`revert`). ai.actions.service.ts decides who may call these and writes the audit log.
import httpStatus from 'http-status';
import { z } from 'zod';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { ExpenseServices } from '../Expense/expense.service';
import { DiscountServices } from '../Discount/discount.service';
import { dhakaYmd } from './ai.pure';
import {
  ActionRisk,
  ActionType,
  AdSpendPayload,
  AdsBudgetPayload,
  AdsStatusPayload,
  AiSettings,
  DiscountPayload,
  PreviewLine,
  adSpendPayload,
  adSpendProblems,
  adSpendReference,
  adSpendTaka,
  adsBudgetPayload,
  adsStatusPayload,
  belowCost,
  budgetProblems,
  discountPayload,
  discountProblems,
  money,
  priceAfter,
  taka,
  toCents,
} from './ai.actions.pure';
import { daySpendUsd, getAd, getCampaign, metaAdsConfig, metaAdsReady, metaError, setCampaignDailyBudget, setStatus } from './ai.meta';

export type InspectCtx = { settings: AiSettings; now: Date };
export type ExecuteCtx = InspectCtx & { userId: string };
/** `skip`: there is nothing to do (for example the day's ad spend is already recorded). */
export type Inspection = { problems: string[]; preview: PreviewLine[]; skip?: string };
type Done = { result: Record<string, unknown>; undo: Record<string, unknown> | null };

type ActionDef<P> = {
  schema: z.ZodType<P>;
  title: (p: P) => string;
  risk: (p: P) => ActionRisk;
  inspect: (p: P, ctx: InspectCtx) => Promise<Inspection>;
  execute: (p: P, ctx: ExecuteCtx) => Promise<Done>;
  revert?: (undo: Record<string, unknown>, ctx: ExecuteCtx) => Promise<Record<string, unknown>>;
};

/** The same definition with the payload type erased, so the service can hold all four in one table. */
export type AnyAction = {
  parse: (raw: unknown) => unknown;
  title: (p: unknown) => string;
  risk: (p: unknown) => ActionRisk;
  inspect: (p: unknown, ctx: InspectCtx) => Promise<Inspection>;
  execute: (p: unknown, ctx: ExecuteCtx) => Promise<Done>;
  revert?: (undo: Record<string, unknown>, ctx: ExecuteCtx) => Promise<Record<string, unknown>>;
};

const define = <P>(d: ActionDef<P>): AnyAction => ({
  parse: (raw) => d.schema.parse(raw),
  title: (p) => d.title(p as P),
  risk: (p) => d.risk(p as P),
  inspect: (p, ctx) => d.inspect(p as P, ctx),
  execute: (p, ctx) => d.execute(p as P, ctx),
  revert: d.revert,
});

const NOT_SET_UP = 'Ad actions are not set up on the server yet (META_ADS_ACCESS_TOKEN, META_AD_ACCOUNT_ID, META_CAMPAIGN_ALLOWLIST).';
const NOT_LISTED = 'This campaign is not on the shop\'s list, so it cannot be changed from here.';
const allowed = (campaignId: string) => metaAdsConfig().allow.includes(campaignId);
const lower = (s: string) => s.toLowerCase();

// ------------------------------------------------------------------ 1. record a day's ad spend as an expense

const recordAdSpend = define<AdSpendPayload>({
  schema: adSpendPayload,
  title: (p) => `Record Meta ad spend for ${p.day}`,
  risk: () => 'LOW',

  async inspect(p, ctx) {
    const reference = adSpendReference(p.adAccountId, p.day);
    const existing = await prisma.expense.findFirst({ where: { reference, status: { not: 'CANCELED' } }, select: { id: true } });
    if (existing) return { problems: [], preview: [], skip: `The ad spend for ${p.day} is already recorded in Expenses.` };

    const cfg = metaAdsConfig();
    let live: number | null = null;
    if (metaAdsReady()) {
      try {
        live = await daySpendUsd(p.adAccountId, p.day, p.campaignIds);
      } catch {
        live = null;
      }
    }
    const problems = metaAdsReady()
      ? adSpendProblems(p, { settings: ctx.settings, today: dhakaYmd(ctx.now), account: cfg.account, allow: cfg.allow, liveSpendUsd: live })
      : [NOT_SET_UP];

    const s = ctx.settings;
    const spend = live ?? p.spendUsd;
    const preview: PreviewLine[] = [
      {
        label: `Meta ad spend on ${p.day}`,
        after: money(spend),
        note:
          live === null
            ? 'not confirmed with Meta'
            : toCents(live) !== toCents(p.spendUsd)
              ? `Meta now reports ${money(live)} (it was ${money(p.spendUsd)} when proposed); the live figure is used`
              : 'confirmed with Meta just now',
      },
      { label: 'Rate', after: `৳${s.usdBdtRate} per dollar${s.metaVatPercent ? ` + ${s.metaVatPercent}% tax` : ''}` },
      { label: 'Expense to record', after: `${taka(adSpendTaka(spend, s.usdBdtRate, s.metaVatPercent))} · Marketing & ads · card · paid` },
    ];
    const others = await prisma.expense.aggregate({
      where: { category: 'MARKETING', status: { not: 'CANCELED' }, expenseTime: { gte: dhakaDayStart(p.day), lte: dhakaDayEnd(p.day) } },
      _sum: { amount: true },
      _count: { _all: true },
    });
    if (others._count._all) {
      preview.push({ label: 'Other marketing expenses that day', after: taka(others._sum.amount ?? 0), note: 'check this is not the same money recorded twice' });
    }
    return { problems, preview };
  },

  async execute(p, ctx) {
    const s = ctx.settings;
    const live = await daySpendUsd(p.adAccountId, p.day, p.campaignIds); // the amount recorded is always Meta's own figure
    if (!(live > 0)) throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, 'Meta reports no ad spend for that day.');
    const amount = adSpendTaka(live, s.usdBdtRate, s.metaVatPercent);
    const reference = adSpendReference(p.adAccountId, p.day);
    const expense = await ExpenseServices.createExpense(
      {
        expenseTime: `${p.day}T12:00:00.000+06:00`,
        title: `Meta ads spend ${p.day}`,
        description: `${money(live)} x ৳${s.usdBdtRate}${s.metaVatPercent ? ` + ${s.metaVatPercent}% tax` : ''} = ${taka(amount)}. Campaigns: ${p.campaignIds.join(', ')}. Recorded by an approved AI action.`,
        amount,
        method: 'card',
        isPaid: true,
        status: 'COMPLETED',
        reference,
        category: 'MARKETING',
      },
      ctx.userId,
    );
    return {
      result: { expenseId: expense.id, amountTaka: amount, spendUsd: live, usdBdtRate: s.usdBdtRate, vatPercent: s.metaVatPercent },
      undo: { expenseId: expense.id, reference },
    };
  },

  async revert(undo) {
    const id = String(undo.expenseId);
    const e = await prisma.expense.findUnique({ where: { id }, select: { reference: true, status: true } });
    if (!e || e.reference !== undo.reference) throw new AppError(httpStatus.CONFLICT, 'That expense is no longer there or was changed by hand. Fix it in Expenses.');
    await ExpenseServices.updateExpenseStatus(id, { status: 'CANCELED' });
    return { expenseId: id, status: 'CANCELED' };
  },
});

// ------------------------------------------------------------------ 2. change a campaign's daily budget

export const lastBudgetIncrease = async (campaignId: string): Promise<Date | null> => {
  const rows = await prisma.aiAction.findMany({
    where: { type: 'ADS_SET_BUDGET', status: 'EXECUTED' },
    orderBy: { executedAt: 'desc' },
    take: 30,
    select: { payload: true, result: true, executedAt: true },
  });
  const hit = rows.find((r) => {
    const p = (r.payload ?? {}) as Record<string, unknown>;
    const res = (r.result ?? {}) as Record<string, unknown>;
    return p.campaignId === campaignId && res.increase === true;
  });
  return hit?.executedAt ?? null;
};

const setBudget = define<AdsBudgetPayload>({
  schema: adsBudgetPayload,
  title: (p) => `${p.toDailyUsd > p.fromDailyUsd ? 'Raise' : 'Lower'} the daily ad budget from ${money(p.fromDailyUsd)} to ${money(p.toDailyUsd)}`,
  risk: (p) => (p.toDailyUsd > p.fromDailyUsd ? 'MEDIUM' : 'LOW'),

  async inspect(p, ctx) {
    const basic: PreviewLine[] = [{ label: 'Daily budget', before: money(p.fromDailyUsd), after: money(p.toDailyUsd) }];
    if (!metaAdsReady()) return { problems: [NOT_SET_UP], preview: basic };
    if (!allowed(p.campaignId)) return { problems: [NOT_LISTED], preview: basic };
    let live;
    try {
      live = await getCampaign(p.campaignId);
    } catch (e) {
      return { problems: [`Meta could not be read: ${metaError(e)}`], preview: basic };
    }
    const problems = budgetProblems(p, live, ctx.settings, await lastBudgetIncrease(p.campaignId), ctx.now);
    const pct = ((p.toDailyUsd - p.fromDailyUsd) / p.fromDailyUsd) * 100;
    const preview: PreviewLine[] = [
      { label: `Daily budget of "${live.name}"`, before: money(p.fromDailyUsd), after: money(p.toDailyUsd), note: `${pct > 0 ? '+' : ''}${pct.toFixed(0)}%` },
      { label: 'Most it can spend in 30 days', before: money(p.fromDailyUsd * 30), after: money(p.toDailyUsd * 30) },
    ];
    if (live.status !== 'ACTIVE') preview.push({ label: 'Campaign status', after: lower(live.status), note: 'nothing is spent while it is paused' });
    return { problems, preview };
  },

  async execute(p) {
    const before = await getCampaign(p.campaignId);
    await setCampaignDailyBudget(p.campaignId, p.toDailyUsd);
    const after = await getCampaign(p.campaignId);
    if (after.dailyUsd === null || toCents(after.dailyUsd) !== toCents(p.toDailyUsd)) {
      throw new AppError(httpStatus.BAD_GATEWAY, `Meta took the request, but the budget now reads ${after.dailyUsd === null ? 'nothing' : money(after.dailyUsd)}. Check Ads Manager.`);
    }
    return {
      result: { campaignId: p.campaignId, name: after.name, beforeUsd: before.dailyUsd, afterUsd: after.dailyUsd, increase: p.toDailyUsd > p.fromDailyUsd },
      undo: { campaignId: p.campaignId, dailyUsd: p.fromDailyUsd, expectUsd: p.toDailyUsd },
    };
  },

  async revert(undo) {
    const id = String(undo.campaignId);
    if (!allowed(id)) throw new AppError(httpStatus.CONFLICT, NOT_LISTED);
    const live = await getCampaign(id);
    if (live.dailyUsd === null || toCents(live.dailyUsd) !== toCents(Number(undo.expectUsd))) {
      throw new AppError(httpStatus.CONFLICT, `The budget has changed since (it is ${live.dailyUsd === null ? 'not set' : money(live.dailyUsd)} now). Change it in Ads Manager.`);
    }
    await setCampaignDailyBudget(id, Number(undo.dailyUsd));
    return { campaignId: id, dailyUsd: Number(undo.dailyUsd) };
  },
});

// ------------------------------------------------------------------ 3. pause or switch on a campaign or an ad

const readTarget = async (p: Pick<AdsStatusPayload, 'level' | 'objectId'>) => {
  if (p.level === 'campaign') {
    const c = await getCampaign(p.objectId);
    return { name: c.name, status: c.status, campaignId: c.id };
  }
  const a = await getAd(p.objectId);
  return { name: a.name, status: a.status, campaignId: a.campaignId };
};

const setAdStatus = define<AdsStatusPayload>({
  schema: adsStatusPayload,
  title: (p) => `${p.to === 'PAUSED' ? 'Pause' : 'Switch on'} the ${p.level}`,
  risk: (p) => (p.to === 'ACTIVE' ? 'MEDIUM' : 'LOW'),

  async inspect(p) {
    const basic: PreviewLine[] = [{ label: p.level === 'campaign' ? 'Campaign' : 'Ad', after: lower(p.to) }];
    if (!metaAdsReady()) return { problems: [NOT_SET_UP], preview: basic };
    let t;
    try {
      t = await readTarget(p);
    } catch (e) {
      return { problems: [`Meta could not be read: ${metaError(e)}`], preview: basic };
    }
    const problems: string[] = [];
    if (!allowed(t.campaignId)) problems.push(NOT_LISTED);
    if (t.status === p.to) problems.push(`It is already ${p.to === 'PAUSED' ? 'paused' : 'switched on'}.`);
    else if (t.status !== 'ACTIVE' && t.status !== 'PAUSED') problems.push(`Its status is ${lower(t.status)}; change it in Ads Manager.`);
    return {
      problems,
      preview: [
        {
          label: `${p.level === 'campaign' ? 'Campaign' : 'Ad'} "${t.name}"`,
          before: lower(t.status),
          after: lower(p.to),
          note: p.to === 'PAUSED' ? 'stops spending until it is switched on again' : 'starts spending again at its current budget',
        },
      ],
    };
  },

  async execute(p) {
    const before = await readTarget(p);
    if (!allowed(before.campaignId)) throw new AppError(httpStatus.CONFLICT, NOT_LISTED);
    await setStatus(p.objectId, p.to);
    const after = await readTarget(p);
    if (after.status !== p.to) throw new AppError(httpStatus.BAD_GATEWAY, `Meta took the request, but the status now reads ${lower(after.status)}. Check Ads Manager.`);
    return {
      result: { level: p.level, objectId: p.objectId, name: after.name, before: before.status, after: after.status },
      undo: { level: p.level, objectId: p.objectId, status: before.status, expect: p.to },
    };
  },

  async revert(undo) {
    const level = undo.level === 'ad' ? 'ad' : 'campaign';
    const objectId = String(undo.objectId);
    const back = undo.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
    const live = await readTarget({ level, objectId });
    if (!allowed(live.campaignId)) throw new AppError(httpStatus.CONFLICT, NOT_LISTED);
    if (live.status !== undo.expect) throw new AppError(httpStatus.CONFLICT, `Its status has changed since (it is ${lower(live.status)} now). Change it in Ads Manager.`);
    await setStatus(objectId, back);
    return { objectId, status: back };
  },
});

// ------------------------------------------------------------------ 4. create a discount

const createDiscount = define<DiscountPayload>({
  schema: discountPayload,
  title: (p) => `Create a ${p.type === 'percentage' ? `${p.value}%` : taka(p.value)} discount until ${p.endDate}`,
  risk: (p) => (p.scope === 'ORDER' || (p.type === 'percentage' && p.value > 15) ? 'MEDIUM' : 'LOW'),

  async inspect(p, ctx) {
    const today = dhakaYmd(ctx.now);
    const problems = discountProblems(p, ctx.settings, today);
    const preview: PreviewLine[] = [];
    const off = p.type === 'percentage' ? `${p.value}% off` : `${taka(p.value)} off`;

    if (p.code && (await prisma.discount.findFirst({ where: { code: p.code }, select: { id: true } }))) problems.push('That coupon code already exists.');

    if (p.productId) {
      const product = await prisma.product.findUnique({
        where: { id: p.productId },
        select: {
          name: true,
          variants: { where: { published: true }, select: { id: true, sku: true, size: true, unit: true, price: true, costPrice: true } },
          discounts: { select: { code: true, startDate: true, endDate: true } },
        },
      });
      if (!product) return { problems: [...problems, 'The product was not found.'], preview };
      const sizes = (p.scope === 'VARIANT' ? product.variants.filter((v) => v.id === p.variantId) : product.variants).sort((a, b) => a.size - b.size);
      if (!sizes.length) problems.push(p.scope === 'VARIANT' ? 'That size was not found on the product.' : 'The product has no size on sale.');

      // True cost = average liquid cost x size + packaging; a size with no cost on file cannot be checked.
      const [liquid, packaging] = await Promise.all([
        prisma.productCost.findUnique({ where: { productId: p.productId }, select: { avgCostPerUnit: true } }),
        prisma.variantPackagingCost.findMany({ where: { sku: { in: sizes.map((v) => v.sku) } }, select: { sku: true, totalCost: true } }),
      ]);
      const pack = new Map(packaging.map((x) => [x.sku, x.totalCost]));
      const priced = sizes.map((v) => ({
        label: `${v.size} ${lower(v.unit)}`,
        price: v.price,
        unitCost: liquid && liquid.avgCostPerUnit > 0 ? liquid.avgCostPerUnit * v.size + (pack.get(v.sku) ?? 0) : (v.costPrice ?? null),
      }));
      const { below, unknown } = belowCost(p, priced);
      if (below.length) problems.push(`These sizes would sell below what they cost: ${below.join(', ')}.`);

      preview.push({ label: product.name, after: off, note: p.code ? `with the code ${p.code}` : 'shown on the website by itself' });
      for (const v of priced.slice(0, 6)) preview.push({ label: v.label, before: taka(v.price), after: taka(priceAfter(v.price, p)) });
      if (priced.length > 6) preview.push({ label: 'More sizes', note: `${priced.length - 6} more sizes get the same discount` });
      if (unknown) preview.push({ label: 'Cost check', note: `${unknown} size(s) have no cost on file, so they could not be checked against cost` });
      const running = product.discounts.filter((d) => !d.code && (!d.startDate || d.startDate <= ctx.now) && (!d.endDate || d.endDate >= ctx.now)).length;
      if (running && !p.code) preview.push({ label: 'Already running', note: `this product has ${running} discount(s) running now` });
    } else {
      preview.push({ label: 'Coupon for the whole order', after: `${p.code ?? '(no code)'}: ${off}` });
    }
    preview.push({ label: 'Runs', after: `${p.startDate ?? today} to ${p.endDate}${p.maxUsage ? `, at most ${p.maxUsage} uses` : ''}` });
    return { problems, preview };
  },

  async execute(p, ctx) {
    const d = await DiscountServices.createDiscount({
      scope: p.scope,
      productId: p.productId,
      variantId: p.variantId,
      code: p.code,
      type: p.type,
      value: p.value,
      maxUsage: p.maxUsage,
      startDate: (p.startDate ? dhakaDayStart(p.startDate) : ctx.now).toISOString(),
      endDate: dhakaDayEnd(p.endDate).toISOString(),
    });
    return { result: { discountId: d.id, code: d.code ?? null }, undo: { discountId: d.id } };
  },

  async revert(undo, ctx) {
    const id = String(undo.discountId);
    await DiscountServices.updateDiscount(id, { endDate: ctx.now.toISOString() }); // ended, not deleted: orders that used it keep their record
    return { discountId: id, endedAt: ctx.now.toISOString() };
  },
});

export const ACTIONS: Record<ActionType, AnyAction> = {
  RECORD_AD_SPEND: recordAdSpend,
  ADS_SET_BUDGET: setBudget,
  ADS_SET_STATUS: setAdStatus,
  CREATE_DISCOUNT: createDiscount,
};
