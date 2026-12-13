// The Khushbuwaala scent guide, the shop's scent consultant: who may use it (live or preview), the quick-tap quiz
// (fixed rules, no AI), the AI chat (streamed), what became of its recommendations, feedback, and the admin views.
// The catalogue it reads is in consultant.catalogue.ts, what it is told in consultant.prompt.ts.
import Anthropic from '@anthropic-ai/sdk';
import crypto from 'crypto';
import httpStatus from 'http-status';
import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { dhakaDayStart } from '../../utils/dhakaTime';
import { dhakaYmd } from '../Ai/ai.pure';
import { anthropic } from '../Ai/ai.chat.service';
import { chatModel, costUsd } from '../Ai/ai.chat.pure';
import { ACCORDS, FAMILIES, OCCASIONS, SEASONS } from '../ScentReview/scentReview.vocab';
import { catalogue, catalogueText, forgetCatalogue, type Catalogue } from './consultant.catalogue';
import { ordersOf, ownChats, remember } from './consultant.memory';
import { mainText, visitorContext } from './consultant.prompt';
import {
  CHAT_LIMITS,
  type CatalogItem,
  type ConsultantSettings,
  type GiftSet,
  SETTINGS_KEY,
  chatInput,
  cleanSettings,
  feedbackInput,
  firstName,
  gate,
  maskPrivate,
  parseAnswer,
  quizInput,
  rankPicks,
  settingsPatch,
  trackInput,
  visibleSoFar,
  visitorId as visitorIdSchema,
  type QuizAnswers,
  type Reason,
} from './consultant.pure';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const STAFF = new Set(['ADMIN', 'SUPER_ADMIN']);

// ---------------------------------------------------------------- settings

type Stored = { consultant?: unknown; homeVisit?: unknown };
const readStored = async (): Promise<Stored> => {
  const row = await prisma.aiSetting.findUnique({ where: { key: SETTINGS_KEY } });
  return row?.data && typeof row.data === 'object' ? (row.data as Stored) : {};
};

/** The consultant's settings; a preview key is made and saved the first time. */
export const loadSettings = async (): Promise<ConsultantSettings> => {
  const stored = await readStored();
  const s = cleanSettings(stored.consultant);
  if (!s.previewKey) {
    s.previewKey = crypto.randomBytes(12).toString('hex');
    await saveStored({ ...stored, consultant: s });
  }
  return s;
};

export const saveStored = async (data: Stored, byId?: string) =>
  prisma.aiSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, data: json(data), updatedById: byId ?? null },
    update: { data: json(data), updatedById: byId ?? null },
  });

export const readHomeVisitSettings = async () => (await readStored()).homeVisit;

/**
 * Live = everyone. Not live = only with the preview key (header x-preview-key) or a signed-in admin.
 * Chats made in preview are marked, so staff tests stay out of the owner's figures.
 */
export const accessFor = async (req: Request) => {
  const s = await loadSettings();
  const key = String(req.headers['x-preview-key'] ?? '').trim();
  const preview = (key !== '' && key === s.previewKey) || (!!req.user && STAFF.has(req.user.role));
  return { settings: s, preview, open: s.live || preview };
};

const mustBeOpen = (a: { open: boolean; settings: ConsultantSettings }) => {
  if (!a.open) throw new AppError(httpStatus.NOT_FOUND, `${a.settings.name} is not open yet.`);
};

const DAY = 86_400_000;

// ---------------------------------------------------------------- cards

/** What a card in the shop needs, price and sizes included so it can go straight into the cart. */
const baseCard = (p: GiftSet | CatalogItem, reasons: Reason[]) => ({
  id: p.id,
  slug: p.slug,
  name: p.name,
  nameBn: p.nameBn,
  image: p.image,
  minPrice: p.minPrice,
  sizes: p.sizes,
  inStock: p.inStock,
  isPreOrder: !p.inStock,
  reasons,
});

const card = (p: CatalogItem, reasons: Reason[] = []) => ({
  ...baseCard(p, reasons),
  gift: false,
  verified: p.verified,
  inspiredBy: p.kind === 'INSPIRED' && p.inspiredBySure ? p.inspiredBy : null,
  family: { key: p.family as string, en: FAMILIES[p.family].en as string, bn: FAMILIES[p.family].bn as string },
  accords: p.accords.slice(0, 3).map((a) => ({ key: a.key as string, en: ACCORDS[a.key].en, bn: ACCORDS[a.key].bn })),
});

