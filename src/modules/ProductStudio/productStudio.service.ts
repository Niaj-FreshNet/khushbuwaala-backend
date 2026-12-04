// AI Product Studio: the queue of product names, the background researcher, and creating products.
import httpStatus from 'http-status';
import slugify from 'slugify';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { errorMessage } from '../../utils/errorInfo';
import { dhakaDayStart } from '../../utils/dhakaTime';
import { dhakaYmd } from '../Ai/ai.pure';
import { DiscoveryServices } from '../Discovery/discovery.service';
import { ProductServices } from '../Product/product.service';
import type { IProduct } from '../Product/product.interface';
import { ScentReviewServices } from '../ScentReview/scentReview.service';
import { namesFromPage, runResearch } from './productStudio.ai';
import {
  DRAFT_STATUSES,
  STUDIO_LIMITS,
  checkResearch,
  cleanHtml,
  createInput,
  createProblems,
  defaultSizeIndex,
  findDuplicates,
  hostOf,
  nameSimilarity,
  priceGuide,
  queueInput,
  skuFor,
  type CatalogItem,
  type DraftStatus,
  type Research,
} from './productStudio.pure';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const RESEARCH_EVENT = 'PRODUCT_RESEARCH';
const IMPORT_EVENT = 'PRODUCT_PAGE_IMPORT';
const OPEN: DraftStatus[] = ['QUEUED', 'RESEARCHING', 'READY', 'FAILED'];

type HistoryEntry = { at: string; by: string; what: string };
const withEntry = (v: unknown, by: string, what: string) =>
  json([...(Array.isArray(v) ? (v as HistoryEntry[]) : []), { at: new Date().toISOString(), by, what }].slice(-30));

const dailyUsd = () => {
  const n = Number(process.env.AI_PRODUCT_DAILY_USD);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : STUDIO_LIMITS.dailyUsd;
};

// ------------------------------------------------------------------ shared reads

const catalog = async (): Promise<CatalogItem[]> => {
  const rows = await prisma.product.findMany({ select: { id: true, name: true, slug: true, published: true, scentProfile: true, bn: true } });
  return rows.map((p) => {
    const sp = p.scentProfile && typeof p.scentProfile === 'object' ? (p.scentProfile as { inspiredBy?: unknown }) : null;
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      published: p.published,
      inspiredBy: typeof sp?.inspiredBy === 'string' ? sp.inspiredBy : null,
      aliases: p.bn?.aliases ?? [],
    };
  });
};

const categoryList = async () =>
  (await prisma.category.findMany({ select: { id: true, categoryName: true, published: true }, orderBy: { categoryName: 'asc' } })).map((c) => ({
    id: c.id,
    name: c.categoryName,
    published: c.published,
  }));

const competitorHosts = async () =>
  (await prisma.aiCompetitor.findMany({ select: { website: true } })).map((c) => (c.website ? hostOf(c.website) : null)).filter((h): h is string => !!h);

const usage = async () => {
  const logs = await prisma.aiActionLog.findMany({
    where: { event: { in: [RESEARCH_EVENT, IMPORT_EVENT] }, at: { gte: dhakaDayStart(dhakaYmd(new Date())) } },
    select: { event: true, detail: true },
  });
  const spent = logs.reduce((s, l) => s + Number((l.detail as { costUsd?: unknown } | null)?.costUsd ?? 0), 0);
  return {
    spentUsd: Math.round(spent * 100) / 100,
    capUsd: dailyUsd(),
    researches: logs.filter((l) => l.event === RESEARCH_EVENT).length,
    maxResearches: STUDIO_LIMITS.researchPerDay,
    ready: !!process.env.ANTHROPIC_API_KEY && process.env.AI_PRODUCT_ENABLED !== '0',
    runner: runnerStarted,
  };
};

const researchOf = (v: unknown): Research | null => (v && typeof v === 'object' ? (v as Research) : null);

