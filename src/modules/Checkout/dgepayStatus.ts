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
 *
 * What DGePay really answers (seen on this merchant account, 2026-12-05) has no status field,
 * only data.message with data.status_code: "TRANSACTION SUCCESS" / "3" when paid and
 * "TRANSACTION FAILED" / "4" when not. Both parts are needed. Any other pair (a cancel answer
 * has not been seen) is unclear.
 */
export function classifyDgepayStatus(reply: DgepayReply | undefined, expectedAmount: number): {
  outcome: DgepayOutcome;
  words: string[];
  amount: number;
} {
  const words = statusWords(reply);
  const amount = reportedAmountOf(reply);
  const amountOk = !Number.isFinite(amount) || amount <= 0 || amount + 1 >= Number(expectedAmount);
  const inner = reply && reply.data && typeof reply.data === 'object' ? reply.data : undefined;
  const said = String(inner?.message ?? '').trim().toUpperCase();
  const code = String(inner?.status_code);
  const confirmed = said === 'TRANSACTION SUCCESS' && code === '3';
  const refused = said === 'TRANSACTION FAILED' && code === '4';
  const failed = refused || words.some((w) => FAILURE.includes(w));
  const succeeded = confirmed || words.some((w) => SUCCESS.includes(w));
  if (confirmed || refused) words.push(said);
  // an answer that says both success and failure is for a person
  if (succeeded && failed) return { outcome: 'unclear', words, amount };
  if (succeeded) return { outcome: amountOk ? 'paid' : 'unclear', words, amount };
  if (failed) return { outcome: 'failed', words, amount };
  return { outcome: 'unclear', words, amount };
}

/**
 * A status answer may be plain JSON, encrypted as a whole, or encrypted inside `data`.
 * `decrypt` is the gateway's decryptPayload.
 */
export function readStatusReply(body: unknown, decrypt: (sealed: string) => DgepayReply): DgepayReply {
  let reply: DgepayReply;
  if (body && typeof body === 'object') {
    reply = body as DgepayReply;
  } else {
    const text = String(body ?? '');
    try {
      const parsed: unknown = JSON.parse(text);
      reply = parsed && typeof parsed === 'object' ? (parsed as DgepayReply) : decrypt(String(parsed));
    } catch {
      reply = decrypt(text);
    }
  }
  return typeof reply.data === 'string' && reply.data ? { ...reply, data: decrypt(reply.data) } : reply;
}

/** The payment company's own transaction number, for matching with a statement. */
export function bankTxnIdFrom(reply: DgepayReply | undefined): string {
  const inner = reply && reply.data && typeof reply.data === 'object' ? reply.data : reply;
  const found = [inner?.bank_txn_id, inner?.dgepay_txn_id, inner?.third_party_txn_number, inner?.txn_number, inner?.txn_id].find(
    (v) => (typeof v === 'string' && v.trim() !== '') || typeof v === 'number'
  );
  return found === undefined ? '' : String(found).trim();
}

/**
 * The encrypted text DGePay sent with the customer, from the query or the body ('' when there is
 * none). DGePay puts base64 into the return address without encoding it, so every "+" reads back
 * as a space: they are put back, or the text cannot be decrypted.
 */
export function sealedDataFrom(query: unknown, body: unknown): string {
  const dataOf = (v: unknown) => (v && typeof v === 'object' ? (v as { data?: unknown }).data : undefined);
  const found = [body, dataOf(query), dataOf(body)].find((v): v is string => typeof v === 'string' && v.length > 20);
  return found ? found.trim().replace(/ /g, '+') : '';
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
