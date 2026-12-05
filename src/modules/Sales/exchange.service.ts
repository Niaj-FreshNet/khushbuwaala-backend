/**
 * Exchange: database side. Rules and money in exchange.pure.ts (read its header first).
 *
 * - findExchangeable(phone): the customer's earlier delivered/completed orders (website and manual),
 *   each line with what is still returnable, its credit and any policy warnings.
 * - prepareExchange(requests): checks what staff ticked, before the sale is saved.
 * - applyExchange(tx, ...): inside the sale's transaction: puts the stock back (StockLog "EXCHANGE_IN")
 *   and links the old order to the new sale. The old order's status and money never change.
 * - undoExchange(tx, order): when the new sale is deleted: takes that stock out again and unlinks.
 */
import httpStatus from 'http-status';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import {
  asExchangeItems,
  asExchangedOut,
  daysSince,
  exchangedQty,
  policyWarnings,
  unitCreditOf,
  type ExchangeItem,
  type ExchangedOut,
} from './exchange.pure';

type Tx = Prisma.TransactionClient;

export type ExchangeRequest = { orderId: string; lineId: string; quantity: number };

const DONE_STATUSES = ['DELIVERED', 'COMPLETED'];

const last10 = (phone: string) => String(phone || '').replace(/\D/g, '').slice(-10);

type OldOrder = Prisma.OrderGetPayload<{
  include: { orderItems: { include: { product: { select: { name: true } }; variant: true } }; orderItemCosts: true };
}>;

const loadOrders = (where: Prisma.OrderWhereInput) =>
  prisma.order.findMany({
    where,
    orderBy: { orderTime: 'desc' },
    take: 40,
    include: {
      orderItems: { include: { product: { select: { name: true } }, variant: true } },
      orderItemCosts: true,
    },
  });

/** Every line of an old order with what can still come back and what it is worth. */
const linesOf = (order: OldOrder, now = new Date()) => {
  const out = asExchangedOut(order.exchangedOut);
  const productBill = order.orderItems.reduce((s, l) => s + Number(l.price) * Number(l.quantity), 0);
  const from = order.deliveredAt ?? order.orderTime;
  const daysFrom: 'delivered' | 'ordered' = order.deliveredAt ? 'delivered' : 'ordered';
  const days = daysSince(from, now);
  return order.orderItems.map((l) => {
    const cost = order.orderItemCosts.find((c) => c.cartItemId && String(c.cartItemId) === String(l.id));
    const discounted =
      (Number(order.discountAmount) || 0) > 0 || (l.originalPrice != null && Number(l.originalPrice) > Number(l.price) + 0.5);
    return {
      lineId: l.id,
      productId: l.productId,
      variantId: l.variantId ?? l.variant?.id ?? null,
      name: l.product?.name ?? 'Item',
      size: l.variant?.size ?? l.size ?? null,
      unit: l.variant?.unit ?? l.unit ?? null,
      quantity: l.quantity,
      exchanged: exchangedQty(out, l.id),
      returnable: Math.max(0, l.quantity - exchangedQty(out, l.id)),
      unitCredit: unitCreditOf(Number(l.price), productBill, Number(order.discountAmount) || 0),
      unitCost: cost ? Number(cost.unitCost) || 0 : 0,
      costMissing: !cost || !!cost.costMissing,
      days,
      daysFrom,
      outsidePolicy: policyWarnings({ days, daysFrom, discounted }),
    };
  });
};

/** The customer's earlier delivered or completed orders with returnable items (newest first). */
export const findExchangeable = async (phone: string) => {
  const digits = last10(phone);
  if (digits.length < 10) throw new AppError(httpStatus.BAD_REQUEST, 'Enter the full phone number');
  // Website orders keep the phone in the shipping/billing address, manual sales on the order.
  const raw = (await prisma.order.findRaw({
    filter: {
      status: { $in: DONE_STATUSES },
      $or: [{ phone: { $regex: digits } }, { 'shipping.phone': { $regex: digits } }, { 'billing.phone': { $regex: digits } }],
    },
    options: { projection: { _id: 1 }, sort: { orderTime: -1 }, limit: 40 },
  })) as unknown as { _id: { $oid: string } }[];
  const ids = raw.map((r) => r._id.$oid).filter(Boolean);
  if (!ids.length) return [];
  const orders = await loadOrders({ id: { in: ids } });
  return orders
    .map((o) => ({
      orderId: o.id,
      invoice: o.invoice,
      orderTime: o.orderTime,
      deliveredAt: o.deliveredAt ?? null,
      status: o.status,
      orderSource: o.orderSource,
      lines: linesOf(o).filter((l) => l.returnable > 0),
    }))
    .filter((o) => o.lines.length > 0);
};

