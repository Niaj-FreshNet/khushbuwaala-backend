// What a customer is told about a product's stock. Every customer-facing place (shop lists, product
// page, search, scent guide, Google feed, order lines) asks here, so they can never disagree.
//
// The stock itself is always kept (orders, returns, purchases and corrections move `Product.stock`);
// admin pages, alerts, costing and the AI stock checks read that real number, never this helper.
//   switch OFF (`showStockPublicly` false or missing): always available, whatever the stock is
//   switch ON, stock above 0: available
//   switch ON, stock 0 or below: pre-order (still orderable, ships later), never "out of stock"
import type { Prisma } from '@prisma/client';

export type Availability = 'in_stock' | 'preorder';

export type AvailabilityInfo = {
  availability: Availability;
  /** true for in_stock, false for preorder (kept for older shop pages) */
  inStock: boolean;
  isPreOrder: boolean;
};

type StockFields = { showStockPublicly?: boolean | null; stock?: number | null };

export const availabilityOf = (product: StockFields): AvailabilityInfo => {
  const isPreOrder = product.showStockPublicly === true && !((product.stock ?? 0) > 0);
  return { availability: isPreOrder ? 'preorder' : 'in_stock', inStock: !isPreOrder, isPreOrder };
};

/**
 * Which of these products are on pre-order right now. Order lines get their `isPreOrder` mark from
 * this (read inside the order's transaction, before its own stock is taken), never from the browser.
 */
export const preOrderProductIds = async (tx: Prisma.TransactionClient, productIds: (string | null | undefined)[]): Promise<Set<string>> => {
  const ids = [...new Set(productIds.filter((id): id is string => !!id))];
  if (!ids.length) return new Set();
  const rows = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true, showStockPublicly: true } });
  return new Set(rows.filter((p) => availabilityOf(p).isPreOrder).map((p) => p.id));
};

const DAY_MS = 86_400_000;

/** The day a pre-order ships at the latest, as Google's `availability_date` (start of that day in Dhaka). */
export const preOrderShipDate = (leadDays: number, now: Date = new Date()): string => {
  const dhaka = new Date(now.getTime() + 6 * 3_600_000 + leadDays * DAY_MS);
  return `${dhaka.toISOString().slice(0, 10)}T00:00+0600`;
};
