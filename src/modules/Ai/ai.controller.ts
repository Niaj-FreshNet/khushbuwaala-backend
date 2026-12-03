import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../errors/AppError';
import { requireUser } from '../../utils/requestUser';
import { AiServices } from './ai.service';
import { AiActionServices } from './ai.actions.service';
import { AiPulseServices } from './ai.pulse.service';
import { AiGrowthServices } from './ai.growth.service';
import { AiChatServices } from './ai.chat.service';
import { AiInboxServices } from './ai.inbox.service';
import { AiWeeklyServices } from './ai.weekly.service';
import { AiRadarServices } from './ai.radar.service';
import { lastWeek } from './ai.weekly.pure';
import { dhakaYmd, ymdMinus } from './ai.pure';

const dayParam = (value: unknown, fallback: string): string => {
  const v = typeof value === 'string' && value ? value : fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError(httpStatus.BAD_REQUEST, 'Use a date as YYYY-MM-DD.');
  return v;
};

/** A record id from the URL: a clear 400 instead of a database error when it is not one. */
const idParam = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{24}$/i.test(value)) throw new AppError(httpStatus.BAD_REQUEST, 'That is not a valid id.');
  return value;
};

const ok = <T>(res: Response, message: string, data: T, statusCode: number = httpStatus.OK) =>
  sendResponse(res, { statusCode, success: true, message, data });

// ---- the worker (x-ai-key) ----

/** Figures for one complete Dhaka day (default: yesterday). */
const dailyInputs = catchAsync(async (req: Request, res: Response) => {
  const day = dayParam(req.query.date, ymdMinus(dhakaYmd(new Date()), 1));
  ok(res, 'Daily inputs', await AiServices.dailyInputs(day));
});

const pushBriefing = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Briefing saved', await AiServices.upsertBriefing(req.body), httpStatus.CREATED);
});

/** The worker reads back a day's briefing at night to log what was done. */
const workerBriefing = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Briefing', await AiServices.getBriefing(dayParam(req.params.day, '')));
});

// ---- the admin panel ----

const listBriefings = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Briefings', await AiServices.listBriefings(Number(req.query.limit) || 14));
});

const getBriefing = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Briefing', await AiServices.getBriefing(dayParam(req.params.day, '')));
});

const updateTask = catchAsync(async (req: Request, res: Response) => {
  const user = requireUser(req);
  ok(res, 'Task updated', await AiServices.updateTask(req.params.id, req.body ?? {}, user.id));
});

const editPost = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Post updated', await AiServices.editPost(req.params.id, req.body?.caption));
});

const skipPost = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Post skipped', await AiServices.skipPost(req.params.id));
});

const publishPost = catchAsync(async (req: Request, res: Response) => {
  const user = requireUser(req);
  ok(res, 'Published on the Page', await AiServices.publishPost(req.params.id, user.id));
});

// ---- AI actions: the worker proposes (x-ai-key), the Super Admin approves, the backend executes ----

const stageActions = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Actions received', await AiActionServices.stage(req.body), httpStatus.CREATED);
});

const workerActions = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Actions', await AiActionServices.sinceDay(dayParam(req.query.since, ymdMinus(dhakaYmd(new Date()), 1))));
});

const listActions = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Actions', await AiActionServices.list(String(req.query.scope || 'open'), Number(req.query.limit) || 30));
});

const getAction = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Action', await AiActionServices.getOne(idParam(req.params.id)));
});

const actionLog = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Audit trail', await AiActionServices.auditLog(Number(req.query.limit) || 50));
});

const actionSettings = catchAsync(async (_req: Request, res: Response) => {
  ok(res, 'AI action settings', await AiActionServices.getSettings());
});

const saveActionSettings = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Settings saved', await AiActionServices.saveSettings(req.body ?? {}, requireUser(req)));
});

const refreshAction = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Checked again', await AiActionServices.refresh(idParam(req.params.id)));
});

const executeAction = catchAsync(async (req: Request, res: Response) => {
  const done = await AiActionServices.execute(idParam(req.params.id), requireUser(req));
  ok(res, done.dryRun ? 'Dry run passed: every check is fine and nothing was changed' : 'Done', done);
});

const rejectAction = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Rejected', await AiActionServices.reject(idParam(req.params.id), requireUser(req), req.body?.note));
});

const revertAction = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Undone', await AiActionServices.revert(idParam(req.params.id), requireUser(req)));
});

// ---- the watchdog: the worker reads today so far and sends what it found; admins see it and mark alerts seen ----

const pulseInputs = catchAsync(async (_req: Request, res: Response) => {
  ok(res, 'Today so far', await AiPulseServices.pulseInputs());
});

const receivePulse = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Pulse saved', await AiPulseServices.receivePulse(req.body), httpStatus.CREATED);
});

const pulseView = catchAsync(async (_req: Request, res: Response) => {
  ok(res, 'Pulse', await AiPulseServices.view());
});

const ackAlert = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Marked as seen', await AiPulseServices.ack(idParam(req.params.id), requireUser(req)));
});

// ---- growth lists (stage 3) ----