// ------------------------------------------------------------------ queue

const queue = async (raw: unknown, user: AuthUser) => {
  const input = queueInput.safeParse(raw);
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, 'Send 1 to 60 product names (each 2 to 120 letters).');
  const { items, categoryId, source } = input.data;
  if (categoryId && !(await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true } }))) {
    throw new AppError(httpStatus.BAD_REQUEST, 'That category does not exist.');
  }
  const [open, products] = await Promise.all([
    prisma.productDraft.findMany({ where: { status: { in: OPEN } }, select: { name: true } }),
    catalog(),
  ]);
  const batch = `${dhakaYmd(new Date())} ${user.name}: ${new Date().toISOString().slice(11, 19)}`;
  const added: { id: string; name: string; lookAlikes: string[] }[] = [];
  const skipped: { name: string; why: string }[] = [];
  for (const it of items) {
    if (open.some((o) => nameSimilarity(o.name, it.name) >= 0.95)) { skipped.push({ name: it.name, why: 'already in the studio' }); continue; }
    const dups = findDuplicates({ name: it.name, inspiredBy: it.hint }, products, 0.8);
    const d = await prisma.productDraft.create({
      data: {
        name: it.name,
        hint: it.hint || null,
        note: it.note || null,
        categoryId: categoryId ?? null,
        source: source ?? 'TYPED',
        batch,
        createdBy: user.name,
        createdById: user.id,
        history: withEntry([], user.name, 'added to the studio'),
      },
    });
    open.push({ name: it.name });
    added.push({ id: d.id, name: d.name, lookAlikes: dups.map((x) => x.name) });
  }
  setImmediate(() => void tick());
  return { added, skipped };
};

const list = async (status?: string) => {
  const where = status && (DRAFT_STATUSES as readonly string[]).includes(status) ? { status } : {};
  const [rows, grouped, u] = await Promise.all([
    prisma.productDraft.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: {
        id: true, name: true, hint: true, status: true, research: true, error: true, costUsd: true, attempts: true, productId: true,
        reviewId: true, createdBy: true, createdAt: true, updatedAt: true, batch: true, source: true, startedAt: true,
      },
    }),
    prisma.productDraft.groupBy({ by: ['status'], _count: { _all: true } }),
    usage(),
  ]);
  const counts = Object.fromEntries(DRAFT_STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0]));
  return {
    rows: rows.map(({ research, ...r }) => {
      const x = researchOf(research);
      return {
        ...r,
        found: x?.found ?? null,
        confidence: x?.confidence ?? null,
        kind: x?.identity?.kind ?? null,
        inspiredBy: x?.identity?.inspiredBy ?? null,
        productType: x?.productType ?? null,
        categoryName: x?.categoryName ?? null,
        flagCount: x?.flags?.length ?? 0,
        wrongCount: x?.flags?.filter((f) => f.level === 'WRONG').length ?? 0,
        sourceCount: x?.sources?.length ?? 0,
      };
    }),
    counts,
    usage: u,
  };
};

const priceGuideFor = async (categoryId: string | null) => {
  if (!categoryId) return [];
  const variants = await prisma.productVariant.findMany({
    where: { product: { categoryId, published: true }, published: true },
    select: { size: true, unit: true, price: true },
  });
  return priceGuide(variants);
};

const getOne = async (id: string) => {
  const draft = await prisma.productDraft.findUnique({ where: { id } });
  if (!draft) throw new AppError(httpStatus.NOT_FOUND, 'That draft does not exist.');
  const r = researchOf(draft.research);
  const name = r?.name || draft.name;
  const [products, categories, product] = await Promise.all([
    catalog(),
    categoryList(),
    draft.productId ? prisma.product.findUnique({ where: { id: draft.productId }, select: { id: true, name: true, slug: true, published: true } }) : null,
  ]);
  const edits = (draft.edits ?? {}) as { categoryId?: unknown };
  const categoryId = typeof edits.categoryId === 'string' ? edits.categoryId : r?.categoryId ?? draft.categoryId ?? null;
  return {
    draft,
    duplicates: findDuplicates({ name, inspiredBy: r?.identity?.inspiredBy ?? draft.hint }, products.filter((p) => p.id !== draft.productId)),
    priceGuide: await priceGuideFor(categoryId),
    categories,
    product,
    vocab: ScentReviewServices.vocab(),
  };
};