/** Check what staff ticked and turn it into the items stored on the new sale. */
export const prepareExchange = async (requests: unknown): Promise<ExchangeItem[]> => {
  if (!Array.isArray(requests) || !requests.length) return [];
  const wanted = (requests as Partial<ExchangeRequest>[]).map((r) => ({
    orderId: String(r?.orderId || ''),
    lineId: String(r?.lineId || ''),
    quantity: Math.floor(Number(r?.quantity) || 0),
  }));
  if (wanted.some((w) => !w.orderId || !w.lineId || w.quantity < 1)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Exchange: each returned item needs its order, line and a quantity of 1 or more');
  }
  const orders = await loadOrders({ id: { in: [...new Set(wanted.map((w) => w.orderId))] } });
  const items: ExchangeItem[] = [];
  for (const w of wanted) {
    const order = orders.find((o) => o.id === w.orderId);
    if (!order) throw new AppError(httpStatus.BAD_REQUEST, 'Exchange: the earlier order was not found');
    if (!DONE_STATUSES.includes(order.status)) {
      throw new AppError(httpStatus.BAD_REQUEST, `Exchange: order #${order.invoice} is ${order.status}, not delivered`);
    }
    const line = linesOf(order).find((l) => l.lineId === w.lineId);
    if (!line) throw new AppError(httpStatus.BAD_REQUEST, `Exchange: that item is not on order #${order.invoice}`);
    const already = items.filter((i) => i.fromLineId === w.lineId).reduce((s, i) => s + i.quantity, 0);
    if (w.quantity + already > line.returnable) {
      throw new AppError(
        httpStatus.CONFLICT,
        `Exchange: ${line.name} from #${order.invoice} has only ${line.returnable} left to exchange`,
      );
    }
    items.push({
      fromOrderId: order.id,
      fromInvoice: order.invoice,
      fromLineId: line.lineId,
      productId: line.productId,
      variantId: line.variantId,
      name: line.name,
      size: line.size,
      unit: line.unit,
      quantity: w.quantity,
      unitCredit: line.unitCredit,
      unitCost: line.unitCost,
      costMissing: line.costMissing,
      days: line.days,
      daysFrom: line.daysFrom,
      outsidePolicy: line.outsidePolicy,
    });
  }
  return items;
};

/** Inside the new sale's transaction: stock back on the shelf, old order linked. */
export const applyExchange = async (tx: Tx, items: ExchangeItem[], sale: { id: string; invoice: string }) => {
  if (!items.length) return;
  const at = new Date().toISOString();
  const byOrder = new Map<string, ExchangeItem[]>();
  for (const i of items) byOrder.set(i.fromOrderId, [...(byOrder.get(i.fromOrderId) || []), i]);

  for (const [orderId, list] of byOrder) {
    // Read again inside the transaction: two sales cannot take the same bottle back.
    const old = await tx.order.findUnique({ where: { id: orderId }, include: { orderItems: true } });
    if (!old) throw new AppError(httpStatus.BAD_REQUEST, 'Exchange: the earlier order was not found');
    const out = asExchangedOut(old.exchangedOut);
    for (const i of list) {
      const line = old.orderItems.find((l) => l.id === i.fromLineId);
      const left = (line?.quantity ?? 0) - exchangedQty(out, i.fromLineId);
      if (i.quantity > left) {
        throw new AppError(httpStatus.CONFLICT, `Exchange: ${i.name} from #${old.invoice} was already exchanged`);
      }
      out.push({ lineId: i.fromLineId, quantity: i.quantity, toOrderId: sale.id, toInvoice: sale.invoice, at });
    }
    await tx.order.update({ where: { id: orderId }, data: { exchangedOut: out as unknown as Prisma.InputJsonValue } });
  }

  for (const i of items) {
    const amount = (Number(i.size) || 0) * i.quantity;
    await tx.product.update({
      where: { id: i.productId },
      data: { stock: { increment: amount }, salesCount: { decrement: i.quantity } },
    });
    await tx.stockLog.create({
      data: { productId: i.productId, variantId: i.variantId || null, change: amount, reason: `EXCHANGE_IN #${i.fromInvoice} -> #${sale.invoice}` },
    });
  }
};

/** The new sale is being deleted: the returned items leave the shelf again and the old order is unlinked. */
export const undoExchange = async (tx: Tx, sale: { id: string; invoice: string; exchange?: unknown }) => {
  const items = asExchangeItems(sale.exchange);
  if (!items.length) return;
  for (const orderId of new Set(items.map((i) => i.fromOrderId))) {
    const old = await tx.order.findUnique({ where: { id: orderId }, select: { exchangedOut: true } });
    if (!old) continue;
    const kept: ExchangedOut[] = asExchangedOut(old.exchangedOut).filter((o) => o.toOrderId !== sale.id);
    await tx.order.update({ where: { id: orderId }, data: { exchangedOut: kept as unknown as Prisma.InputJsonValue } });
  }
  for (const i of items) {
    const amount = (Number(i.size) || 0) * i.quantity;
    await tx.product.update({
      where: { id: i.productId },
      data: { stock: { decrement: amount }, salesCount: { increment: i.quantity } },
    });
    await tx.stockLog.create({
      data: { productId: i.productId, variantId: i.variantId || null, change: -amount, reason: `EXCHANGE_UNDONE #${sale.invoice} deleted` },
    });
  }
};
