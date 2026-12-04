// Bangla product text: save it (admin) and draft it with the AI for staff to review.
// The AI only drafts: nothing is saved until a staff member presses Save in the product editor.
import Anthropic from '@anthropic-ai/sdk';
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { requireUser } from '../../utils/requestUser';
import { dhakaDayStart } from '../../utils/dhakaTime';
import { dhakaYmd } from '../Ai/ai.pure';
import { CHAT_MODELS, costUsd } from '../Ai/ai.chat.pure';
import { anthropic } from '../Ai/ai.chat.service';
import { DiscoveryServices } from '../Discovery/discovery.service';
import { banglaOf } from './product.service';
import { BANGLA_LIMITS, BANGLA_RULES, BANGLA_TOOL, banglaInput, cleanBangla, draftInput, draftPrompt, parseDraft } from './product.bangla.pure';

const DRAFT_EVENT = 'BANGLA_DRAFT';
const DEFAULT_MODEL = 'claude-opus-5-5';
const draftModel = () => {
  const raw = process.env.AI_BANGLA_MODEL?.trim();
  return raw && CHAT_MODELS[raw] ? raw : DEFAULT_MODEL;
};

const idOk = (id: string) => /^[a-f0-9]{24}$/.test(id);

const findProduct = async (id: string) => {
  if (!idOk(id)) throw new AppError(httpStatus.NOT_FOUND, 'Product not found');
  const product = await prisma.product.findUnique({ where: { id }, include: { category: { select: { categoryName: true } } } });
  if (!product) throw new AppError(httpStatus.NOT_FOUND, 'Product not found');
  return product;
};

const save = async (id: string, raw: unknown, staffName: string | null) => {
  const input = banglaInput.safeParse(raw);
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, 'The Bangla text could not be read. Check the fields and try again.');
  await findProduct(id);
  const clean = cleanBangla(input.data);
  const updated = await prisma.product.update({
    where: { id },
    data: { bn: { set: { ...clean, updatedAt: new Date(), updatedBy: staffName } } },
    select: { bn: true },
  });
  DiscoveryServices.invalidate();
  return banglaOf(updated);
};

const draft = async (id: string, raw: unknown, user: { id: string; name?: string | null }) => {
  const input = draftInput.safeParse(raw ?? {});
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, 'The note is too long.');
  if (process.env.AI_BANGLA_ENABLED === '0') throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'The Bangla AI helper is switched off.');
  const now = new Date();
  const today = await prisma.aiActionLog.count({ where: { event: DRAFT_EVENT, at: { gte: dhakaDayStart(dhakaYmd(now)) } } });
  if (today >= BANGLA_LIMITS.draftsPerDay) {
    throw new AppError(httpStatus.TOO_MANY_REQUESTS, `Today's limit of ${BANGLA_LIMITS.draftsPerDay} Bangla drafts is used up. Try again tomorrow.`);
  }
  const product = await findProduct(id);
  const ai = anthropic();
  const model = draftModel();
  const prompt = draftPrompt(
    {
      name: product.name,
      brand: product.brand,
      category: product.category?.categoryName ?? null,
      gender: product.gender,
      origin: product.origin,
      description: product.description ?? '',
      accords: product.accords ?? [],
      notes: { top: product.perfumeNotes?.top ?? [], middle: product.perfumeNotes?.middle ?? [], base: product.perfumeNotes?.base ?? [] },
      bestFor: product.bestFor ?? [],
      longevity: product.longevity,
      projection: product.projection,
      existing: product.bn ? { name: product.bn.name ?? null, description: product.bn.description ?? null } : null,
    },
    input.data.note,
  );

  let res: Anthropic.Message;
  try {
    res = await ai.messages.create({
      model,
      max_tokens: BANGLA_LIMITS.draftMaxTokens,
      system: [{ type: 'text', text: BANGLA_RULES, cache_control: { type: 'ephemeral' } }],
      tools: [BANGLA_TOOL],
      // Opus 5.5 refuses a forced tool (type 'tool' / 'any'): 'auto' plus the prompt
      // asking for the tool; no tool call gives the 'no usable draft' error below
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new AppError(httpStatus.TOO_MANY_REQUESTS, 'The AI service is busy. Try again in a minute.');
    if (e instanceof Anthropic.APIError) throw new AppError(httpStatus.BAD_GATEWAY, `The AI service did not answer (${e.status ?? 'network'}). Try again.`);
    throw e;
  }
  const spent = costUsd(model, res.usage);
  const call = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
  const result = call ? parseDraft(call.input) : null;
  await prisma.aiActionLog.create({
    data: {
      event: DRAFT_EVENT,
      actor: user.id,
      actorName: user.name ?? null,
      detail: { productId: id, model, costUsd: spent, ok: !!result, stop: res.stop_reason } as Prisma.InputJsonValue,
    },
  });
  if (!result) throw new AppError(httpStatus.BAD_GATEWAY, 'The AI did not write a usable draft. Please try again.');
  if (res.stop_reason === 'max_tokens') result.note = `${result.note ? `${result.note} ` : ''}(The draft was cut short: check the end.)`;
  return { draft: result, model, costUsd: spent, left: Math.max(0, BANGLA_LIMITS.draftsPerDay - today - 1) };
};

const router = Router();

router.patch(
  '/bangla/:id',
  auth('ADMIN', 'SUPER_ADMIN'),
  catchAsync(async (req, res) => {
    const user = requireUser(req);
    const data = await save(String(req.params.id), req.body, user.name ?? null);
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Bangla text saved', data });
  }),
);

router.post(
  '/bangla/:id/draft',
  auth('ADMIN', 'SUPER_ADMIN'),
  catchAsync(async (req, res) => {
    const user = requireUser(req);
    const data = await draft(String(req.params.id), req.body, user);
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Bangla draft ready for review', data });
  }),
);

export const ProductBanglaRoutes = router;
