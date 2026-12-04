// Khushbuwaala at Home: options (areas, free slots, fee), booking, the customer's own bookings, and the
// admin's visit list, status moves and settings. Nothing is charged online; the shop calls to confirm.
import httpStatus from 'http-status';
import type { Request } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { toLocalBdMobile } from '../../utils/bdPhone';
import { nextRef } from '../../utils/shortRef';
import { accessFor, readHomeVisitSettings, saveStored } from '../Consultant/consultant.service';
import { SETTINGS_KEY } from '../Consultant/consultant.pure';
import { ACTIVE, bookingInput, bookingProblems, canMove, cleanHomeSettings, dhakaDate, homeSettingsPatch, openSlots, visitPatch } from './homeVisit.pure';

const json = (v: unknown) => v as Prisma.InputJsonValue;

const settings = async () => cleanHomeSettings(await readHomeVisitSettings());

/** Open to everyone when live; otherwise only with the consultant's preview key or for admins. */
const access = async (req: Request) => {
  const [a, s] = await Promise.all([accessFor(req), settings()]);
  return { settings: s, preview: a.preview, open: s.live || a.preview };
};

const takenSlots = async (from: string) => {
  const rows = await prisma.homeVisit.groupBy({ by: ['date', 'slot'], where: { date: { gte: from }, status: { in: [...ACTIVE] } }, _count: { _all: true } });
  return new Map(rows.map((r) => [`${r.date}|${r.slot}`, r._count._all]));
};

const options = async (req: Request) => {
  const a = await access(req);
  if (!a.open) return { open: false, name: a.settings.name, nameBn: a.settings.nameBn };
  const now = new Date();
  const s = a.settings;
  return {
    open: true,
    preview: a.preview && !s.live,
    name: s.name,
    nameBn: s.nameBn,
    fee: s.fee,
    regularFee: s.regularFee,
    feeNote: s.feeNote,
    feeNoteBn: s.feeNoteBn,
    maxTryItems: s.maxTryItems,
    areas: s.areas,
    days: openSlots(s, now, await takenSlots(dhakaDate(now))),
  };
};

const book = async (req: Request) => {
  const a = await access(req);
  const bn = (req.body as { lang?: unknown } | undefined)?.lang === 'bn';
  if (!a.open) throw new AppError(httpStatus.NOT_FOUND, bn ? 'হোম ভিজিট এখনো চালু হয়নি।' : 'Home visits are not open yet.');
  const input = bookingInput.safeParse(req.body);
  if (!input.success) throw new AppError(httpStatus.BAD_REQUEST, bn ? 'ফর্মের সব ঘর ঠিকমতো পূরণ করুন।' : input.error.issues.map((i) => i.message).join(' '));
  const b = input.data;
  const s = a.settings;
  const now = new Date();
  const problems = bookingProblems(b, s, openSlots(s, now, await takenSlots(dhakaDate(now))));
  if (problems.length) throw new AppError(httpStatus.BAD_REQUEST, problems.join(' '));
  const phone = toLocalBdMobile(b.phone) as string;

  const open = await prisma.homeVisit.count({ where: { phone, status: { in: [...ACTIVE] } } });
  if (open >= 2) throw new AppError(httpStatus.CONFLICT, bn ? 'আপনার আগের ভিজিটের অনুরোধ আমাদের কাছে আছে। আমরা কল করব; কিছু বদলাতে চাইলে হোয়াটসঅ্যাপে লিখুন।' : 'You already have visits booked. We will call you about them; for changes message us on WhatsApp.');

  const products = b.tryItems.length
    ? await prisma.product.findMany({ where: { slug: { in: b.tryItems }, published: true }, select: { id: true, slug: true, name: true } })
    : [];
  const tryItems = b.tryItems.map((slug) => products.find((p) => p.slug === slug)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => ({ productId: p.id, slug: p.slug, name: p.name }));

  const visit = await prisma.homeVisit.create({
    data: {
      ref: await nextRef('homeVisit'),
      name: b.name,
      phone,
      area: b.area,
      address: b.address,
      date: b.date,
      slot: b.slot,
      tryItems: json(tryItems),
      surprise: b.surprise,
      note: b.note || null,
      lang: b.lang,
      source: b.chatId ? 'CONSULTANT' : 'WEB',
      chatId: b.chatId ?? null,
      userId: req.user?.id ?? null,
      visitorId: b.visitorId ?? null,
      feeRegular: s.regularFee,
      feeCharged: s.fee,
      feeNote: s.feeNote || null,
      history: json([{ at: now.toISOString(), by: req.user?.name ?? 'Customer', what: 'Booked on the website' }]),
    },
    select: { id: true, ref: true, date: true, slot: true, area: true, feeCharged: true, feeRegular: true, status: true },
  });
  return visit;
};