const giftCard = (g: GiftSet, reasons: Reason[] = []) => ({
  ...baseCard(g, reasons),
  gift: true,
  verified: true,
  inspiredBy: null,
  family: { key: 'gift', en: 'Gift set', bn: 'গিফট সেট' },
  accords: [],
});

/** Cards for what the AI picked; `sizes` = the size it recommended for each (0 = none named). */
const cardsOf = (slugs: string[], cat: Catalogue, sizes: number[] = []) =>
  slugs.flatMap((slug, i) => {
    const p = cat.items.find((x) => x.slug === slug);
    const g = p ? undefined : cat.gifts.find((x) => x.slug === slug);
    const c = p ? card(p) : g ? giftCard(g) : null;
    return c ? [{ ...c, startSize: c.sizes.find((s) => s.size === sizes[i])?.id ?? null }] : [];
  });

/** After the quick questions: a card opens on a size inside the visitor's budget, never above it. */
const inBudget = <T extends { sizes: { id: string; price: number; isDefault?: boolean | null }[]; startSize?: string | null }>(cards: T[], budget: unknown) =>
  cards.map((c) => {
    if (typeof budget !== 'number' || c.sizes.some((s) => s.isDefault && s.price <= budget)) return c;
    const fits = c.sizes.filter((s) => s.price <= budget).sort((x, y) => y.price - x.price)[0];
    return fits ? { ...c, startSize: fits.id } : c;
  });

const blogsOf = (slugs: string[], cat: Catalogue) =>
  slugs.flatMap((slug) => cat.blogs.filter((b) => b.slug === slug).map((b) => ({ slug: b.slug, title: b.title, titleBn: b.titleBn })));

// ---------------------------------------------------------------- public: config and quiz

const config = async (req: Request) => {
  const a = await accessFor(req);
  const hv = await readHomeVisitSettings();
  const homeOpen = !!(hv && typeof hv === 'object' && (hv as { live?: unknown }).live === true);
  if (!a.open) return { open: false, name: a.settings.name, nameBn: a.settings.nameBn };
  const cat = await catalogue();
  return {
    open: true,
    preview: a.preview,
    live: a.settings.live,
    name: a.settings.name,
    nameBn: a.settings.nameBn,
    signedIn: !!req.user,
    products: cat.items.length,
    verifiedProducts: cat.items.filter((i) => i.verified).length,
    homeVisit: homeOpen || a.preview,
    vocab: {
      families: Object.entries(FAMILIES).map(([key, v]) => ({ key, ...v })),
      occasions: Object.entries(OCCASIONS).map(([key, v]) => ({ key, ...v })),
      seasons: Object.entries(SEASONS).map(([key, bn]) => ({ key, bn })),
    },
  };
};

/** Links a guest's chats to the account once they are signed in. */
const claimChats = async (visitor: string, user?: AuthUser | null) => {
  if (!user) return;
  await prisma.consultantChat.updateMany({ where: { visitorId: visitor, userId: null }, data: { userId: user.id } });
};

const quiz = async (req: Request) => {
  const a = await accessFor(req);
  mustBeOpen(a);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const v = visitorIdSchema.safeParse(body.visitorId);
  const parsed = quizInput.safeParse(body.answers ?? {});
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, parsed.error.issues.map((i) => i.message).join('; '));
  const cat = await catalogue();
  const picks = rankPicks(cat.items, parsed.data, 3);
  // for a present, a ready set beside the perfumes (the best-selling one that fits the budget)
  const { forWhom, budget } = parsed.data;
  const set = forWhom === 'gift' ? cat.gifts.find((g) => g.inStock && (budget === null || g.minPrice <= budget)) : undefined;

  let chatId: string | null = null;
  if (v.success) {
    await claimChats(v.data, req.user);
    const chat = await prisma.consultantChat.create({
      data: {
        visitorId: v.data,
        userId: req.user?.id ?? null,
        preview: a.preview,
        lang: body.lang === 'bn' ? 'bn' : 'en',
        quiz: json(parsed.data),
        picks: [...picks.map((p) => p.item.slug), ...(set ? [set.slug] : [])],
        page: typeof body.page === 'string' ? body.page.slice(0, 120) : null,
      },
    });
    chatId = chat.id;
  }
  return {
    chatId,
    picks: inBudget([...picks.map((p) => card(p.item, p.reasons.slice(0, 3))), ...(set ? [giftCard(set, [{ en: 'A ready gift set', bn: 'উপহারের জন্য তৈরি সেট' }])] : [])], budget),
    total: cat.items.length,
  };
};