const update = async (id: string, body: Record<string, unknown>, user: AuthUser) => {
  const draft = await prisma.productDraft.findUnique({ where: { id } });
  if (!draft) throw new AppError(httpStatus.NOT_FOUND, 'That draft does not exist.');
  if (draft.status === 'CREATED') throw new AppError(httpStatus.CONFLICT, 'This product was already created. Edit it in Products.');
  const data: Prisma.ProductDraftUpdateInput = {};
  const what: string[] = [];
  if (body.edits !== undefined) {
    if (body.edits !== null && (typeof body.edits !== 'object' || JSON.stringify(body.edits).length > 60000)) throw new AppError(httpStatus.BAD_REQUEST, 'The edits are not valid.');
    data.edits = body.edits === null ? null : json(body.edits);
    what.push('edits saved');
  }
  if (typeof body.note === 'string') {
    data.note = body.note.trim().slice(0, STUDIO_LIMITS.noteMax) || null;
    what.push('note');
  }
  if (typeof body.hint === 'string') {
    data.hint = body.hint.trim().slice(0, STUDIO_LIMITS.hintMax) || null;
    what.push('hint');
  }
  if (body.action === 'discard') {
    if (draft.status === 'RESEARCHING') throw new AppError(httpStatus.CONFLICT, 'Wait until the research finishes.');
    data.status = 'DISCARDED';
    what.push('discarded');
  } else if (body.action === 'restore') {
    if (draft.status !== 'DISCARDED') throw new AppError(httpStatus.CONFLICT, 'Only a discarded draft can be restored.');
    data.status = draft.research ? 'READY' : 'QUEUED';
    what.push('restored');
  } else if (body.action === 'research') {
    if (draft.status === 'RESEARCHING') throw new AppError(httpStatus.CONFLICT, 'The research is already running.');
    data.status = 'QUEUED';
    data.attempts = 0;
    data.error = null;
    what.push('research again');
  }
  if (!what.length) return draft;
  data.history = withEntry(draft.history, user.name, what.join(', '));
  const claimed = await prisma.productDraft.updateMany({ where: { id, updatedAt: draft.updatedAt }, data: data as Prisma.ProductDraftUpdateManyMutationInput });
  if (claimed.count !== 1) throw new AppError(httpStatus.CONFLICT, 'This draft changed meanwhile. Reload and try again.');
  if (body.action === 'research') setImmediate(() => void tick());
  return prisma.productDraft.findUnique({ where: { id } });
};

// ------------------------------------------------------------------ the background researcher

let busy = false;
let runnerStarted = false;

/** Takes back researches that hung (server restart mid-research), up to the attempt limit. */
const recoverStale = async () => {
  const old = new Date(Date.now() - STUDIO_LIMITS.staleMinutes * 60_000);
  await prisma.productDraft.updateMany({ where: { status: 'RESEARCHING', startedAt: { lt: old }, attempts: { lt: STUDIO_LIMITS.maxAttempts } }, data: { status: 'QUEUED' } });
  await prisma.productDraft.updateMany({
    where: { status: 'RESEARCHING', startedAt: { lt: old } },
    data: { status: 'FAILED', error: 'The research stopped half way several times. Press "Research again".' },
  });
};

