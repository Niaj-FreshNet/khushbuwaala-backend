// Reading DGePay's answers. Pure functions, no database or network (tested in
// tests/dgepayStatus.test.ts).
import type { DgepayReply } from './checkout.service';

export type DgepayOutcome = 'paid' | 'failed' | 'unclear';

const SUCCESS = ['SUCCESS', 'SUCCESSFUL', 'COMPLETED', 'COMPLETE', 'PAID', 'APPROVED'];
const FAILURE = ['FAILED', 'FAIL', 'FAILURE', 'CANCELLED', 'CANCELED', 'CANCEL', 'DECLINED', 'EXPIRED', 'REJECTED', 'ABORTED'];

const statusWords = (reply: DgepayReply | undefined): string[] => {
  const inner = reply && reply.data && typeof reply.data === 'object' ? (reply.data as DgepayReply) : undefined;
  return [inner?.transaction_status, inner?.txn_status, inner?.status, reply?.transaction_status, reply?.txn_status]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim().toUpperCase());
};

const reportedAmountOf = (reply: DgepayReply | undefined): number => {
  const inner = reply && reply.data && typeof reply.data === 'object' ? (reply.data as DgepayReply) : reply;
  return Number(inner?.amount ?? inner?.txn_amount ?? inner?.paid_amount ?? inner?.total_amount);
};

/**
 * What a status answer means. Only an explicit success with (when given) the full amount counts
 * as paid; an explicit failure is failed; anything else (pending, unknown shape, a lower amount)
 * is unclear and must be left for another check or a person.
 */
export function classifyDgepayStatus(reply: DgepayReply | undefined, expectedAmount: number): {
  outcome: DgepayOutcome;
  words: string[];
  amount: number;
} {
  const words = statusWords(reply);
  const amount = reportedAmountOf(reply);
  const amountOk = !Number.isFinite(amount) || amount <= 0 || amount + 1 >= Number(expectedAmount);
  if (words.some((w) => SUCCESS.includes(w))) {
    return { outcome: amountOk ? 'paid' : 'unclear', words, amount };
  }
  if (words.some((w) => FAILURE.includes(w))) return { outcome: 'failed', words, amount };
  return { outcome: 'unclear', words, amount };
}

/** The names DGePay (and older integrations) have used for the transaction id on the way back. */
const TXN_KEYS = ['unique_txn_id', 'transaction_id', 'txn_id', 'uniqueTxnId', 'transactionId', 'merchant_txn_id'];

/** The transaction id in a callback's query or body, if any (one level deep, decrypted data included). */
export function txnIdFrom(...sources: unknown[]): string | null {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    const obj = source as Record<string, unknown>;
    for (const key of TXN_KEYS) {
      const value = obj[key];
      if ((typeof value === 'string' && value.trim()) || typeof value === 'number') return String(value).trim();
    }
    const inner = obj.data;
    if (inner && typeof inner === 'object') {
      const found = txnIdFrom(inner);
      if (found) return found;
    }
  }
  return null;
}

/** The new state of an order once its online payment is confirmed. Never moves an order backwards. */
export function orderAfterPayment(order: { isPaid: boolean; status: string }): { isPaid: true; method: 'DGEPAY'; status?: 'PROCESSING' } | null {
  if (order.isPaid) return null; // already marked paid (often by hand): nothing to change, no second email
  const status = String(order.status).toUpperCase();
  return status === 'PENDING' ? { isPaid: true, method: 'DGEPAY', status: 'PROCESSING' } : { isPaid: true, method: 'DGEPAY' };
}
