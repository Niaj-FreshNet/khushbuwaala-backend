import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../errors/AppError';
import { requireUser } from '../../utils/requestUser';
import { AiServices } from './ai.service';
import { dhakaYmd, ymdMinus } from './ai.pure';

const dayParam = (value: unknown, fallback: string): string => {
  const v = typeof value === 'string' && value ? value : fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError(httpStatus.BAD_REQUEST, 'Use a date as YYYY-MM-DD.');
  return v;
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

export const AiController = {
  dailyInputs,
  pushBriefing,
  workerBriefing,
  listBriefings,
  getBriefing,
  updateTask,
  editPost,
  skipPost,
  publishPost,
};
