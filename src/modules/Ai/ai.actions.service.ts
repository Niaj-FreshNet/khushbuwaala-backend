// AI actions: proposals arrive (from the worker), a Super Admin approves one, the backend executes it once.
// Every step is written to the audit trail (AiActionLog). Limits: ai.actions.pure.ts. What each type does: ai.actions.defs.ts.
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import { dhakaDayStart } from '../../utils/dhakaTime';
import type { AuthUser } from '../../types';
import { dhakaYmd } from './ai.pure';
import {
  ACTION_TYPES,
  ActionType,
  AiSettings,
  DEFAULT_SETTINGS,
  OPEN_STATUSES,
  actionKey,
  canExecute,
  cleanSettings,
  proposalInput,
  settingsPatch,
  stageInput,
} from './ai.actions.pure';
import { ACTIONS, AnyAction, Inspection, lastBudgetIncrease } from './ai.actions.defs';
import { metaAdsConfig, metaAdsReady, metaError } from './ai.meta';

const SETTINGS_KEY = 'actions';
const STUCK_AFTER_MS = 10 * 60 * 1000;

export type Actor = Pick<AuthUser, 'id' | 'name'> | 'worker' | 'system';
const json = (v: unknown) => v as Prisma.InputJsonValue;

const log = (actionId: string | null, event: string, actor: Actor, detail?: unknown) =>
  prisma.aiActionLog.create({
    data: {
      actionId,
      event,
      actor: typeof actor === 'string' ? actor : actor.id,
      actorName: typeof actor === 'string' ? actor : actor.name,
      ...(detail === undefined ? {} : { detail: json(detail) }),
    },
  });

const issues = (e: ZodError) => e.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
const defOf = (type: string): AnyAction | undefined => ((ACTION_TYPES as readonly string[]).includes(type) ? ACTIONS[type as ActionType] : undefined);
const previewOf = (seen: Inspection) => json({ lines: seen.preview, problems: seen.skip ? [seen.skip] : seen.problems });

// ---------------------------------------------------------------- settings

/** Defaults, with the dollar rate from AI_USD_BDT_RATE until the Super Admin saves one. */
const baseSettings = (): AiSettings => ({ ...DEFAULT_SETTINGS, usdBdtRate: Number(process.env.AI_USD_BDT_RATE) || 0 });

const loadSettings = async (): Promise<AiSettings> => {
  const row = await prisma.aiSetting.findUnique({ where: { key: SETTINGS_KEY } });
  return cleanSettings(row?.data, baseSettings());
};

const serverOff = () => process.env.AI_ACTIONS_ENABLED === '0';
const settingsView = (settings: AiSettings) => ({ settings, serverOff: serverOff(), adsReady: metaAdsReady() });

const getSettings = async () => settingsView(await loadSettings());

const saveSettings = async (raw: unknown, user: AuthUser) => {
  const parsed = settingsPatch.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, `Settings rejected: ${issues(parsed.error)}`);
  const before = await loadSettings();
  const after = cleanSettings({ ...before, ...parsed.data }, baseSettings());
  await prisma.aiSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, data: json(after), updatedById: user.id },
    update: { data: json(after), updatedById: user.id },
  });
  await log(null, 'SETTINGS', user, { before, after });
  return settingsView(after);
};

/** What the worker needs to offer only actions that can pass: the limits in force, and when each campaign's budget was last raised. */
const workerContext = async () => {
  const s = await loadSettings();
  const budgetRaisedAt: Record<string, string> = {};
  for (const id of metaAdsConfig().allow) {
    const at = await lastBudgetIncrease(id);
    if (at) budgetRaisedAt[id] = at.toISOString();
  }
  return {
    enabled: !serverOff() && s.actionsEnabled,
    dryRun: s.dryRun,
    adsReady: metaAdsReady(),
    rateSet: s.usdBdtRate > 0,
    limits: {
      adsCeilingUsd: s.adsCeilingUsd,
      adsMaxStepPercent: s.adsMaxStepPercent,
      adsMinDaysBetweenIncreases: s.adsMinDaysBetweenIncreases,
      discountMaxPercent: s.discountMaxPercent,
      discountMaxFixedTaka: s.discountMaxFixedTaka,
      discountMaxDays: s.discountMaxDays,
    },
    budgetRaisedAt,
  };
};

