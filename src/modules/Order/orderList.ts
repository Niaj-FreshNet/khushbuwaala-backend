// The one list behind Orders (website / all) and Manual sales: same search, filters, sorting and totals.
// Every total covers the whole filtered result, whatever page is open.
import { Prisma, type OrderItemCost } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import { dhakaDayEnd, dhakaDayStart } from '../../utils/dhakaTime';
import { FinanceServices, orderProfitOf, summaryShareOf } from '../Finance/finance.service';
import type { AuthUser } from '../../types';
import { filterRows, pageOf, sortRows } from './orderList.pure';
import { badgesForPhones } from '../Customer/customer.service';
import { orderPhone } from '../Customer/customer.pure';
import { bdPhone } from '../Messaging/messaging.render';

const contactSelect = { id: true, name: true, email: true, phone: true, address: true, imageUrl: true } as const;

const pageInclude = {
  customer: { select: contactSelect },
  salesman: { select: { id: true, name: true, imageUrl: true, email: true } },
  orderItems: {
    include: {
      product: { select: { id: true, name: true, primaryImage: true } },
      variant: true,
    },
  },
} satisfies Prisma.OrderInclude;

// What searching, filtering and the money rules read: no product or variant rows.
const scanSelect = {
  id: true, invoice: true, orderTime: true, createdAt: true, status: true, isPaid: true, method: true, amount: true,
  orderSource: true, name: true, phone: true, email: true, address: true, additionalNotes: true,
  trackingCode: true, consignmentId: true, shipping: true, billing: true, productIds: true, cartItems: true,
  shippingCost: true, deliveryCharge: true, discountAmount: true, exchangeCredit: true, returnChargeCollected: true,
  orderItems: { select: { productId: true, price: true, quantity: true } },
  customer: { select: { name: true, phone: true, email: true, address: true } },
  salesman: { select: { name: true, email: true } },
} satisfies Prisma.OrderSelect;

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** One cost row per order line (an old double snapshot must not count twice). */
const costsPerOrder = async (orderIds: string[]): Promise<Map<string, OrderItemCost[]>> => {
  const rows = orderIds.length ? await prisma.orderItemCost.findMany({ where: { orderId: { in: orderIds } } }) : [];
  const byOrder = new Map<string, Map<string, OrderItemCost>>();
  for (const c of rows) {
    const lines = byOrder.get(c.orderId) ?? new Map<string, OrderItemCost>();
    lines.set(c.cartItemId || c.id, c);
    byOrder.set(c.orderId, lines);
  }
  return new Map([...byOrder].map(([id, lines]) => [id, [...lines.values()]]));
};

/**
 * `where`: what the list is limited to (source, salesman, ...). `query`: the page's filters as sent.
 * Dates narrow the database read; the rest is matched on the rows (see orderList.pure.ts).
 */
export const listOrders = async (where: Prisma.OrderWhereInput, query: Record<string, unknown>, user?: AuthUser | null) => {
  const dateFrom = text(query.dateFrom);
  const dateTo = text(query.dateTo);
  const scanWhere: Prisma.OrderWhereInput = {
    ...where,
    // Bangladesh calendar days (the server runs in UTC)
    ...(dateFrom || dateTo
      ? { orderTime: { ...(dateFrom ? { gte: dhakaDayStart(dateFrom) } : {}), ...(dateTo ? { lte: dhakaDayEnd(dateTo) } : {}) } }
      : {}),
  };

  const scanned = await prisma.order.findMany({ where: scanWhere, select: scanSelect });
  const { rows, counts } = filterRows(scanned, {
    searchTerm: text(query.searchTerm),
    status: text(query.status),
    payment: text(query.payment),
    method: text(query.method),
    district: text(query.district),
    productId: text(query.productId),
  });
  const sorted = sortRows(rows, text(query.sort));
  const { skip, ...meta } = pageOf(sorted.length, query.page, query.limit);
  const pageIds = sorted.slice(skip, skip + meta.limit).map((o) => o.id);

  // 🔒 Cost and profit only for the Super Admin
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  // (cost rows are read separately: Prisma's MongoDB relation filter is unreliable for them)
  const [pageRows, costs] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: pageIds } }, include: pageInclude }),
    isSuperAdmin ? costsPerOrder(sorted.map((o) => o.id)) : new Map<string, OrderItemCost[]>(),
  ]);

  const summary = {
    totalCount: sorted.length,
    totalValidCount: 0,
    totalCodAmount: 0,
    totalBillAmount: 0,
    totalRcvAmount: 0,
    paidCount: 0,
    dueCount: 0,
    ...(isSuperAdmin ? { totalProfit: 0 } : {}),
  };
  const shares = new Map<string, ReturnType<typeof summaryShareOf> & { profit?: number }>();
  for (const order of sorted) {
    const share = {
      ...summaryShareOf(order),
      ...(isSuperAdmin ? { profit: orderProfitOf({ ...order, orderItemCosts: costs.get(order.id) ?? [] }) } : {}),
    };
    shares.set(order.id, share);
    summary.totalValidCount += share.valid;
    summary.totalCodAmount += share.cod;
    summary.totalBillAmount += share.bill;
    summary.totalRcvAmount += share.rcv;
    if (share.counted) {
      if (share.paid) summary.paidCount += 1;
      else summary.dueCount += 1;
    }
    if (summary.totalProfit !== undefined) summary.totalProfit += share.profit ?? 0;
  }

  const byId = new Map(pageRows.map((o) => [o.id, o]));
  // stage and order count of each row's customer (by the number on the order, else the account's)
  const phoneOf = (o: (typeof pageRows)[number]) => orderPhone(o) ?? bdPhone(o.customer?.phone);
  const badges = await badgesForPhones(pageRows.map(phoneOf).filter((p): p is string => !!p));
  const data = pageIds
    .map((id) => byId.get(id))
    .filter((o): o is NonNullable<typeof o> => !!o)
    .map((order) => ({
      ...order,
      // the linked account, else the name and phone typed on the order
      customer: order.customer ?? { id: null, name: order.name, phone: order.phone, email: order.email, address: order.address, imageUrl: null },
      // Profit per order: the same rule as Finance (courier returns = collected − fee)
      orderItemCosts: isSuperAdmin ? FinanceServices.resolveOrderItemCosts({ ...order, orderItemCosts: costs.get(order.id) ?? [] }) : [],
      summaryShare: shares.get(order.id),
      customerProfile: (() => { const p = phoneOf(order); return p ? badges.get(p) ?? null : null; })(),
    }));

  return { meta, summary, counts, data };
};