const researchOne = async (draftId: string) => {
  const draft = await prisma.productDraft.findUnique({ where: { id: draftId } });
  if (!draft) return;
  const [categories, products, hosts] = await Promise.all([categoryList(), catalog(), competitorHosts()]);
  const chosen = draft.categoryId ? categories.find((c) => c.id === draft.categoryId) ?? null : null;
  const lookAlikes = findDuplicates({ name: draft.name, inspiredBy: draft.hint }, products, 0.5).map((d) => d.name);
  let run: Awaited<ReturnType<typeof runResearch>> | null = null;
  try {
    run = await runResearch({
      name: draft.name,
      hint: draft.hint,
      note: draft.note,
      categoryName: chosen?.name ?? null,
      categories: categories.map((c) => c.name),
      lookAlikes,
    });
  } catch (e) {
    await prisma.productDraft.update({
      where: { id: draftId },
      data: { status: draft.attempts >= STUDIO_LIMITS.maxAttempts ? 'FAILED' : 'QUEUED', error: errorMessage(e).slice(0, 300), startedAt: null },
    });
    await prisma.aiActionLog.create({ data: { event: RESEARCH_EVENT, actor: draft.createdById ?? 'studio', actorName: 'studio', detail: json({ draftId, ok: false, error: errorMessage(e).slice(0, 200), costUsd: 0 }) } });
    return;
  }
  const research = run.input
    ? checkResearch(run.input, { seenUrls: run.seen, categories, competitorHosts: hosts, typedName: draft.name, chosenCategoryId: draft.categoryId })
    : null;
  await prisma.aiActionLog.create({
    data: {
      event: RESEARCH_EVENT,
      actor: draft.createdById ?? 'studio',
      actorName: 'studio',
      detail: json({ draftId, name: draft.name, ok: !!research, model: run.model, costUsd: run.costUsd, sources: research?.sources.length ?? 0, stop: run.stop }),
    },
  });
  await prisma.productDraft.update({
    where: { id: draftId },
    data: research
      ? { status: 'READY', research: json(research), error: null, model: run.model, costUsd: { increment: run.costUsd }, startedAt: null, history: withEntry(draft.history, 'AI', `researched (${research.confidence})`) }
      : { status: 'FAILED', error: 'The AI did not hand in a usable research. Press "Research again".', model: run.model, costUsd: { increment: run.costUsd }, startedAt: null },
  });
};

/** One step of the researcher: at most one research at a time, inside the daily limits. */
export const tick = async () => {
  if (busy) return;
  if (!process.env.ANTHROPIC_API_KEY || process.env.AI_PRODUCT_ENABLED === '0') return;
  busy = true;
  try {
    await recoverStale();
    const u = await usage();
    if (u.spentUsd >= u.capUsd || u.researches >= u.maxResearches) return;
    const next = await prisma.productDraft.findFirst({ where: { status: 'QUEUED' }, orderBy: { createdAt: 'asc' }, select: { id: true, updatedAt: true } });
    if (!next) return;
    const claimed = await prisma.productDraft.updateMany({
      where: { id: next.id, status: 'QUEUED', updatedAt: next.updatedAt },
      data: { status: 'RESEARCHING', startedAt: new Date(), attempts: { increment: 1 } },
    });
    if (claimed.count !== 1) return;
    await researchOne(next.id);
  } catch (e) {
    console.error('[product-studio] research', errorMessage(e));
  } finally {
    busy = false;
  }
  // more waiting? carry on without waiting for the timer
  const more = await prisma.productDraft.count({ where: { status: 'QUEUED' } }).catch(() => 0);
  if (more) setTimeout(() => void tick(), 2000).unref();
};

/** Starts the researcher (production, or PRODUCT_STUDIO_RUNNER=1). */
export function startProductStudioRunner() {
  if (process.env.NODE_ENV !== 'production' && process.env.PRODUCT_STUDIO_RUNNER !== '1') return;
  runnerStarted = true;
  setInterval(() => void tick(), 30_000).unref();
  setTimeout(() => void tick(), 10_000).unref();
}