const mine = async (user: AuthUser) => ({
  visits: await prisma.homeVisit.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { id: true, ref: true, status: true, date: true, slot: true, area: true, tryItems: true, feeCharged: true, createdAt: true },
  }),
});

// ---------------------------------------------------------------- admin

const list = async (q: Record<string, unknown>) => {
  const where: Prisma.HomeVisitWhereInput = {};
  const view = String(q.view ?? 'upcoming');
  const today = dhakaDate(new Date());
  if (view === 'upcoming') where.AND = [{ status: { in: [...ACTIVE] } }];
  else if (view === 'past') where.AND = [{ status: { in: ['DONE', 'CANCELED', 'NO_SHOW'] } }];
  const rows = await prisma.homeVisit.findMany({
    where,
    orderBy: view === 'upcoming' ? [{ date: 'asc' }, { slot: 'asc' }] : [{ date: 'desc' }, { slot: 'desc' }],
    take: 200,
  });
  const counts = await prisma.homeVisit.groupBy({ by: ['status'], _count: { _all: true } });
  const done = await prisma.homeVisit.findMany({ where: { status: 'DONE' }, select: { result: true, saleAmount: true, feeCharged: true } });
  return {
    today,
    visits: rows,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    results: {
      done: done.length,
      sold: done.filter((d) => d.result === 'SOLD').length,
      sales: done.reduce((t, d) => t + (d.saleAmount ?? 0), 0),
      fees: done.reduce((t, d) => t + (d.feeCharged ?? 0), 0),
    },
    settings: await settings(),
  };
};

const update = async (id: string, raw: unknown, user: AuthUser) => {
  const p = visitPatch.safeParse(raw);
  if (!p.success) throw new AppError(httpStatus.BAD_REQUEST, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const v = await prisma.homeVisit.findUnique({ where: { id } });
  if (!v) throw new AppError(httpStatus.NOT_FOUND, 'Visit not found');
  const d = p.data;
  const data: Prisma.HomeVisitUpdateInput = {};
  const what: string[] = [];
  if (d.status && d.status !== v.status) {
    if (!canMove(v.status, d.status)) throw new AppError(httpStatus.CONFLICT, `A ${v.status.toLowerCase()} visit cannot become ${d.status.toLowerCase()}.`);
    data.status = d.status;
    what.push(`status ${v.status} → ${d.status}`);
  }
  if (d.staffName !== undefined && d.staffName !== (v.staffName ?? '')) {
    data.staffName = d.staffName || null;
    what.push(`Fragrance expert: ${d.staffName || 'none'}`);
  }
  if (d.date && d.date !== v.date) {
    data.date = d.date;
    what.push(`day ${v.date} → ${d.date}`);
  }
  if (d.slot && d.slot !== v.slot) {
    data.slot = d.slot;
    what.push(`time ${v.slot} → ${d.slot}`);
  }
  if (d.adminNote !== undefined) data.adminNote = d.adminNote || null;
  if (d.feeCharged !== undefined && d.feeCharged !== v.feeCharged) {
    data.feeCharged = d.feeCharged;
    what.push(`fee ৳${v.feeCharged} → ৳${d.feeCharged}`);
  }
  if (d.result) data.result = d.result;
  if (d.orderInvoice !== undefined) {
    const inv = d.orderInvoice.replace(/^#/, '').trim();
    if (inv) {
      const order = await prisma.order.findUnique({ where: { invoice: inv }, select: { invoice: true, amount: true } });
      if (!order) throw new AppError(httpStatus.NOT_FOUND, `No order with invoice ${inv}.`);
      data.orderInvoice = order.invoice;
      data.saleAmount = order.amount;
      data.result = 'SOLD';
      what.push(`sale #${order.invoice} ৳${order.amount}`);
    } else {
      data.orderInvoice = null;
      data.saleAmount = null;
    }
  }
  const history = Array.isArray(v.history) ? (v.history as unknown[]) : [];
  if (what.length) data.history = json([...history, { at: new Date().toISOString(), by: user.name, what: what.join(', ') }]);
  return prisma.homeVisit.update({ where: { id }, data });
};

const saveSettings = async (raw: unknown, user: AuthUser) => {
  const p = homeSettingsPatch.safeParse(raw);
  if (!p.success) throw new AppError(httpStatus.BAD_REQUEST, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const row = await prisma.aiSetting.findUnique({ where: { key: SETTINGS_KEY } });
  const stored = row?.data && typeof row.data === 'object' ? (row.data as Record<string, unknown>) : {};
  const after = cleanHomeSettings({ ...cleanHomeSettings(stored.homeVisit), ...p.data });
  await saveStored({ ...stored, homeVisit: after }, user.id);
  return after;
};

export const HomeVisitServices = { options, book, mine, list, update, saveSettings, settings };
