// Searching, filtering, counting and sorting of the order and sale lists. Pure: no database
// (tests/orderList.test.ts).
//
// Why this is done here and not in the database query: a website order keeps the customer's name
// and phone in its delivery address (JSON) or in the linked account, and Prisma cannot search
// inside JSON on MongoDB. The search used to look only at `name` and `phone`, which are empty on
// website orders, so most of them could not be found (2026-12-14: 213 of 228).
import { canonicalDistrict, detectDistrict } from '../../utils/bdDistrict';
import { asAddress } from '../../types/records';

type Contact = { name?: string | null; phone?: string | null; email?: string | null; address?: string | null };

/** The fields the list reads; any order row with its lines, customer and salesman fits. */
export type ListRow = {
  invoice?: string | null;
  status?: string | null;
  isPaid?: boolean | null;
  method?: string | null;
  amount?: number | null;
  orderTime?: Date | string | null;
  createdAt?: Date | string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  additionalNotes?: string | null;
  trackingCode?: string | null;
  consignmentId?: number | null;
  shipping?: unknown;
  billing?: unknown;
  productIds?: string[] | null;
  orderItems?: { productId?: string | null }[] | null;
  customer?: Contact | null;
  salesman?: Contact | null;
};

export type ListFilters = {
  searchTerm?: string;
  status?: string;
  payment?: string;
  method?: string;
  /** one district, several separated by commas, OUTSIDE_DHAKA, or NONE (no district known) */
  district?: string;
  productId?: string;
};

export const NO_DISTRICT = 'NONE';
export const OUTSIDE_DHAKA = 'OUTSIDE_DHAKA';

const BN_ZERO = '০'.charCodeAt(0);
const plain = (s: unknown): string =>
  String(s ?? '')
    .normalize('NFC')
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - BN_ZERO))
    .toLowerCase();

/** Digits only, without the country code or the leading 0: +880 1711-222333, 01711222333 and 1711222333 are one number. */
const phoneKey = (s: unknown): string =>
  plain(s).replace(/\D/g, '').replace(/^(00)?880/, '').replace(/^0+/, '');

