// AI chat for the Super Admin (Phase 3 stage 4): limits, cost, input checks, history and the mapping from a
// chat tool to an action proposal. No network, no database (tested in tests/aiChat.test.ts).
import { z } from 'zod';

// ---------------------------------------------------------------- model, price and limits

/** Dollars per million tokens. Cache writes cost 1.25 x the input price (2 x when kept for an hour). */
export const CHAT_MODELS: Record<string, { in: number; out: number; cacheRead: number }> = {
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.1 },
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheRead: 0.01 },
};
export const DEFAULT_CHAT_MODEL = 'claude-sonnet-5-5';
/** Only a model with a known price may be used, so the daily cap always means something. */
export const chatModel = (raw: string | undefined) => (raw && CHAT_MODELS[raw.trim()] ? raw.trim() : DEFAULT_CHAT_MODEL);

export const CHAT_LIMITS = {
  maxText: 2000,
  /** Tool rounds in one answer; the last round must answer in words. */
  maxRounds: 8,
  maxTokens: 6000,
  /** Earlier messages sent back with a new question (words only, no tool data). */
  historyMessages: 16,
  dailyMessages: 80,
  /** Longest date range a tool reads. */
  maxRangeDays: 400,
} as const;

/** Dollars the chat may spend in one Dhaka day (AI_CHAT_DAILY_USD, 0.1 to 50, default 3). */
export const chatDailyUsd = (raw: string | undefined) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0.1 && n <= 50 ? n : 3;
};

export type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  /** how the cache writes split; without it all writes count as five-minute ones */
  cache_creation?: { ephemeral_1h_input_tokens: number } | null;
};

export const costUsd = (model: string, u: TokenUsage) => {
  const p = CHAT_MODELS[model] ?? CHAT_MODELS[DEFAULT_CHAT_MODEL];
  const hourWrites = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const dollars =
    (u.input_tokens * p.in + ((u.cache_creation_input_tokens ?? 0) * 1.25 + hourWrites * 0.75) * p.in + (u.cache_read_input_tokens ?? 0) * p.cacheRead + u.output_tokens * p.out) /
    1_000_000;
  return Math.round(dollars * 1_000_000) / 1_000_000;
};

// ---------------------------------------------------------------- input

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'a record id');
export const messageInput = z
  .object({
    chatId: objectId.optional(),
    text: z.string().trim().min(1, 'Type a question').max(CHAT_LIMITS.maxText, `At most ${CHAT_LIMITS.maxText} characters`),
  })
  .strict();

/** Bangladeshi mobile numbers become "[phone number]" before anything goes to the model. A longer run of
 *  digits (a Meta id, an invoice) is left alone. */
export const maskPhones = (text: string) =>
  text.replace(/(?<![\d+])(?:(?:\+?88|0088)[\s-]*)?0?1[3-9](?:[\s-]*\d){8}(?!\d)/g, (m) => {
    const digits = m.replace(/\D/g, '').replace(/^(00)?88/, '');
    return /^0?1[3-9]\d{8}$/.test(digits) ? '[phone number]' : m;
  });

export const titleFrom = (text: string) => {
  const line = text.split('\n').find((l) => l.trim()) ?? text;
  const flat = line.replace(/\s+/g, ' ').trim();
  return flat.length > 60 ? `${flat.slice(0, 59).trimEnd()}…` : flat;
};

// ---------------------------------------------------------------- history

export type StoredMessage = { role: string; text: string };
export type HistoryMessage = { role: 'user' | 'assistant'; content: string };