// ---------------------------------------------------------------- housekeeping

/** Proposals nobody acted on (or a failed one nobody tried again) expire; an execution that never finished is marked failed so it is looked at. */
const tidy = async (now = new Date()) => {
  const old = await prisma.aiAction.findMany({ where: { status: { in: ['PROPOSED', 'FAILED'] }, expiresAt: { lte: now } }, select: { id: true } });
  if (old.length) {
    const ids = old.map((a) => a.id);
    await prisma.aiAction.updateMany({ where: { id: { in: ids }, status: { in: ['PROPOSED', 'FAILED'] } }, data: { status: 'EXPIRED' } });
    await prisma.aiActionLog.createMany({ data: ids.map((actionId) => ({ actionId, event: 'EXPIRED', actor: 'system', actorName: 'system' })) });
  }
  const stuck = await prisma.aiAction.findMany({
    where: { status: 'EXECUTING', busyAt: { lte: new Date(now.getTime() - STUCK_AFTER_MS) } },
    select: { id: true },
  });
  for (const a of stuck) {
    const error = 'It was interrupted before it finished. Check in Ads Manager, Expenses or Discounts whether it took effect before trying again.';
    const n = await prisma.aiAction.updateMany({ where: { id: a.id, status: 'EXECUTING' }, data: { status: 'FAILED', error, busyAt: null } });
    if (n.count) await log(a.id, 'FAILED', 'system', { error });
  }
};

// ---------------------------------------------------------------- staging (the worker's key)

type StageOutcome = { type?: string; key?: string; outcome: 'staged' | 'updated' | 'kept' | 'skipped' | 'rejected'; reason?: string; problems?: number };

/** The worker (or the Super Admin's AI chat) sends proposals. Each is checked against its type's schema and
 *  live state; nothing is executed. */
const stage = async (raw: unknown, actor: Actor = 'worker'): Promise<StageOutcome[]> => {
  const top = stageInput.safeParse(raw);
  if (!top.success) throw new AppError(httpStatus.BAD_REQUEST, `Actions rejected: ${issues(top.error)}`);
  const settings = await loadSettings();
  const now = new Date();
  const out: StageOutcome[] = [];

  for (const item of top.data.actions) {
    const parsed = proposalInput.safeParse(item);
    if (!parsed.success) {
      out.push({ outcome: 'rejected', reason: issues(parsed.error) });
      continue;
    }
    const { type, source, why, expect } = parsed.data;
    const def = ACTIONS[type];
    let payload: unknown;
    try {
      payload = def.parse(parsed.data.payload);
    } catch (e) {
      out.push({ type, outcome: 'rejected', reason: e instanceof ZodError ? issues(e) : 'the payload could not be read' });
      continue;
    }
    const key = actionKey(type, payload, top.data.day);
    const existing = await prisma.aiAction.findUnique({ where: { key } });
    if (existing && existing.status !== 'PROPOSED') {
      out.push({ type, key, outcome: 'kept', reason: `already ${existing.status.toLowerCase()}` });
      continue;
    }
    const seen = await def.inspect(payload, { settings, now });
    if (seen.skip) {
      if (existing) {
        await prisma.aiAction.update({ where: { id: existing.id }, data: { status: 'EXPIRED', preview: previewOf(seen) } });
        await log(existing.id, 'EXPIRED', 'system', { reason: seen.skip });
      }
      out.push({ type, key, outcome: 'skipped', reason: seen.skip });
      continue;
    }
    const data = {
      type,
      source,
      day: top.data.day,
      title: parsed.data.title || def.title(payload),
      why: why || null,
      expect: expect || null,
      payload: json(payload),
      preview: previewOf(seen),
      risk: def.risk(payload),
      expiresAt: new Date(now.getTime() + settings.proposalHours * 3_600_000),
    };
    if (existing) {
      await prisma.aiAction.update({ where: { id: existing.id }, data });
      if (JSON.stringify(existing.payload) !== JSON.stringify(payload)) await log(existing.id, 'UPDATED', actor, { payload });
      out.push({ type, key, outcome: 'updated', problems: seen.problems.length });
    } else {
      const created = await prisma.aiAction.create({ data: { key, ...data } });
      await log(created.id, 'STAGED', actor, { payload, source });
      out.push({ type, key, outcome: 'staged', problems: seen.problems.length });
    }
  }
  return out;
};

