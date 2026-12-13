// Scent review: research proposals per product, the owner's edits, approval (writes the product) and undo.
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { DiscoveryServices } from '../Discovery/discovery.service';
import { forgetCatalogue } from '../Consultant/consultant.catalogue';
import { canMove, checkDecision, productFields, REVIEW_STATUSES, scentProfile, type ReviewStatus } from './scentReview.pure';
import { ACCORDS, FAMILIES, OCCASIONS, SCALES, SEASONS, TIMES } from './scentReview.vocab';

const json = (v: unknown) => v as Prisma.InputJsonValue;

const SCENT_SELECT = {
  id: true, name: true, slug: true, primaryImage: true, published: true, salesCount: true, gender: true, brand: true,
  description: true, tags: true, accords: true, perfumeNotes: true, bestFor: true, longevity: true, projection: true,
  sillage: true, performance: true, scentProfile: true, supplier: true, category: { select: { categoryName: true } },
} as const;

type HistoryEntry = { at: string; by: string; what: string };
const historyOf = (v: unknown): HistoryEntry[] => (Array.isArray(v) ? (v as HistoryEntry[]) : []);
const withEntry = (v: unknown, by: string, what: string) => json([...historyOf(v), { at: new Date().toISOString(), by, what }].slice(-50));

const sourcesOf = (proposal: unknown): { label: string; url?: string }[] => {
  const s = proposal && typeof proposal === 'object' ? (proposal as { sources?: unknown }).sources : null;
  if (!Array.isArray(s)) return [];
  return s
    .filter((x): x is { label: unknown; url?: unknown } => !!x && typeof x === 'object')
    .map((x) => ({ label: String(x.label ?? '').slice(0, 120), ...(typeof x.url === 'string' && /^https:\/\//.test(x.url) ? { url: x.url } : {}) }))
    .filter((x) => x.label);
};

const vocab = () => ({ families: FAMILIES, accords: ACCORDS, occasions: OCCASIONS, seasons: SEASONS, times: TIMES, scales: SCALES });

const list = async () => {
  const reviews = await prisma.scentReview.findMany({
    select: { id: true, productId: true, status: true, confidence: true, proposal: true, draft: true, ownerNote: true, approvedAt: true, updatedAt: true },
  });
  const products = await prisma.product.findMany({
    where: { id: { in: reviews.map((r) => r.productId) } },
    select: { id: true, name: true, slug: true, primaryImage: true, published: true, salesCount: true, category: { select: { categoryName: true } } },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows = reviews
    .map((r) => {
      const p = byId.get(r.productId);
      const prop = (r.proposal ?? {}) as { flags?: { level?: string }[]; questions?: unknown[]; identity?: { kind?: string; inspiredBy?: string | null } };
      const flags = Array.isArray(prop.flags) ? prop.flags : [];
      return {
        id: r.id,
        productId: r.productId,
        name: p?.name ?? '(product deleted)',
        slug: p?.slug ?? null,
        image: p?.primaryImage ?? null,
        category: p?.category?.categoryName ?? null,
        published: p?.published ?? false,
        salesCount: p?.salesCount ?? 0,
        status: r.status,
        confidence: r.confidence,
        kind: prop.identity?.kind ?? null,
        inspiredBy: prop.identity?.inspiredBy ?? null,
        wrongCount: flags.filter((f) => f.level === 'WRONG').length,
        unsureCount: flags.filter((f) => f.level === 'UNSURE').length,
        questionCount: Array.isArray(prop.questions) ? prop.questions.length : 0,
        hasDraft: !!r.draft,
        hasNote: !!r.ownerNote,
        approvedAt: r.approvedAt,
        updatedAt: r.updatedAt,
      };
    })
    .sort((a, b) => b.salesCount - a.salesCount);
  const counts = Object.fromEntries(REVIEW_STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));
  return { rows, counts, total: rows.length };
};

const getOne = async (id: string) => {
  const review = await prisma.scentReview.findUnique({ where: { id } });
  if (!review) throw new AppError(httpStatus.NOT_FOUND, 'That review does not exist.');
  const product = await prisma.product.findUnique({ where: { id: review.productId }, select: SCENT_SELECT });
  return { review, product, vocab: vocab() };
};

const update = async (id: string, body: Record<string, unknown>, user: AuthUser) => {
  const review = await prisma.scentReview.findUnique({ where: { id } });
  if (!review) throw new AppError(httpStatus.NOT_FOUND, 'That review does not exist.');
  const data: Prisma.ScentReviewUpdateInput = {};
  const what: string[] = [];
  if (body.status !== undefined) {
    const to = body.status as ReviewStatus;
    if (!(REVIEW_STATUSES as readonly string[]).includes(String(to))) throw new AppError(httpStatus.BAD_REQUEST, 'Unknown status.');
    if (!canMove(review.status as ReviewStatus, to)) {
      throw new AppError(httpStatus.CONFLICT, review.status === 'APPROVED' ? 'This product is approved. Undo the approval first.' : 'Use Approve to approve.');
    }
    if (to !== review.status) { data.status = to; what.push(`status ${to}`); }
  }
  if (body.ownerNote !== undefined) {
    const note = typeof body.ownerNote === 'string' ? body.ownerNote.trim().slice(0, 2000) : '';
    data.ownerNote = note || null;
    what.push('note');
  }
  if (body.draft !== undefined) {
    if (review.status === 'APPROVED') throw new AppError(httpStatus.CONFLICT, 'This product is approved. Undo the approval to change it.');
    if (body.draft !== null && (typeof body.draft !== 'object' || JSON.stringify(body.draft).length > 20000)) {
      throw new AppError(httpStatus.BAD_REQUEST, 'The draft is not valid.');
    }
    data.draft = body.draft === null ? null : json(body.draft);
    what.push(body.draft === null ? 'draft cleared' : 'draft saved');
  }
  if (!what.length) return review;
  data.history = withEntry(review.history, user.name, what.join(', '));
  const saved = await prisma.scentReview.update({ where: { id }, data });
  forgetCatalogue();
  return saved;
};

const approve = async (id: string, body: Record<string, unknown>, user: AuthUser) => {
  const { decision, problems } = checkDecision(body.decision);
  if (!decision) throw new AppError(httpStatus.UNPROCESSABLE_ENTITY, problems.join(' '));
  const review = await prisma.scentReview.findUnique({ where: { id } });
  if (!review) throw new AppError(httpStatus.NOT_FOUND, 'That review does not exist.');
  if (review.status === 'APPROVED') throw new AppError(httpStatus.CONFLICT, 'Already approved.');
  const product = await prisma.product.findUnique({ where: { id: review.productId }, select: SCENT_SELECT });
  if (!product) throw new AppError(httpStatus.NOT_FOUND, 'The product no longer exists.');

  // Claim first, so two clicks cannot both write the product.
  const claimed = await prisma.scentReview.updateMany({ where: { id, status: review.status, updatedAt: review.updatedAt }, data: { status: 'APPROVED' } });
  if (claimed.count !== 1) throw new AppError(httpStatus.CONFLICT, 'This review changed meanwhile. Reload and try again.');

  const before = {
    accords: product.accords, perfumeNotes: product.perfumeNotes, bestFor: product.bestFor, gender: product.gender,
    longevity: product.longevity, projection: product.projection, sillage: product.sillage, scentProfile: product.scentProfile,
  };
  const at = new Date();
  try {
    await prisma.product.update({
      where: { id: product.id },
      data: { ...productFields(decision), scentProfile: json(scentProfile(decision, { reviewId: id, by: user.name, at, sources: sourcesOf(review.proposal) })) },
    });
  } catch (e) {
    await prisma.scentReview.update({ where: { id }, data: { status: review.status } });
    throw e;
  }
  DiscoveryServices.invalidate();
  forgetCatalogue();
  return prisma.scentReview.update({
    where: { id },
    data: {
      draft: json(decision), before: json(before), approvedBy: user.name, approvedAt: at,
      history: withEntry(review.history, user.name, decision.ownOilMatches ? 'approved (our oil checked)' : 'approved (facts only)'),
    },
  });
};

const undo = async (id: string, user: AuthUser) => {
  const review = await prisma.scentReview.findUnique({ where: { id } });
  if (!review) throw new AppError(httpStatus.NOT_FOUND, 'That review does not exist.');
  if (review.status !== 'APPROVED' || !review.before) throw new AppError(httpStatus.CONFLICT, 'Only an approved product can be undone.');
  const claimed = await prisma.scentReview.updateMany({ where: { id, status: 'APPROVED', updatedAt: review.updatedAt }, data: { status: 'PENDING' } });
  if (claimed.count !== 1) throw new AppError(httpStatus.CONFLICT, 'This review changed meanwhile. Reload and try again.');
  const b = review.before as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const opt = (v: unknown) => (typeof v === 'string' ? v : null);
  const notes = b.perfumeNotes && typeof b.perfumeNotes === 'object' ? (b.perfumeNotes as Record<string, unknown>) : null;
  await prisma.product.update({
    where: { id: review.productId },
    data: {
      accords: strs(b.accords),
      bestFor: strs(b.bestFor),
      perfumeNotes: notes ? { top: strs(notes.top), middle: strs(notes.middle), base: strs(notes.base) } : null,
      gender: opt(b.gender), longevity: opt(b.longevity), projection: opt(b.projection), sillage: opt(b.sillage),
      scentProfile: b.scentProfile ? json(b.scentProfile) : null,
    },
  });
  DiscoveryServices.invalidate();
  forgetCatalogue();
  return prisma.scentReview.update({
    where: { id },
    data: { before: null, approvedBy: null, approvedAt: null, history: withEntry(review.history, user.name, 'approval undone (old values back)') },
  });
};

export const ScentReviewServices = { list, getOne, update, approve, undo, vocab };