/** The last `limit` messages as plain words, starting with the owner and alternating (two in a row are joined). */
export const historyMessages = (rows: StoredMessage[], limit: number = CHAT_LIMITS.historyMessages): HistoryMessage[] => {
  const out: HistoryMessage[] = [];
  for (const r of rows.slice(-limit)) {
    const role = r.role === 'USER' ? 'user' : r.role === 'ASSISTANT' ? 'assistant' : null;
    const text = r.text.trim();
    if (!role || !text) continue;
    if (!out.length && role === 'assistant') continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${text}`;
    else out.push({ role, content: role === 'user' ? maskPhones(text) : text });
  }
  return out;
};

// ---------------------------------------------------------------- date ranges for the tools

export const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');
export const rangeInput = z.object({ from: ymd, to: ymd }).strict();

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** A problem with a date range, or null. `today` is the Dhaka day. */
export const rangeProblem = (from: string, to: string, today: string): string | null => {
  if (Number.isNaN(dayNumber(from)) || Number.isNaN(dayNumber(to))) return 'Use real dates as YYYY-MM-DD.';
  if (to < from) return '"to" is before "from".';
  if (from > today) return `"from" is after today (${today}).`;
  if (dayNumber(to) - dayNumber(from) + 1 > CHAT_LIMITS.maxRangeDays) return `At most ${CHAT_LIMITS.maxRangeDays} days at a time.`;
  return null;
};

// ---------------------------------------------------------------- products ranked by sales

export type SoldItem = { productId: string | null; comboId: string | null; quantity: number; totalRevenue: number; profit: number; costMissing: boolean };
export type RankedProduct = { id: string; kind: 'product' | 'combo'; units: number; revenue: number; profit: number | null; marginPercent: number | null; costMissingUnits: number };

/** Sales per product (or combo), best first by `sortBy`. Profit is null when any unit was sold with no cost known. */
export const rankProducts = (items: SoldItem[], sortBy: 'revenue' | 'units' | 'profit', limit: number): RankedProduct[] => {
  const by = new Map<string, RankedProduct & { profitSum: number }>();
  for (const it of items) {
    const id = it.productId ?? it.comboId;
    if (!id) continue;
    const row = by.get(id) ?? { id, kind: it.productId ? 'product' : 'combo', units: 0, revenue: 0, profit: null, marginPercent: null, costMissingUnits: 0, profitSum: 0 };
    row.units += it.quantity;
    row.revenue += it.totalRevenue;
    row.profitSum += it.profit;
    if (it.costMissing) row.costMissingUnits += it.quantity;
    by.set(id, row);
  }
  const rows = [...by.values()].map(({ profitSum, ...r }) => {
    const known = r.costMissingUnits === 0;
    return {
      ...r,
      revenue: Math.round(r.revenue),
      profit: known ? Math.round(profitSum) : null,
      marginPercent: known && r.revenue > 0 ? Math.round((profitSum / r.revenue) * 1000) / 10 : null,
    };
  });
  const key = (r: RankedProduct) => (sortBy === 'units' ? r.units : sortBy === 'profit' ? (r.profit ?? Number.NEGATIVE_INFINITY) : r.revenue);
  return rows.sort((a, b) => key(b) - key(a) || b.revenue - a.revenue).slice(0, limit);
};

// ---------------------------------------------------------------- chat tools that propose a change

const note = { why: z.string().trim().min(1).max(1000), expect: z.string().trim().max(400).optional() };

export const PROPOSE_TOOLS = {
  propose_budget_change: z
    .object({ campaignId: z.string(), fromDailyUsd: z.number(), toDailyUsd: z.number(), ...note })
    .strict(),
  propose_ad_status: z
    .object({ level: z.enum(['campaign', 'ad']), objectId: z.string(), to: z.enum(['PAUSED', 'ACTIVE']), ...note })
    .strict(),
  propose_discount: z
    .object({
      scope: z.enum(['ORDER', 'PRODUCT', 'VARIANT']),
      productId: z.string().optional(),
      variantId: z.string().optional(),
      code: z.string().optional(),
      type: z.enum(['percentage', 'fixed']),
      value: z.number(),
      maxUsage: z.number().int().optional(),
      startDate: z.string().optional(),
      endDate: z.string(),
      ...note,
    })
    .strict(),
} as const;
export type ProposeTool = keyof typeof PROPOSE_TOOLS;
export const isProposeTool = (name: string): name is ProposeTool => name in PROPOSE_TOOLS;

/** One chat tool call as the proposal the action engine stages (its own checks run there). Throws on bad input. */
export const proposalFromTool = (name: ProposeTool, raw: unknown) => {
  const source = 'CHAT' as const;
  if (name === 'propose_budget_change') {
    const { why, expect, ...payload } = PROPOSE_TOOLS.propose_budget_change.parse(raw);
    return { type: 'ADS_SET_BUDGET' as const, payload, source, why, expect };
  }
  if (name === 'propose_ad_status') {
    const { why, expect, ...payload } = PROPOSE_TOOLS.propose_ad_status.parse(raw);
    return { type: 'ADS_SET_STATUS' as const, payload, source, why, expect };
  }
  const { why, expect, ...rest } = PROPOSE_TOOLS.propose_discount.parse(raw);
  // leave out empty optional fields so the discount schema sees only what was meant
  const payload = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && v !== ''));
  return { type: 'CREATE_DISCOUNT' as const, payload, source, why, expect };
};

/** The words of a reply (text blocks only). */
export const replyText = (blocks: { type: string; text?: string }[]) =>
  blocks
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => (b.text as string).trim())
    .filter(Boolean)
    .join('\n\n');
