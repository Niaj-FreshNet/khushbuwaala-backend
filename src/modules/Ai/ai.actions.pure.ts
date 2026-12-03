// AI actions: the limits every proposal passes before it can run. No database, no network
// (tested in tests/aiActions.test.ts). The AI only proposes; these rules, and the Super Admin's click, decide.
import { z } from 'zod';

export const ACTION_TYPES = ['RECORD_AD_SPEND', 'ADS_SET_BUDGET', 'ADS_SET_STATUS', 'CREATE_DISCOUNT'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export const ACTION_SOURCES = ['BRIEFING', 'WATCHDOG', 'CHAT', 'WEEKLY', 'RULE'] as const;
export type ActionRisk = 'LOW' | 'MEDIUM' | 'HIGH';

/** One row of "what will change" on an action card. */
export type PreviewLine = { label: string; before?: string; after?: string; note?: string };

// ---------------------------------------------------------------- settings

export type AiSettings = {
  /** Off = nothing can be executed (proposals still arrive). */
  actionsEnabled: boolean;
  /** On = "Approve & Execute" runs every check and changes nothing. */
  dryRun: boolean;
  /** Taka per US dollar used to record ad spend. 0 = not set yet. */
  usdBdtRate: number;
  /** Tax the card is charged on top of the ad spend, in percent. */
  metaVatPercent: number;
  /** The highest daily ad budget an action may set, in dollars. */
  adsCeilingUsd: number;
  /** The biggest single budget change, in percent of the current budget. */
  adsMaxStepPercent: number;
  /** Days to wait between two budget increases on the same campaign. */
  adsMinDaysBetweenIncreases: number;
  discountMaxPercent: number;
  discountMaxFixedTaka: number;
  /** The longest a discount made by an action may run, in days. */
  discountMaxDays: number;
  maxExecutionsPerDay: number;
  /** A proposal nobody acted on expires after this many hours. */
  proposalHours: number;
};

export const DEFAULT_SETTINGS: AiSettings = {
  actionsEnabled: true,
  dryRun: true,
  usdBdtRate: 0,
  metaVatPercent: 0,
  adsCeilingUsd: 15,
  adsMaxStepPercent: 30,
  adsMinDaysBetweenIncreases: 3,
  discountMaxPercent: 25,
  discountMaxFixedTaka: 150,
  discountMaxDays: 30,
  maxExecutionsPerDay: 20,
  proposalHours: 48,
};

/** No setting can go past these, whoever saves it. [min, max] */
const HARD: Record<Exclude<keyof AiSettings, 'actionsEnabled' | 'dryRun'>, [number, number]> = {
  usdBdtRate: [0, 400],
  metaVatPercent: [0, 30],
  adsCeilingUsd: [1, 100],
  adsMaxStepPercent: [5, 50],
  adsMinDaysBetweenIncreases: [0, 30],
  discountMaxPercent: [1, 50],
  discountMaxFixedTaka: [1, 1000],
  discountMaxDays: [1, 60],
  maxExecutionsPerDay: [1, 50],
  proposalHours: [6, 168],
};

const clamp = (v: unknown, [min, max]: [number, number], fallback: number) => {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Stored settings (any shape) -> complete settings inside the hard limits. */
export const cleanSettings = (stored: unknown, base: AiSettings = DEFAULT_SETTINGS): AiSettings => {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const out: AiSettings = { ...base };
  if (typeof s.actionsEnabled === 'boolean') out.actionsEnabled = s.actionsEnabled;
  if (typeof s.dryRun === 'boolean') out.dryRun = s.dryRun;
  for (const k of Object.keys(HARD) as (keyof typeof HARD)[]) out[k] = clamp(s[k], HARD[k], base[k]);
  return out;
};

/** What the Super Admin may send to change settings. Unknown keys are refused. */
export const settingsPatch = z
  .object({
    actionsEnabled: z.boolean(),
    dryRun: z.boolean(),
    usdBdtRate: z.number(),
    metaVatPercent: z.number(),
    adsCeilingUsd: z.number(),
    adsMaxStepPercent: z.number(),
    adsMinDaysBetweenIncreases: z.number(),
    discountMaxPercent: z.number(),
    discountMaxFixedTaka: z.number(),
    discountMaxDays: z.number(),
    maxExecutionsPerDay: z.number(),
    proposalHours: z.number(),
  })
  .partial()
  .strict();

// ---------------------------------------------------------------- payloads

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');
const digits = z.string().regex(/^\d{5,25}$/, 'a Meta id');
const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'a record id');
const usd = z
  .number()
  .min(0.01)
  .max(5000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'dollars with at most two decimals');

export const adSpendPayload = z
  .object({ adAccountId: z.string().regex(/^act_\d+$/), day: ymd, spendUsd: usd, campaignIds: z.array(digits).min(1).max(20) })
  .strict();
export type AdSpendPayload = z.infer<typeof adSpendPayload>;

export const adsBudgetPayload = z.object({ campaignId: digits, fromDailyUsd: usd, toDailyUsd: usd }).strict();
export type AdsBudgetPayload = z.infer<typeof adsBudgetPayload>;

export const adsStatusPayload = z.object({ level: z.enum(['campaign', 'ad']), objectId: digits, to: z.enum(['PAUSED', 'ACTIVE']) }).strict();
export type AdsStatusPayload = z.infer<typeof adsStatusPayload>;

export const discountPayload = z
  .object({
    scope: z.enum(['ORDER', 'PRODUCT', 'VARIANT']),
    productId: objectId.optional(),
    variantId: objectId.optional(),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{3,19}$/, 'a code of 4 to 20 letters, digits or dashes')
      .optional(),
    type: z.enum(['percentage', 'fixed']),
    value: z.number().positive().max(100000),
    maxUsage: z.number().int().min(1).max(100000).optional(),
    startDate: ymd.optional(),
    endDate: ymd,
  })
  .strict();