// ---------------------------------------------------------------- AI chat

const usageToday = async (now = new Date()) => {
  const agg = await prisma.consultantMessage.aggregate({
    where: { role: 'ASSISTANT', at: { gte: dhakaDayStart(dhakaYmd(now)) } },
    _sum: { costUsd: true },
    _count: { _all: true },
  });
  return { day: dhakaYmd(now), spentUsd: Math.round((agg._sum.costUsd ?? 0) * 10000) / 10000, answers: agg._count._all };
};

/** The shop's flagship conversation runs on the best model; AI_CONSULTANT_MODEL can name another one. */
const model = () => chatModel(process.env.AI_CONSULTANT_MODEL || 'claude-opus-5-5');

/**
 * A chat that belongs to an account is only for that account: after signing out, or for the next person on
 * the same phone, it is closed (it can speak about the customer's orders).
 */
const ownChat = async (id: string, visitor: string, user?: AuthUser | null) => {
  const chat = await prisma.consultantChat.findUnique({ where: { id } });
  if (!chat || (chat.userId ? chat.userId !== user?.id : chat.visitorId !== visitor)) throw new AppError(httpStatus.NOT_FOUND, 'Chat not found');
  return chat;
};

/** The chat to go on with; null = begin a new one (this device's chat now belongs to an account that is not signed in). */
const chatToContinue = async (id: string, visitor: string, user?: AuthUser | null) => {
  const chat = await prisma.consultantChat.findUnique({ where: { id } });
  return chat?.userId && chat.userId !== user?.id && chat.visitorId === visitor ? null : ownChat(id, visitor, user);
};

/** Answers today for this visitor (or account), and whether they were already invited to sign up. */
const visitorToday = async (visitor: string, user?: AuthUser | null) => {
  const chats = await prisma.consultantChat.findMany({
    where: user ? { OR: [{ visitorId: visitor }, { userId: user.id }] } : { visitorId: visitor },
    select: { id: true },
    take: 200,
    orderBy: { updatedAt: 'desc' },
  });
  const ids = chats.map((c) => c.id);
  if (!ids.length) return { answers: 0, nudged: false };
  const [answers, nudged] = await Promise.all([
    prisma.consultantMessage.count({ where: { chatId: { in: ids }, role: 'ASSISTANT', at: { gte: dhakaDayStart(dhakaYmd(new Date())) } } }),
    // invited at most once a week
    prisma.consultantMessage.count({ where: { chatId: { in: ids }, role: 'NUDGE', at: { gte: new Date(Date.now() - 7 * DAY) } } }),
  ]);
  return { answers, nudged: nudged > 0 };
};

/** Asks the AI; `onText` gets the visible words so far while the answer is being written. */
const askAi = async (system: Anthropic.Beta.BetaTextBlockParam[], messages: Anthropic.Beta.BetaMessageParam[], onText?: (text: string) => void) => {
  const m = model();
  try {
    const stream = anthropic().beta.messages.stream({
      model: m,
      max_tokens: CHAT_LIMITS.maxTokens,
      system,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      // a wrongly declined question is answered by another model instead of failing
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages,
    });
    if (onText) stream.on('text', (_delta, soFar) => onText(visibleSoFar(soFar)));
    const res = await stream.finalMessage();
    return { res, model: m, spent: costUsd(m, res.usage) };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new AppError(httpStatus.TOO_MANY_REQUESTS, 'Busy right now. Please try again in a minute.');
    if (e instanceof Anthropic.APIError) throw new AppError(httpStatus.BAD_GATEWAY, 'Could not answer just now. Please try again.');
    throw e;
  }
};