const growthView = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Growth lists', await AiGrowthServices.view(requireUser(req)));
});

const growthFollowUp = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Noted', await AiGrowthServices.recordFollowUp(req.body, requireUser(req)), httpStatus.CREATED);
});

const growthSettings = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Growth settings saved', await AiGrowthServices.saveSettings(req.body, requireUser(req)));
});

const chatList = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Chats', await AiChatServices.list(requireUser(req)));
});

const chatGet = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Chat', await AiChatServices.getOne(idParam(req.params.id), requireUser(req)));
});

const chatSend = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Answered', await AiChatServices.send(req.body, requireUser(req)), httpStatus.CREATED);
});

// ---- AI inbox (stage 5) ----

const inboxView = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Inbox', await AiInboxServices.view(requireUser(req), req.query.fresh === '1'));
});

const inboxThread = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Chat', await AiInboxServices.thread(String(req.params.id), req.query.platform, requireUser(req)));
});

const inboxDraft = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Draft written', await AiInboxServices.draft(String(req.params.id), req.body ?? {}, requireUser(req)), httpStatus.CREATED);
});

const inboxReply = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Reply sent', await AiInboxServices.reply(String(req.params.id), req.body ?? {}, requireUser(req)), httpStatus.CREATED);
});

const inboxSettings = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Inbox settings saved', await AiInboxServices.saveSettings(req.body ?? {}, requireUser(req)));
});

// ---- weekly boardroom (stage 6) ----

/** The week's figures (default: the last complete Saturday-to-Friday week). */
const weeklyInputs = catchAsync(async (req: Request, res: Response) => {
  const weekEnd = dayParam(req.query.weekEnd, lastWeek(dhakaYmd(new Date())).weekEnd);
  ok(res, 'Weekly inputs', await AiWeeklyServices.weeklyInputs(weekEnd));
});

const pushWeekly = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Weekly review saved', await AiWeeklyServices.upsertReport(req.body), httpStatus.CREATED);
});

const weeklyList = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Weekly reviews', await AiWeeklyServices.listReports(Number(req.query.limit) || 12));
});

const weeklyGet = catchAsync(async (req: Request, res: Response) => {
  const w = String(req.params.weekEnd);
  ok(res, 'Weekly review', await AiWeeklyServices.getReport(w === 'latest' ? w : dayParam(w, '')));
});

const weeklyMove = catchAsync(async (req: Request, res: Response) => {
  const index = Number(req.params.index);
  ok(res, 'Move updated', await AiWeeklyServices.updateMove(idParam(req.params.id), index, req.body ?? {}, requireUser(req)));
});

// ---- competitor radar (stage 7) ----

const competitorList = catchAsync(async (_req: Request, res: Response) => {
  ok(res, 'Competitors', await AiRadarServices.listCompetitors());
});

const competitorCreate = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Competitor added', await AiRadarServices.createCompetitor(req.body ?? {}, requireUser(req)), httpStatus.CREATED);
});

const competitorUpdate = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Competitor saved', await AiRadarServices.updateCompetitor(idParam(req.params.id), req.body ?? {}));
});

const competitorDelete = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Competitor removed', await AiRadarServices.deleteCompetitor(idParam(req.params.id)));
});

const workerCompetitors = catchAsync(async (_req: Request, res: Response) => {
  ok(res, 'Competitors', await AiRadarServices.workerCompetitors());
});

const pushRadar = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Radar report saved', await AiRadarServices.upsertReport(req.body), httpStatus.CREATED);
});

const radarList = catchAsync(async (req: Request, res: Response) => {
  ok(res, 'Radar reports', await AiRadarServices.listReports(Number(req.query.limit) || 14));
});

const radarGet = catchAsync(async (req: Request, res: Response) => {
  const d = String(req.params.day);
  ok(res, 'Radar report', await AiRadarServices.getReport(d === 'latest' ? d : dayParam(d, '')));
});

const radarMove = catchAsync(async (req: Request, res: Response) => {
  const index = Number(req.params.index);
  ok(res, 'Move updated', await AiRadarServices.updateMove(idParam(req.params.id), index, req.body ?? {}, requireUser(req)));
});

export const AiController = {
  competitorList,
  competitorCreate,
  competitorUpdate,
  competitorDelete,
  workerCompetitors,
  pushRadar,
  radarList,
  radarGet,
  radarMove,
  weeklyInputs,
  pushWeekly,
  weeklyList,
  weeklyGet,
  weeklyMove,
  inboxView,
  inboxThread,
  inboxDraft,
  inboxReply,
  inboxSettings,
  chatList,
  chatGet,
  chatSend,
  growthView,
  growthFollowUp,
  growthSettings,
  pulseInputs,
  receivePulse,
  pulseView,
  ackAlert,
  dailyInputs,
  pushBriefing,
  workerBriefing,
  listBriefings,
  getBriefing,
  updateTask,
  editPost,
  skipPost,
  publishPost,
  stageActions,
  workerActions,
  listActions,
  getAction,
  actionLog,
  actionSettings,
  saveActionSettings,
  refreshAction,
  executeAction,
  rejectAction,
  revertAction,
};
