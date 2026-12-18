import { prisma } from '../../prisma/client';

/**
 * Short record numbers people can read out, search and write on paper (like an order's invoice):
 * 6 digits counting up from 100001, one counter per kind of record, kept in the `counters`
 * collection. Numbers are never reused; a failed save just skips one.
 */
export const REF_KINDS = ['expense', 'payment', 'stockPurchase', 'investorWithdrawal', 'discount', 'review', 'user', 'campaign', 'homeVisit', 'customer'] as const;
export type RefKind = (typeof REF_KINDS)[number];

export const REF_START = 100000;

type CounterDoc = { value?: { seq?: number } | null };

/** Every counter at least at REF_START (run at start-up and by the back-fill script; safe to repeat). */
export async function ensureRefCounters(): Promise<void> {
  await prisma.$runCommandRaw({
    update: 'counters',
    updates: REF_KINDS.map((k) => ({ q: { _id: k }, u: { $max: { seq: REF_START } }, upsert: true })),
  });
}

export async function nextRef(kind: RefKind): Promise<string> {
  const res = (await prisma.$runCommandRaw({
    findAndModify: 'counters',
    query: { _id: kind },
    update: { $inc: { seq: 1 } },
    upsert: true,
    new: true,
  })) as unknown as CounterDoc;
  const seq = Number(res?.value?.seq) || 0;
  if (seq <= REF_START) {
    // a counter made before ensureRefCounters ran: lift it and take the next one
    await ensureRefCounters();
    return nextRef(kind);
  }
  return String(seq);
}

/** "#100234", "100234" or " 100234 " -> "100234"; anything else -> null */
export const cleanRef = (v: unknown): string | null => {
  const s = String(v ?? '').trim().replace(/^#/, '');
  return /^\d{5,7}$/.test(s) ? s : null;
};