/** What happened to the proposals since a day: the worker reads this at night for its decision log. */
const sinceDay = (day: string) =>
  prisma.aiAction.findMany({
    where: { updatedAt: { gte: dhakaDayStart(day) } },
    orderBy: { updatedAt: 'asc' },
    take: 200,
    select: { key: true, type: true, source: true, day: true, title: true, status: true, payload: true, result: true, error: true, executedAt: true, revertedAt: true },
  });

// ---------------------------------------------------------------- the admin panel

const list = async (scope: string, limit: number) => {
  await tidy();
  const open = scope !== 'history';
  return prisma.aiAction.findMany({
    where: { status: open ? { in: [...OPEN_STATUSES] } : { notIn: [...OPEN_STATUSES] } },
    orderBy: open ? { createdAt: 'desc' } : { updatedAt: 'desc' },
    take: Math.min(100, Math.max(1, limit || 30)),
  });
};

const getOne = async (id: string) => {
  const a = await prisma.aiAction.findUnique({ where: { id }, include: { logs: { orderBy: { at: 'asc' } } } });
  if (!a) throw new AppError(httpStatus.NOT_FOUND, 'Action not found');
  return a;
};

const auditLog = (limit: number) =>
  prisma.aiActionLog.findMany({
    orderBy: { at: 'desc' },
    take: Math.min(200, Math.max(1, limit || 50)),
    include: { action: { select: { title: true, type: true, status: true } } },
  });

const parsePayload = (def: AnyAction, raw: unknown) => {
  try {
    return def.parse(raw);
  } catch (e) {
    throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, `This proposal's details are not valid: ${e instanceof ZodError ? issues(e) : 'unreadable'}`);
  }
};

/** Check an open proposal against live state again and save what the card shows. Changes nothing else. */
const refresh = async (id: string) => {
  const a = await getOne(id);
  const def = defOf(a.type);
  if (!def || a.status !== 'PROPOSED') return a;
  const seen = await def.inspect(parsePayload(def, a.payload), { settings: await loadSettings(), now: new Date() });
  await prisma.aiAction.update({ where: { id }, data: { preview: previewOf(seen) } });
  return getOne(id);
};

