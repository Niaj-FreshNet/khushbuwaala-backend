// Competitor radar (Phase 3 stage 7): the competitor list, the worker's nightly report and the moves the Super Admin
// ticks off. No customer data is involved anywhere here.
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { movePatch } from './ai.weekly.pure';
import {
  adLibraryUrl,
  competitorCreate,
  competitorUpdate,
  MAX_COMPETITORS,
  mergeRadarMoves,
  nameKey,
  radarPayload,
  radarWindow,
  StoredRadarMove,
} from './ai.radar.pure';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const issues = (e: { issues: { path: (string | number)[]; message: string }[] }) =>
  e.issues.map((i) => (i.path.length && !i.message.includes(':') ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');

// ---------------------------------------------------------------- competitors

type CompetitorRow = Awaited<ReturnType<typeof prisma.aiCompetitor.findMany>>[number];
const view = (c: CompetitorRow) => ({ ...c, adLibraryUrl: adLibraryUrl(c) });

const listCompetitors = async () =>
  (await prisma.aiCompetitor.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] })).map(view);

const sameName = async (name: string, exceptId?: string) => {
  const all = await prisma.aiCompetitor.findMany({ select: { id: true, name: true } });
  return all.some((c) => c.id !== exceptId && nameKey(c.name) === nameKey(name));
};

const createCompetitor = async (raw: unknown, user: AuthUser) => {
  const parsed = competitorCreate.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, issues(parsed.error));
  const p = parsed.data;
  if ((await prisma.aiCompetitor.count()) >= MAX_COMPETITORS) {
    throw new AppError(httpStatus.BAD_REQUEST, `The radar watches at most ${MAX_COMPETITORS} shops. Remove one first.`);
  }
  if (await sameName(p.name)) throw new AppError(httpStatus.CONFLICT, `"${p.name}" is already on the list.`);
  const created = await prisma.aiCompetitor.create({
    data: {
      name: p.name,
      kind: p.kind,
      website: p.website ?? null,
      instagram: p.instagram ?? null,
      facebookPageId: p.facebookPageId ?? null,
      facebookUrl: p.facebookUrl ?? null,
      notes: p.notes || null,
      notesUpdatedAt: p.notes ? new Date() : null,
      active: p.active ?? true,
      createdByName: user.name ?? null,
    },
  });
  return view(created);
};

const updateCompetitor = async (id: string, raw: unknown) => {
  const parsed = competitorUpdate.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, issues(parsed.error));
  const p = parsed.data;
  const c = await prisma.aiCompetitor.findUnique({ where: { id } });
  if (!c) throw new AppError(httpStatus.NOT_FOUND, 'That shop is not on the list.');
  if (p.name !== undefined && (await sameName(p.name, id))) throw new AppError(httpStatus.CONFLICT, `"${p.name}" is already on the list.`);
  const data: Prisma.AiCompetitorUpdateInput = {};
  if (p.name !== undefined) data.name = p.name;
  if (p.kind !== undefined) data.kind = p.kind;
  if (p.website !== undefined) data.website = p.website;
  if (p.instagram !== undefined) data.instagram = p.instagram;
  if (p.facebookPageId !== undefined) data.facebookPageId = p.facebookPageId;
  if (p.facebookUrl !== undefined) data.facebookUrl = p.facebookUrl;
  if (p.active !== undefined) data.active = p.active;
  if (p.notes !== undefined && (p.notes || null) !== c.notes) {
    data.notes = p.notes || null;
    data.notesUpdatedAt = p.notes ? new Date() : null;
  }
  return view(await prisma.aiCompetitor.update({ where: { id }, data }));
};

/** Removes the shop from the list. Past reports keep what they found about it. */
const deleteCompetitor = async (id: string) => {
  const n = await prisma.aiCompetitor.deleteMany({ where: { id } });
  if (!n.count) throw new AppError(httpStatus.NOT_FOUND, 'That shop is not on the list.');
  return { id, deleted: true };
};

/** What the worker needs to look the shops up: names, kinds, public addresses and the owner's notes. */
const workerCompetitors = async () =>
  (await prisma.aiCompetitor.findMany({ where: { active: true }, orderBy: { name: 'asc' } })).map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    website: c.website,
    instagram: c.instagram,
    facebookPageId: c.facebookPageId,
    adLibraryUrl: adLibraryUrl(c),
    notes: c.notes,
    notesUpdatedAt: c.notesUpdatedAt,
  }));