// ------------------------------------------------------------------ names from a competitor's page

const importPage = async (raw: unknown, user: AuthUser) => {
  const url = typeof (raw as { url?: unknown })?.url === 'string' ? (raw as { url: string }).url.trim() : '';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new AppError(httpStatus.BAD_REQUEST, 'Paste the full page address (starting with https://).');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || /^(\d+\.){3}\d+$/.test(host) || host === 'localhost' || host.endsWith('.local') || host.includes('khushbuwaala')) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Use a public https page of another shop.');
  }
  if (process.env.AI_PRODUCT_ENABLED === '0') throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'The product AI is switched off.');
  const u = await usage();
  if (u.spentUsd >= u.capUsd) throw new AppError(httpStatus.TOO_MANY_REQUESTS, `Today's AI budget ($${u.capUsd}) is used up. Try again tomorrow.`);

  const res = await namesFromPage(parsed.toString());
  await prisma.aiActionLog.create({
    data: { event: IMPORT_EVENT, actor: user.id, actorName: user.name, detail: json({ url: parsed.toString(), found: res.names.length, model: res.model, costUsd: res.costUsd }) },
  });
  const [products, open] = await Promise.all([catalog(), prisma.productDraft.findMany({ where: { status: { in: OPEN } }, select: { name: true } })]);
  return {
    url: parsed.toString(),
    note: res.note,
    costUsd: res.costUsd,
    names: res.names.map((n) => {
      const best = findDuplicates({ name: n.name, inspiredBy: n.hint }, products, 0.55)[0] ?? null;
      return {
        ...n,
        weHave: best && best.score >= 0.8 ? { id: best.id, name: best.name, slug: best.slug, score: best.score } : null,
        maybe: best && best.score < 0.8 ? { id: best.id, name: best.name, slug: best.slug, score: best.score } : null,
        inStudio: open.some((o) => nameSimilarity(o.name, n.name) >= 0.95),
      };
    }),
  };
};

// ------------------------------------------------------------------ create the product