/** True when the order matches what was typed: every word must be somewhere on the order, in any order. */
export const matchesSearch = (row: ListRow, term: string): boolean => {
  const typed = plain(term).trim().replace(/^#\s*/, '');
  if (!typed) return true;

  const ship = asAddress(row.shipping);
  const bill = asAddress(row.billing);
  const people = [row, ship, bill, row.customer, row.salesman].filter((p): p is Contact => !!p);
  const phones = [row, ship, bill, row.customer].map((p) => phoneKey(p?.phone)).filter(Boolean);
  const text = plain(
    [
      row.invoice,
      ...people.flatMap((p) => [p.name, p.phone, p.email, p.address]),
      ship.district, ship.thana,
      row.additionalNotes, row.trackingCode, row.consignmentId, row.method,
    ].filter((v) => v !== null && v !== undefined && v !== '').join(' \n ')
  );
  const phoneHas = (value: string) => {
    const key = phoneKey(value);
    return key.length >= 3 && phones.some((p) => p.includes(key));
  };

  // a phone typed with spaces, dashes or +880 is one number, not several words
  if (/^[\d\s()+.-]+$/.test(typed) && phoneHas(typed)) return true;
  return typed.split(/\s+/).every((word) => text.includes(word) || (/^[\d+().-]+$/.test(word) && phoneHas(word)));
};

// Working a district out of an address is slow-ish text work, and the same addresses come back on every read.
const districtCache = new Map<string, string | null>();

/** The order's district in the standard spelling (Chittagong and ctg are Chattogram), else read from the address, else null. */
export const districtOf = (row: ListRow): string | null => {
  const ship = asAddress(row.shipping);
  const written = String(ship.district ?? '').trim();
  const address = String(ship.address || row.address || row.customer?.address || '').trim();
  const key = `${written}|${address}`;
  const known = districtCache.get(key);
  if (known !== undefined) return known;
  const found = (written && (canonicalDistrict(written) ?? detectDistrict(written))) || detectDistrict(address) || written || null;
  if (districtCache.size > 20_000) districtCache.clear();
  districtCache.set(key, found);
  return found;
};

const matchesDistrict = (row: ListRow, wanted: string[]): boolean => {
  const d = districtOf(row);
  return wanted.some((w) => (w === NO_DISTRICT ? !d : w === OUTSIDE_DHAKA ? !!d && d !== 'Dhaka' : d === w));
};

const matchesProduct = (row: ListRow, productId: string): boolean => {
  const onLines = (row.orderItems ?? []).map((i) => i.productId).filter(Boolean);
  return (onLines.length ? onLines : row.productIds ?? []).includes(productId);
};

const used = (v?: string) => (v && v !== 'ALL' ? v : undefined);

export type ListCounts = {
  /** Orders per status and per district, each counted with every OTHER filter applied */
  status: Record<string, number>;
  district: { name: string; count: number }[];
};

/** The orders that pass every filter, and how many each status / district choice would show. */
export const filterRows = <R extends ListRow>(rows: R[], f: ListFilters): { rows: R[]; counts: ListCounts } => {
  const status = used(f.status)?.toUpperCase();
  const payment = used(f.payment)?.toUpperCase();
  const method = used(f.method);
  const product = used(f.productId);
  const term = f.searchTerm?.trim() ?? '';
  const districts = (used(f.district) ?? '').split(',').map((d) => d.trim()).filter(Boolean);

  const byStatus: Record<string, number> = {};
  const byDistrict = new Map<string, number>();
  const out: R[] = [];
  for (const row of rows) {
    if (payment === 'PAID' && !row.isPaid) continue;
    if (payment === 'DUE' && row.isPaid) continue;
    if (method && row.method !== method) continue;
    if (product && !matchesProduct(row, product)) continue;
    if (term && !matchesSearch(row, term)) continue;
    const statusOk = !status || row.status === status;
    const districtOk = !districts.length || matchesDistrict(row, districts);
    if (districtOk) byStatus[String(row.status)] = (byStatus[String(row.status)] ?? 0) + 1;
    if (statusOk) {
      const d = districtOf(row) ?? NO_DISTRICT;
      byDistrict.set(d, (byDistrict.get(d) ?? 0) + 1);
    }
    if (statusOk && districtOk) out.push(row);
  }
  return {
    rows: out,
    counts: {
      status: byStatus,
      district: [...byDistrict].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    },
  };
};

const SORT_KEYS = ['orderTime', 'createdAt', 'amount', 'status', 'invoice'] as const;
type SortKey = (typeof SORT_KEYS)[number];

/** Sorts the WHOLE result (it used to be only the 20 rows on screen). `-amount` = largest first. Newest first when equal. */
export const sortRows = <R extends ListRow>(rows: R[], sort?: string): R[] => {
  const first = String(sort || '-orderTime').split(',')[0].trim();
  const desc = first.startsWith('-');
  const name = first.replace(/^-/, '');
  const key: SortKey = SORT_KEYS.find((k) => k === name) ?? 'orderTime';
  const time = (v: unknown) => (v ? new Date(v as string | Date).getTime() : 0);
  const compare = (a: R, b: R): number => {
    if (key === 'orderTime' || key === 'createdAt') return time(a[key]) - time(b[key]);
    if (key === 'amount') return Number(a.amount || 0) - Number(b.amount || 0);
    return String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'en', { numeric: true });
  };
  return [...rows].sort((a, b) => (desc ? compare(b, a) : compare(a, b)) || time(b.orderTime) - time(a.orderTime));
};

/** Page numbers; a page past the end (a filter made the list shorter) becomes the last page. */
export const pageOf = (total: number, page: unknown, limit: unknown) => {
  const size = Math.min(1000, Math.max(1, Math.floor(Number(limit)) || 10));
  const totalPage = Math.ceil(total / size);
  const current = Math.min(Math.max(1, Math.floor(Number(page)) || 1), Math.max(1, totalPage));
  return { total, totalPage, page: current, limit: size, skip: (current - 1) * size };
};