/**
 * One question and its answer. Everything that can refuse the visitor (closed, over a limit, a wrong chat)
 * is checked first; `answer` then asks the AI and saves both messages.
 */
const startTurn = async (req: Request) => {
  const a = await accessFor(req);
  mustBeOpen(a);
  const input = chatInput.safeParse(req.body);
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, input.error.issues.map((i) => i.message).join('; '));
  const { visitorId, lang } = input.data;
  const user = req.user;
  await claimChats(visitorId, user);

  const usage = await usageToday();
  if (usage.spentUsd >= a.settings.dailyUsd) {
    throw new AppError(httpStatus.TOO_MANY_REQUESTS, lang === 'bn' ? 'আজ অনেকে কথা বলেছেন। কাল আবার আসুন, অথবা এখনই হোয়াটসঅ্যাপে লিখুন।' : 'Lots of people talked with me today. Please come back tomorrow, or message us on WhatsApp now.');
  }
  const mine = await visitorToday(visitorId, user);
  const g = gate(a.settings, !!user, mine.answers, mine.nudged);
  if (!g.allowed) {
    return { refused: { mustSignIn: g.mustSignIn, limitReached: !g.mustSignIn, chatId: input.data.chatId ?? null, messages: [] } };
  }
  const existing = input.data.chatId ? await chatToContinue(input.data.chatId, visitorId, user) : null;

  const answer = async (onText?: (text: string) => void) => {
    const earlier = existing
      ? await prisma.consultantMessage.findMany({ where: { chatId: existing.id, role: { in: ['USER', 'ASSISTANT'] } }, orderBy: { at: 'desc' }, take: CHAT_LIMITS.historyMessages, select: { role: true, text: true } })
      : [];
    const history: Anthropic.Beta.BetaMessageParam[] = [];
    for (const m of earlier.reverse()) {
      const role = m.role === 'USER' ? 'user' : 'assistant';
      if (history.length === 0 && role === 'assistant') continue;
      const last = history[history.length - 1];
      if (last && last.role === role) last.content = `${String(last.content)}\n\n${m.text}`;
      else history.push({ role, content: m.text });
    }
    if (history.length && history[history.length - 1].role === 'user') history.pop();

    const text = maskPrivate(input.data.text);
    const quizAnswers: QuizAnswers | null = input.data.quiz ?? ((existing?.quiz as QuizAnswers | null) ?? null);
    const [cat, texts] = await Promise.all([catalogue(), catalogueText()]);
    const bySlug = new Map([...cat.items, ...cat.gifts].map((p) => [p.slug, p]));
    const cart = input.data.cart;
    const context = visitorContext({
      lang,
      today: dhakaYmd(new Date()),
      signedIn: !!user,
      quiz: quizAnswers,
      shown: (existing?.picks ?? []).slice(-6),
      product: input.data.product ? bySlug.get(input.data.product) : null,
      cart: cart ? { total: Math.round(cart.total), names: cart.slugs.map((x) => bySlug.get(x)?.name).filter((n): n is string => !!n) } : null,
      memory: await remember(visitorId, user?.id ?? null, existing?.id ?? null, cat),
      invite: g.nudge,
    });

    const { res, model: m, spent } = await askAi(
      [
        // the same long text for every visitor: kept for an hour, so a quiet hour does not pay for it again
        { type: 'text', text: mainText(a.settings, texts), cache_control: { type: 'ephemeral', ttl: '1h' } },
        ...(texts.changes ? [{ type: 'text' as const, text: texts.changes }] : []),
      ],
      [...history, { role: 'user', content: `<context>\n${context}\n</context>\n\n${text}` }],
      onText,
    );
    const words = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
    const parsed = parseAnswer(words, new Set(bySlug.keys()), new Set(cat.blogs.map((b) => b.slug)));
    const reply =
      res.stop_reason !== 'refusal' && parsed.text
        ? parsed.text
        : lang === 'bn'
          ? 'দুঃখিত, এটা নিয়ে আমি সাহায্য করতে পারছি না। সুগন্ধি নিয়ে কিছু জানতে চাইলে বলুন!'
          : "Sorry, I can't help with that one. Ask me anything about fragrance!";

    const saved = await prisma.$transaction(async (tx) => {
      const c =
        existing ??
        (await tx.consultantChat.create({
          data: { visitorId, userId: user?.id ?? null, preview: a.preview, lang, quiz: quizAnswers ? json(quizAnswers) : undefined, page: input.data.page ?? input.data.product ?? null },
        }));
      const q = await tx.consultantMessage.create({ data: { chatId: c.id, role: 'USER', text } });
      const r = await tx.consultantMessage.create({ data: { chatId: c.id, role: 'ASSISTANT', text: reply, picks: parsed.picks, pickSizes: parsed.pickSizes, blogs: parsed.blogs, model: m, costUsd: spent } });
      if (g.nudge) await tx.consultantMessage.create({ data: { chatId: c.id, role: 'NUDGE', text: 'sign-up invitation shown' } });
      await tx.consultantChat.update({
        where: { id: c.id },
        data: { messageCount: { increment: 2 }, costUsd: { increment: spent }, picks: { push: parsed.picks.filter((p) => !c.picks.includes(p)) }, lang },
      });
      return { chatId: c.id, q, r };
    });

    return {
      chatId: saved.chatId,
      nudgeSignIn: g.nudge,
      asks: parsed.asks,
      messages: [
        { id: saved.q.id, role: 'USER', text },
        { id: saved.r.id, role: 'ASSISTANT', text: reply, picks: cardsOf(parsed.picks, cat, parsed.pickSizes), blogs: blogsOf(parsed.blogs, cat) },
      ],
    };
  };
  return { refused: null, answer };
};