// ---------------------------------------------------------------- the nightly report

/** Store (or replace) a night's report. Moves someone already marked done or skipped keep that mark. */
const upsertReport = async (raw: unknown) => {
  const parsed = radarPayload.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, `Radar report rejected: ${issues(parsed.error)}`);
  const p = parsed.data;
  const existing = await prisma.aiRadarReport.findUnique({ where: { day: p.day } });
  const data = {
    headline: p.headline,
    summary: p.summary,
    moves: json(mergeRadarMoves(p.moves, existing?.moves)),
    facts: json(p.facts),
    model: p.model ?? null,
    costUsd: p.costUsd ?? null,
  };
  const saved = existing
    ? await prisma.aiRadarReport.update({ where: { id: existing.id }, data })
    : await prisma.aiRadarReport.create({ data: { ...data, day: p.day } });
  return { id: saved.id, day: saved.day, replaced: !!existing };
};

const listReports = (limit: number) =>
  prisma.aiRadarReport.findMany({
    orderBy: { day: 'desc' },
    take: Math.min(60, Math.max(1, limit || 14)),
    select: { id: true, day: true, headline: true, createdAt: true, costUsd: true },
  });

const getReport = async (day: string) => {
  const r =
    day === 'latest'
      ? await prisma.aiRadarReport.findFirst({ orderBy: { day: 'desc' } })
      : await prisma.aiRadarReport.findUnique({ where: { day } });
  if (!r) {
    throw new AppError(
      httpStatus.NOT_FOUND,
      day === 'latest' ? 'No radar report yet. It runs every night at 03:30 once a shop is on the list.' : `No radar report for ${day}.`,
    );
  }
  return r;
};

/** Mark one move done, skipped or open again. Refused when the report changed since it was read (a re-run). */
const updateMove = async (id: string, index: number, raw: unknown, user: AuthUser) => {
  const parsed = movePatch.safeParse(raw);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, parsed.error.issues.map((i) => i.message).join('; '));
  const r = await prisma.aiRadarReport.findUnique({ where: { id } });
  if (!r) throw new AppError(httpStatus.NOT_FOUND, 'Radar report not found');
  const moves = [...((r.moves ?? []) as StoredRadarMove[])];
  if (!Number.isInteger(index) || index < 0 || index >= moves.length) throw new AppError(httpStatus.NOT_FOUND, 'That move is not in this report.');
  const { status, note } = parsed.data;
  moves[index] = {
    ...moves[index],
    status,
    ...(note !== undefined ? { note: note || null } : {}),
    doneAt: status === 'OPEN' ? null : new Date().toISOString(),
    doneByName: status === 'OPEN' ? null : (user.name ?? null),
  };
  const n = await prisma.aiRadarReport.updateMany({ where: { id, updatedAt: r.updatedAt }, data: { moves: json(moves) } });
  if (!n.count) throw new AppError(httpStatus.CONFLICT, 'This report changed a moment ago. Refresh and try again.');
  return getReport(r.day);
};

/** For the weekly review: the newest radar night of the week (up to that Saturday), in brief. */
const forWeek = async (weekEnd: string) => {
  const { from, to } = radarWindow(weekEnd);
  const r = await prisma.aiRadarReport.findFirst({ where: { day: { gte: from, lte: to } }, orderBy: { day: 'desc' } });
  if (!r) return null;
  const facts = (r.facts ?? {}) as { changes?: unknown[]; counts?: unknown };
  return {
    day: r.day,
    headline: r.headline,
    summary: r.summary,
    moves: ((r.moves ?? []) as StoredRadarMove[]).map((m) => ({ title: m.title, kind: m.kind, competitor: m.competitor, status: m.status })),
    counts: facts.counts ?? null,
    changes: Array.isArray(facts.changes) ? facts.changes.slice(0, 15) : [],
  };
};

export const AiRadarServices = {
  listCompetitors,
  createCompetitor,
  updateCompetitor,
  deleteCompetitor,
  workerCompetitors,
  upsertReport,
  listReports,
  getReport,
  updateMove,
  forWeek,
};
