/**
 * Exchange: a customer brings back an item from an earlier order and it counts toward a new sale.
 *
 * Owner's rules (2026-12-05): flexible, nothing is blocked. Outside the shop policy (over 7 days, or
 * bought at a discount) shows a warning, and staff can still go ahead. The credit is what the customer
 * paid for the item (its share of any order discount taken off), never the old delivery charge.
 * The new sale's delivery charge is paid as usual. The credit may be larger than the new items:
 * then the sale total goes below zero and the shop gives the difference back.
 *
 * Money: the old order keeps its figures. The new sale carries the credit, and its cost snapshot gets
 * one negative row per returned item (revenue -credit, cost -frozen cost), so finance reports the
 * returned item's profit as reversed and the bottle back in stock at its cost.
 *
 * No database here: tested in tests/exchange.test.ts.
 */

export const POLICY_DAYS = 7;

/** One returned item, as stored on the new sale (`Order.exchange.items`). */
export type ExchangeItem = {
  fromOrderId: string;
  fromInvoice: string;
  fromLineId: string; // CartItem id on the old order
  productId: string;
  variantId: string | null;
  name: string;
  size: number | null;
  unit: string | null;
  quantity: number;
  unitCredit: number; // taka per unit given back as credit
  unitCost: number; // the old sale's frozen cost per unit (0 when it had none)
  costMissing: boolean;
  days: number | null; // days from delivery (or the order date) to this exchange
  daysFrom: 'delivered' | 'ordered';
  outsidePolicy: string[]; // reasons, empty = inside the policy
};

/** One exchange recorded on the old order (`Order.exchangedOut`). */
export type ExchangedOut = {
  lineId: string;
  quantity: number;
  toOrderId: string;
  toInvoice: string;
  at: string; // ISO time
};

export const asExchangeItems = (v: unknown): ExchangeItem[] => {
  const items = v && typeof v === 'object' && !Array.isArray(v) ? (v as { items?: unknown }).items : v;
  return Array.isArray(items) ? (items as ExchangeItem[]) : [];
};

export const asExchangedOut = (v: unknown): ExchangedOut[] => (Array.isArray(v) ? (v as ExchangedOut[]) : []);

/** Units of an old line already exchanged in earlier sales. */
export const exchangedQty = (out: ExchangedOut[], lineId: string) =>
  out.filter((o) => String(o.lineId) === String(lineId)).reduce((s, o) => s + (Number(o.quantity) || 0), 0);

/**
 * What the customer paid for ONE unit of a line: its price, less its share of the order-level
 * discount (coupon / extra discount), in whole taka. Delivery is never part of it.
 */
export const unitCreditOf = (linePrice: number, productBill: number, orderDiscount: number) => {
  const price = Math.max(0, Number(linePrice) || 0);
  const bill = Number(productBill) || 0;
  const discount = Math.max(0, Number(orderDiscount) || 0);
  if (bill <= 0 || discount <= 0) return Math.round(price);
  return Math.max(0, Math.round(price * (1 - Math.min(1, discount / bill))));
};

const DAY = 24 * 3600 * 1000;

/** Whole days between the delivery (or order) date and now. */
export const daysSince = (from: Date | string | null | undefined, now: Date = new Date()) => {
  if (!from) return null;
  const t = new Date(from).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / DAY));
};

/**
 * Why an exchange falls outside the shop policy. Warnings only: staff may still go ahead.
 * `discounted` = the item was sold below its list price or the order had a discount.
 */
export const policyWarnings = (p: { days: number | null; daysFrom: 'delivered' | 'ordered'; discounted: boolean }) => {
  const out: string[] = [];
  if (p.days != null && p.days > POLICY_DAYS) {
    out.push(
      p.daysFrom === 'delivered'
        ? `Delivered ${p.days} days ago: the policy allows ${POLICY_DAYS} days`
        : `Ordered ${p.days} days ago (delivery date not recorded): the policy allows ${POLICY_DAYS} days`,
    );
  }
  if (p.discounted) out.push('Bought at a discount: the policy does not cover discounted items unless stated');
  return out;
};

/** Total credit of the returned items. */
export const exchangeCreditOf = (items: Pick<ExchangeItem, 'unitCredit' | 'quantity'>[]) =>
  items.reduce((s, i) => s + (Number(i.unitCredit) || 0) * (Number(i.quantity) || 0), 0);

/**
 * The new sale's total: items - discount - exchange credit + delivery.
 * Below zero = the shop gives that much back to the customer.
 */
export const saleTotalWithExchange = (p: { subtotal: number; discount: number; credit: number; shipping: number }) =>
  Math.round((Number(p.subtotal) || 0) - (Number(p.discount) || 0) - (Number(p.credit) || 0) + (Number(p.shipping) || 0));

/** The negative cost rows the new sale's snapshot gets for the returned items. */
export const exchangeCostRows = (orderId: string, items: ExchangeItem[]) =>
  items
    .filter((i) => i.productId && Number(i.quantity) > 0)
    .map((i) => {
      const qty = Number(i.quantity);
      const unitCost = Number(i.unitCost) || 0;
      const credit = Number(i.unitCredit) || 0;
      return {
        orderId,
        cartItemId: null,
        productId: i.productId,
        variantId: i.variantId || null,
        quantity: -qty,
        sellingUnitPrice: credit,
        liquidUnitCost: 0,
        packagingUnitCost: 0,
        unitCost,
        totalCost: -unitCost * qty,
        totalRevenue: -credit * qty,
        profit: -(credit - unitCost) * qty,
        costMissing: !!i.costMissing,
      };
    });