const chat = async (req: Request) => {
  const turn = await startTurn(req);
  return turn.refused ?? turn.answer();
};

/**
 * The same answer sent while it is written, one JSON per line: {text} with the words so far, then {done} with
 * what `chat` returns, or {error}. A refusal before the AI starts is an ordinary JSON error.
 */
const chatStream = async (req: Request, res: Response) => {
  const turn = await startTurn(req);
  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no'); // nginx must not hold it back
  // a visitor who leaves does not stop the answer: it is saved and waits for them
  const send = (line: unknown) => {
    if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(line)}\n`);
  };
  try {
    let sent = '';
    const onText = (text: string) => {
      if (text.length <= sent.length) return;
      sent = text;
      send({ text });
    };
    send({ done: turn.refused ?? (await turn.answer(onText)) });
  } catch (e) {
    if (!(e instanceof AppError)) console.error('consultant chat failed', e);
    send({ error: e instanceof AppError ? e.message : 'Could not answer just now. Please try again.' });
  }
  res.end();
};

/** For the first screen of a signed-in customer: their first name, the last perfume they kept, an order on its way. */
const welcome = async (user: AuthUser) => {
  const [account, orders] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { name: true } }), ordersOf(user.id)]);
  return {
    name: firstName(account?.name),
    lastBought: orders.filter((o) => o.kept).flatMap((o) => o.items)[0]?.name ?? null,
    orderOnTheWay: orders.some((o) => o.open),
  };
};

/** The visitor's latest chat, to continue where they left off. */
const mine = async (req: Request) => {
  const a = await accessFor(req);
  mustBeOpen(a);
  const v = visitorIdSchema.safeParse(req.query.visitorId);
  if (!v.success) throw new AppError(httpStatus.BAD_REQUEST, 'visitorId is missing');
  await claimChats(v.data, req.user);
  const chat = await prisma.consultantChat.findFirst({
    where: ownChats(v.data, req.user?.id),
    orderBy: { updatedAt: 'desc' },
  });
  const me = req.user ? await welcome(req.user) : null;
  if (!chat) return { me, chat: null };
  const [rows, cat] = await Promise.all([
    prisma.consultantMessage.findMany({ where: { chatId: chat.id, role: { in: ['USER', 'ASSISTANT'] } }, orderBy: { at: 'desc' }, take: 60 }),
    catalogue(),
  ]);
  return {
    me,
    chat: { id: chat.id, quiz: chat.quiz, updatedAt: chat.updatedAt },
    // what the quick questions found, for a visitor who left before chatting
    picks: rows.length ? [] : inBudget(cardsOf(chat.picks, cat), (chat.quiz as { budget?: unknown } | null)?.budget),
    messages: rows.reverse().map((r) => ({
      id: r.id,
      role: r.role,
      text: r.text,
      rating: r.rating,
      picks: cardsOf(r.picks, cat, r.pickSizes),
      blogs: blogsOf(r.blogs, cat),
    })),
  };
};

const feedback = async (req: Request) => {
  const input = feedbackInput.safeParse(req.body);
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, input.error.issues.map((i) => i.message).join('; '));
  const msg = await prisma.consultantMessage.findUnique({ where: { id: String(req.params.id) } });
  if (!msg || msg.role !== 'ASSISTANT') throw new AppError(httpStatus.NOT_FOUND, 'Message not found');
  await ownChat(msg.chatId, input.data.visitorId, req.user);
  await prisma.consultantMessage.update({
    where: { id: msg.id },
    data: { ...(input.data.rating ? { rating: input.data.rating } : {}), ...(input.data.note !== undefined ? { feedback: maskPrivate(input.data.note) || null } : {}) },
  });
  return { ok: true };
};

/** An order counts as "after the guide" when the visitor used it in the 14 days before. */
const ORDER_WINDOW_DAYS = 14;

/**
 * What became of a recommendation: opened, put in the cart, ordered. Only figures for the owner, nothing a
 * customer sees, so a call that does not fit is ignored quietly.
 */
const track = async (req: Request) => {
  const input = trackInput.safeParse(req.body);
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, input.error.issues.map((i) => i.message).join('; '));
  const d = input.data;
  if (d.kind !== 'order') {
    const chat = await ownChat(d.chatId, d.visitorId, req.user);
    const field = d.kind === 'open' ? 'openedPicks' : 'cartPicks';
    if (chat.picks.includes(d.slug) && !chat[field].includes(d.slug)) await prisma.consultantChat.update({ where: { id: chat.id }, data: { [field]: { push: d.slug } } });
    return { ok: true };
  }
  const [order, chats, linked] = await Promise.all([
    prisma.order.findUnique({ where: { id: d.orderId }, select: { id: true, orderSource: true, orderTime: true, productIds: true } }),
    prisma.consultantChat.findMany({ where: { visitorId: d.visitorId, updatedAt: { gte: new Date(Date.now() - ORDER_WINDOW_DAYS * DAY) } }, orderBy: { updatedAt: 'desc' }, take: 20 }),
    prisma.consultantChat.count({ where: { orderIds: { has: d.orderId } } }),
  ]);
  // only an order just placed on the website, and each order once
  if (!order || order.orderSource !== 'WEBSITE' || Date.now() - order.orderTime.getTime() > DAY || !chats.length || linked) return { ok: true };
  const picks = new Set(chats.flatMap((c) => c.picks));
  const products = await prisma.product.findMany({ where: { id: { in: order.productIds } }, select: { slug: true } });
  await prisma.consultantChat.update({
    where: { id: chats[0].id },
    data: { orderIds: { push: order.id }, orderPicks: { push: products.map((p) => p.slug).filter((x) => picks.has(x) && !chats[0].orderPicks.includes(x)) } },
  });
  return { ok: true };
};

// ---------------------------------------------------------------- admin

const overview = async () => {
  const s = await loadSettings();
  const since = new Date(Date.now() - 30 * DAY);
  const [usage, cat, flagged, chats] = await Promise.all([
    usageToday(),
    catalogue(),
    prisma.consultantMessage.findMany({ where: { feedback: { not: null } }, orderBy: { at: 'desc' }, take: 10, select: { id: true, chatId: true, text: true, feedback: true, at: true } }),
    prisma.consultantChat.findMany({ where: { createdAt: { gte: since }, preview: false }, orderBy: { createdAt: 'desc' }, take: 5000 }),
  ]);
  const answered = { chatId: { in: chats.map((c) => c.id) }, role: 'ASSISTANT' };
  const orderIds = [...new Set(chats.flatMap((c) => c.orderIds))];
  const [answers, up, down, orders] = await Promise.all([
    prisma.consultantMessage.count({ where: answered }),
    prisma.consultantMessage.count({ where: { ...answered, rating: 1 } }),
    prisma.consultantMessage.count({ where: { ...answered, rating: -1 } }),
    prisma.order.findMany({ where: { id: { in: orderIds }, status: { notIn: ['CANCELED', 'RETURNED'] } }, select: { id: true, amount: true } }),
  ]);
  const names = new Map([...cat.items, ...cat.gifts].map((i) => [i.slug, i.name]));
  const counts = new Map<string, number>();
  for (const c of chats) for (const p of c.picks) counts.set(p, (counts.get(p) ?? 0) + 1);
  const topPicks = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([slug, n]) => ({ slug, name: names.get(slug) ?? slug, n }));
  return {
    settings: s,
    model: model(),
    ready: !!process.env.ANTHROPIC_API_KEY,
    usage: { ...usage, capUsd: s.dailyUsd },
    catalogue: { total: cat.items.length, verified: cat.items.filter((i) => i.verified).length, gifts: cat.gifts.length, missing: cat.missing },
    last30: {
      visitors: new Set(chats.map((c) => c.visitorId)).size,
      chats: chats.length,
      quiz: chats.filter((c) => c.quiz).length,
      talked: chats.filter((c) => c.messageCount > 0).length,
      opened: chats.filter((c) => c.openedPicks.length).length,
      carts: chats.filter((c) => c.cartPicks.length).length,
      /** website orders placed within 14 days after using the guide, cancelled and returned ones left out */
      orders: orders.length,
      orderValue: Math.round(orders.reduce((sum, o) => sum + o.amount, 0)),
      /** chats whose visitor then ordered something the guide had recommended */
      boughtPick: chats.filter((c) => c.orderPicks.length).length,
      answers,
      helpful: up,
      notHelpful: down,
      costUsd: Math.round(chats.reduce((sum, c) => sum + c.costUsd, 0) * 100) / 100,
    },
    flagged,
    topPicks,
  };
};

const adminChats = async (q: Record<string, unknown>) => {
  const page = Math.max(1, Number(q.page) || 1);
  const where: Prisma.ConsultantChatWhereInput = q.preview === 'true' ? {} : { preview: false };
  const [rows, total] = await Promise.all([
    prisma.consultantChat.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * 30, take: 30 }),
    prisma.consultantChat.count({ where }),
  ]);
  const firsts = await prisma.consultantMessage.findMany({ where: { chatId: { in: rows.map((r) => r.id) }, role: 'USER' }, orderBy: { at: 'asc' }, select: { chatId: true, text: true } });
  const first = new Map<string, string>();
  for (const f of firsts) if (!first.has(f.chatId)) first.set(f.chatId, f.text.slice(0, 120));
  return {
    total,
    page,
    chats: rows.map((r) => ({ id: r.id, signedIn: !!r.userId, preview: r.preview, lang: r.lang, quiz: !!r.quiz, picks: r.picks, messages: r.messageCount, costUsd: r.costUsd, page: r.page, inCart: r.cartPicks.length, orders: r.orderIds.length, firstQuestion: first.get(r.id) ?? null, updatedAt: r.updatedAt })),
  };
};

const adminChat = async (id: string) => {
  const chat = await prisma.consultantChat.findUnique({ where: { id } });
  if (!chat) throw new AppError(httpStatus.NOT_FOUND, 'Chat not found');
  const messages = await prisma.consultantMessage.findMany({ where: { chatId: id }, orderBy: { at: 'asc' }, take: 200 });
  return { chat: { ...chat, visitorId: undefined, userId: undefined, signedIn: !!chat.userId }, messages };
};

const saveSettings = async (raw: unknown, user: AuthUser) => {
  const p = settingsPatch.safeParse(raw);
  if (!p.success) throw new AppError(httpStatus.BAD_REQUEST, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const stored = await readStored();
  const before = await loadSettings();
  const after = cleanSettings({ ...before, ...p.data, previewKey: before.previewKey });
  await saveStored({ ...stored, consultant: after }, user.id);
  forgetCatalogue();
  return after;
};

const newPreviewKey = async (user: AuthUser) => {
  const stored = await readStored();
  const s = cleanSettings(stored.consultant);
  s.previewKey = crypto.randomBytes(12).toString('hex');
  await saveStored({ ...stored, consultant: s }, user.id);
  return s;
};

export const ConsultantServices = { config, quiz, chat, chatStream, mine, track, feedback, overview, adminChats, adminChat, saveSettings, newPreviewKey };