export type DiscountPayload = z.infer<typeof discountPayload>;

/** What the worker (or, later, the chat) sends to stage one proposal. */
export const proposalInput = z
  .object({
    type: z.enum(ACTION_TYPES),
    payload: z.record(z.string(), z.unknown()),
    source: z.enum(ACTION_SOURCES).default('RULE'),
    title: z.string().trim().max(160).optional(),
    why: z.string().trim().max(1000).optional(),
    expect: z.string().trim().max(400).optional(),
  })
  .strict();
export const stageInput = z.object({ day: ymd, actions: z.array(z.unknown()).max(20) }).strict();

// ---------------------------------------------------------------- small helpers

export const toCents = (dollars: number) => Math.round(dollars * 100);
export const money = (dollars: number) => `$${(toCents(dollars) / 100).toFixed(2)}`;
export const taka = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** One proposal per real-world thing: staging the same thing again updates the open card instead of adding one. */
export const actionKey = (type: ActionType, payload: unknown, day: string): string => {
  const p = payload as Record<string, string | undefined>;
  switch (type) {
    case 'RECORD_AD_SPEND':
      return `AD_SPEND:${p.adAccountId}:${p.day}`;
    case 'ADS_SET_BUDGET':
      return `ADS_BUDGET:${p.campaignId}:${day}`;
    case 'ADS_SET_STATUS':
      return `ADS_STATUS:${p.objectId}:${p.to}:${day}`;
    case 'CREATE_DISCOUNT':
      return `DISCOUNT:${p.scope}:${p.variantId ?? p.productId ?? ''}:${p.code ?? ''}:${day}`;
  }
};

// ---------------------------------------------------------------- ad spend

/** The expense reference that marks a day's ad spend as recorded (one per ad account and day). */
export const adSpendReference = (adAccountId: string, day: string) => `META-ADS:${adAccountId}:${day}`;

/** Whole taka for a day's ad spend: dollars x rate, plus the card's tax. */
export const adSpendTaka = (spendUsd: number, usdBdtRate: number, vatPercent: number) =>
  Math.round(spendUsd * usdBdtRate * (1 + vatPercent / 100));

export const adSpendProblems = (
  p: AdSpendPayload,
  ctx: { settings: AiSettings; today: string; account: string | undefined; allow: string[]; liveSpendUsd: number | null },
): string[] => {
  const out: string[] = [];
  if (!ctx.account || p.adAccountId !== ctx.account) out.push('This is not the shop\'s ad account.');
  const outside = p.campaignIds.filter((c) => !ctx.allow.includes(c));
  if (outside.length) out.push(`These campaigns are not on the shop's list: ${outside.join(', ')}.`);
  if (p.day >= ctx.today) out.push('The day is not over yet, so its ad spend is not final.');
  else if (daysBetween(p.day, ctx.today) > 62) out.push('The day is more than two months old; record it by hand in Expenses.');
  if (!(ctx.settings.usdBdtRate > 0)) out.push('Set the taka-per-dollar rate in the AI settings first.');
  if (ctx.liveSpendUsd === null) out.push('Meta could not be reached to confirm the spend. Try again in a minute.');
  else if (!(ctx.liveSpendUsd > 0)) out.push('Meta reports no ad spend for that day.');
  return out;
};

// ---------------------------------------------------------------- ad budget

export type LiveCampaign = { name: string; status: string; dailyUsd: number | null; currency: string };