const create = async (id: string, raw: unknown, user: AuthUser) => {
  const draft = await prisma.productDraft.findUnique({ where: { id } });
  if (!draft) throw new AppError(httpStatus.NOT_FOUND, 'That draft does not exist.');
  if (draft.status !== 'READY') throw new AppError(httpStatus.CONFLICT, draft.status === 'CREATED' ? 'This product was already created.' : 'Only a researched draft can be created.');
  const parsed = createInput.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new AppError(httpStatus.BAD_REQUEST, `Check "${first?.path.join('.') || 'the form'}": ${first?.message ?? 'not valid'}.`);
  }
  const input = parsed.data;
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const research = researchOf(draft.research);
  const productType = research?.productType ?? 'FRAGRANCE';
  const { problems, decision } = createProblems(input, { isSuperAdmin, productType });

  const slug = slugify(input.name, { lower: true, strict: true });
  const [category, slugTaken, products] = await Promise.all([
    prisma.category.findUnique({ where: { id: input.categoryId }, select: { id: true } }),
    prisma.product.findFirst({ where: { slug }, select: { name: true } }),
    catalog(),
  ]);
  if (!category) problems.push('That category does not exist.');
  if (slugTaken) problems.push(`A product named "${slugTaken.name}" already uses this web address. Change the name a little.`);
  const inspiredBy = (decision?.identity.inspiredBy ?? research?.identity?.inspiredBy) || null;
  const dups = findDuplicates({ name: input.name, inspiredBy }, products, 0.8);
  if (dups.length && !input.notDuplicate) problems.push(`It looks like ${dups.map((d) => `"${d.name}"`).join(', ')}, which we already have. Tick "It is a different product" if you are sure.`);
  if (problems.length) throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, problems.join(' '));

  // claim the draft so two clicks cannot make two products
  const claimed = await prisma.productDraft.updateMany({ where: { id, status: 'READY', updatedAt: draft.updatedAt }, data: { status: 'CREATED' } });
  if (claimed.count !== 1) throw new AppError(httpStatus.CONFLICT, 'This draft changed meanwhile. Reload and try again.');

  const defIdx = defaultSizeIndex(input.variants);
  const payload: IProduct = {
    name: input.name,
    slug,
    description: cleanHtml(input.description),
    primaryImage: input.primaryImage,
    otherImages: input.otherImages,
    videos: [],
    tags: input.tags,
    brand: input.brand || 'Khushbuwaala',
    condition: 'new',
    googleProductCategory: 'Health & Beauty > Personal Care > Cosmetics > Perfume',
    gender: input.gender,
    metaTitle: input.metaTitle || undefined,
    metaDescription: input.metaDescription || undefined,
    origin: input.origin || undefined,
    // scent facts are written only by an approved Scent review (below), never straight from the AI
    perfumeNotes: { top: [], middle: [], base: [] },
    accords: [],
    bestFor: [],
    categoryId: input.categoryId,
    published: input.published,
    materialIds: [],
    fragranceIds: [],
    reviews: [],
    averageRating: 0,
    reviewCount: 0,
    supplier: input.supplier || '',
    stock: input.stock,
    variants: input.variants.map((v, i) => ({
      sku: skuFor(input.name, v.size, v.unit),
      size: v.size,
      unit: v.unit,
      price: v.price,
      compareAtPrice: v.compareAtPrice ?? undefined,
      stock: 0,
      isDefault: i === defIdx,
      published: true,
      images: [],
    })),
  };

  let productId: string;
  try {
    const made = await ProductServices.createProduct(payload, isSuperAdmin);
    productId = (made as { id: string }).id;
  } catch (e) {
    await prisma.productDraft.update({ where: { id }, data: { status: 'READY' } });
    throw e;
  }

  // Bangla name and search spellings (search only; the Bangla story is written later in the product editor)
  if (input.bnName || input.aliases.length) {
    await prisma.product.update({
      where: { id: productId },
      data: { bn: { set: { name: input.bnName || null, description: null, metaTitle: null, metaDescription: null, aliases: input.aliases, updatedAt: new Date(), updatedBy: user.name } } },
    });
  }

  // Scent facts go to Scent review: approved now by the Super Admin, or waiting there for approval
  let reviewId: string | null = null;
  let approved = false;
  if (productType === 'FRAGRANCE' && input.decision) {
    const review = await prisma.scentReview.create({
      data: {
        productId,
        status: 'PENDING',
        confidence: research?.confidence ?? 'LOW',
        batch: 'AI product studio',
        proposal: json({
          ...(decision ?? input.decision),
          summary: research?.summary ?? '',
          flags: research?.flags ?? [],
          questions: research?.questions ?? [],
          sources: (research?.sources ?? []).map((s) => ({ label: s.label, url: s.url, what: s.weak ? `${s.what} (weak: a shop or social page)` : s.what })),
        }),
        draft: json(input.decision),
        history: json([{ at: new Date().toISOString(), by: user.name, what: 'made by AI product studio' }]),
      },
    });
    reviewId = review.id;
    if (input.approveScent && isSuperAdmin && decision) {
      await ScentReviewServices.approve(review.id, { decision }, user);
      approved = true;
    }
  }

  await prisma.productDraft.update({
    where: { id },
    data: {
      productId,
      reviewId,
      edits: json(input),
      history: withEntry(draft.history, user.name, `product created${input.published ? ' and published' : ' (hidden)'}${approved ? ', scent approved' : reviewId ? ', scent waits in Scent review' : ''}`),
    },
  });
  DiscoveryServices.invalidate();
  return { productId, slug, reviewId, scentApproved: approved, published: input.published };
};

export const ProductStudioServices = { queue, list, getOne, update, create, importPage, priceGuideFor, categoryList, usage };