/** "Approve & Execute": the Super Admin's click is the approval. Checked again, claimed once, executed once, logged. */
const execute = async (id: string, user: AuthUser) => {
  if (serverOff()) throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'AI actions are switched off on the server.');
  const settings = await loadSettings();
  if (!settings.actionsEnabled) throw new AppError(httpStatus.CONFLICT, 'AI actions are switched off in the AI settings.');
  await tidy();
  const a = await prisma.aiAction.findUnique({ where: { id } });
  if (!a) throw new AppError(httpStatus.NOT_FOUND, 'Action not found');
  const now = new Date();
  const refused = canExecute(a, now);
  if (refused) throw new AppError(httpStatus.CONFLICT, refused);
  const def = defOf(a.type);
  if (!def) throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, `This server does not know the action type ${a.type}.`);
  const payload = parsePayload(def, a.payload);

  const seen = await def.inspect(payload, { settings, now });
  const problems = seen.skip ? [seen.skip] : seen.problems;
  await prisma.aiAction.update({ where: { id }, data: { preview: previewOf(seen) } });
  if (problems.length) {
    await log(id, 'BLOCKED', user, { problems });
    throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, `Not executed: ${problems.join(' ')}`);
  }

  if (settings.dryRun) {
    await prisma.aiAction.update({ where: { id }, data: { dryRunAt: now } });
    await log(id, 'DRY_RUN', user, { wouldDo: seen.preview });
    return { action: await getOne(id), dryRun: true };
  }

  const doneToday = await prisma.aiActionLog.count({ where: { event: 'EXECUTED', at: { gte: dhakaDayStart(dhakaYmd(now)) } } });
  if (doneToday >= settings.maxExecutionsPerDay) {
    throw new AppError(httpStatus.TOO_MANY_REQUESTS, `The limit of ${settings.maxExecutionsPerDay} executed actions a day is reached.`);
  }

  // Only one click can win: the action moves to EXECUTING before anything outside is touched.
  const claimed = await prisma.aiAction.updateMany({
    where: { id, status: { in: ['PROPOSED', 'FAILED'] } },
    data: { status: 'EXECUTING', busyAt: now, decidedById: user.id, decidedByName: user.name, decidedAt: now, error: null },
  });
  if (!claimed.count) throw new AppError(httpStatus.CONFLICT, 'Someone else just acted on this.');
  await log(id, 'APPROVED', user, { payload });

  try {
    const done = await def.execute(payload, { settings, now, userId: user.id });
    await prisma.aiAction.update({
      where: { id },
      data: { status: 'EXECUTED', busyAt: null, executedAt: new Date(), result: json(done.result), undo: done.undo ? json(done.undo) : null },
    });
    await log(id, 'EXECUTED', user, done.result);
    return { action: await getOne(id), dryRun: false };
  } catch (e) {
    const msg = (e instanceof AppError ? e.message : metaError(e)).slice(0, 500);
    await prisma.aiAction.update({ where: { id }, data: { status: 'FAILED', busyAt: null, error: msg } });
    await log(id, 'FAILED', user, { error: msg });
    throw new AppError(e instanceof AppError ? e.statusCode : httpStatus.BAD_GATEWAY, `Not done: ${msg}`);
  }
};

const reject = async (id: string, user: AuthUser, note: unknown) => {
  const n = await prisma.aiAction.updateMany({
    where: { id, status: { in: ['PROPOSED', 'FAILED'] } },
    data: { status: 'REJECTED', decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
  });
  if (!n.count) throw new AppError(httpStatus.CONFLICT, 'This action can no longer be rejected.');
  await log(id, 'REJECTED', user, typeof note === 'string' && note.trim() ? { note: note.trim().slice(0, 500) } : undefined);
  return getOne(id);
};

/** Undo an executed action, when its type knows how and nothing has changed since. */
const revert = async (id: string, user: AuthUser) => {
  if (serverOff()) throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'AI actions are switched off on the server.');
  const a = await prisma.aiAction.findUnique({ where: { id } });
  if (!a) throw new AppError(httpStatus.NOT_FOUND, 'Action not found');
  const def = defOf(a.type);
  const undo = a.undo && typeof a.undo === 'object' && !Array.isArray(a.undo) ? (a.undo as Record<string, unknown>) : null;
  if (a.status !== 'EXECUTED' || !undo || !def?.revert) throw new AppError(httpStatus.CONFLICT, 'This action cannot be undone from here.');

  const now = new Date();
  const claimed = await prisma.aiAction.updateMany({ where: { id, status: 'EXECUTED' }, data: { status: 'EXECUTING', busyAt: now } });
  if (!claimed.count) throw new AppError(httpStatus.CONFLICT, 'Someone else just acted on this.');
  try {
    const done = await def.revert(undo, { settings: await loadSettings(), now, userId: user.id });
    await prisma.aiAction.update({ where: { id }, data: { status: 'REVERTED', busyAt: null, revertedAt: new Date(), revertedById: user.id } });
    await log(id, 'REVERTED', user, done);
    return getOne(id);
  } catch (e) {
    const msg = (e instanceof AppError ? e.message : metaError(e)).slice(0, 500);
    await prisma.aiAction.update({ where: { id }, data: { status: 'EXECUTED', busyAt: null } });
    await log(id, 'REVERT_FAILED', user, { error: msg });
    throw new AppError(e instanceof AppError ? e.statusCode : httpStatus.BAD_GATEWAY, `Not undone: ${msg}`);
  }
};

export const AiActionServices = { getSettings, saveSettings, workerContext, stage, sinceDay, list, getOne, auditLog, refresh, execute, reject, revert };