export const budgetProblems = (
  p: AdsBudgetPayload,
  live: LiveCampaign,
  s: AiSettings,
  lastIncreaseAt: Date | null,
  now: Date,
): string[] => {
  if (live.currency !== 'USD') return [`The ad account is in ${live.currency}; budget changes here only work in US dollars.`];
  if (live.dailyUsd === null) return ['This campaign has no daily campaign budget (its budget is set on the ad sets), so it cannot be changed from here.'];
  const out: string[] = [];
  if (toCents(live.dailyUsd) !== toCents(p.fromDailyUsd)) {
    return [`The budget is now ${money(live.dailyUsd)}, not ${money(p.fromDailyUsd)} as when this was proposed. Wait for a fresh proposal.`];
  }
  if (toCents(p.toDailyUsd) === toCents(p.fromDailyUsd)) return ['The new budget is the same as the current one.'];
  if (p.toDailyUsd < 1) out.push('Meta does not accept a daily budget under $1.00.');
  if (toCents(p.toDailyUsd) > toCents(s.adsCeilingUsd)) out.push(`The new budget is above your ceiling of ${money(s.adsCeilingUsd)} a day.`);
  const step = (Math.abs(p.toDailyUsd - p.fromDailyUsd) / p.fromDailyUsd) * 100;
  if (step > s.adsMaxStepPercent + 0.01) out.push(`The change is ${step.toFixed(0)}%, more than the ${s.adsMaxStepPercent}% allowed in one step.`);
  if (p.toDailyUsd > p.fromDailyUsd && lastIncreaseAt) {
    const days = (now.getTime() - lastIncreaseAt.getTime()) / 86_400_000;
    if (days < s.adsMinDaysBetweenIncreases) {
      out.push(`The budget was raised ${days < 1 ? 'today' : `${Math.floor(days)} day(s) ago`}; wait ${s.adsMinDaysBetweenIncreases} days between increases so Meta can settle.`);
    }
  }
  return out;
};

// ---------------------------------------------------------------- discounts

export const discountProblems = (p: DiscountPayload, s: AiSettings, today: string): string[] => {
  const out: string[] = [];
  if (p.scope === 'ORDER') {
    if (!p.code) out.push('A discount on the whole order needs a coupon code.');
    if (p.productId || p.variantId) out.push('A discount on the whole order cannot be tied to a product.');
  }
  if (p.scope === 'PRODUCT' && (!p.productId || p.variantId)) out.push('A product discount needs a product and no size.');
  if (p.scope === 'VARIANT' && (!p.productId || !p.variantId)) out.push('A size discount needs the product and the size.');
  if (p.type === 'percentage' && p.value > s.discountMaxPercent) out.push(`${p.value}% is above your limit of ${s.discountMaxPercent}%.`);
  if (p.type === 'fixed' && p.value > s.discountMaxFixedTaka) out.push(`${taka(p.value)} is above your limit of ${taka(s.discountMaxFixedTaka)}.`);
  const start = p.startDate ?? today;
  if (p.endDate < today) out.push('The end date is in the past.');
  if (start > p.endDate) out.push('The discount ends before it starts.');
  else if (daysBetween(start, p.endDate) + 1 > s.discountMaxDays) out.push(`It runs longer than your limit of ${s.discountMaxDays} days.`);
  return out;
};

export const priceAfter = (price: number, p: Pick<DiscountPayload, 'type' | 'value'>) =>
  Math.max(0, Math.round(p.type === 'percentage' ? price * (1 - p.value / 100) : price - p.value));

/** Sizes that would sell below what they cost. The cost itself is never put in the text (Super Admin only). */
export const belowCost = (p: Pick<DiscountPayload, 'type' | 'value'>, sizes: { label: string; price: number; unitCost: number | null }[]) => {
  const below = sizes.filter((x) => x.unitCost !== null && x.unitCost > 0 && priceAfter(x.price, p) < x.unitCost).map((x) => x.label);
  const unknown = sizes.filter((x) => x.unitCost === null || !(x.unitCost > 0)).length;
  return { below, unknown };
};

// ---------------------------------------------------------------- lifecycle

export const OPEN_STATUSES = ['PROPOSED', 'EXECUTING', 'FAILED'] as const;
/** A proposal can be executed (or tried again after a failure) until it expires. */
export const canExecute = (a: { status: string; expiresAt: Date }, now: Date): string | null => {
  if (a.status !== 'PROPOSED' && a.status !== 'FAILED') return `This action is ${a.status.toLowerCase()} and cannot be executed.`;
  if (a.expiresAt.getTime() <= now.getTime()) return 'This proposal has expired. Wait for a fresh one.';
  return null;
};
