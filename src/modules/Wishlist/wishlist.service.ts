// A signed-in customer's saved products. One row per (user, product).
import httpStatus from 'http-status';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { ProductRow } from '../../types/records';
import { LEAN_PRODUCT_INCLUDE } from '../Product/product.constant';
import { formatProductListingResponse } from '../Product/product.service';

export const MAX_WISHLIST_ITEMS = 200;

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** Keep only well-formed, distinct product ids (anything else would crash the database driver). */
export const cleanProductIds = (input: unknown, max = MAX_WISHLIST_ITEMS): string[] => {
  const raw = Array.isArray(input) ? input : [input];
  const ids = raw.filter((v): v is string => typeof v === 'string' && OBJECT_ID.test(v)).map((v) => v.toLowerCase());
  return Array.from(new Set(ids)).slice(0, max);
};

export type WishlistEntry = { productId: string; createdAt: Date };

/** Newest first, one entry per product (old data or a double tap may have left repeats). */
export const dedupeEntries = (rows: WishlistEntry[]): WishlistEntry[] => {
  const seen = new Set<string>();
  return [...rows]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .filter((r) => (seen.has(r.productId) ? false : (seen.add(r.productId), true)));
};

const getWishlist = async (userId: string) => {
  const rows = dedupeEntries(
    await prisma.wishlist.findMany({ where: { userId }, select: { productId: true, createdAt: true } })
  );
  if (!rows.length) return [];

  const products: ProductRow[] = await prisma.product.findMany({
    where: { id: { in: rows.map((r) => r.productId) } },
    include: LEAN_PRODUCT_INCLUDE,
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  return rows.map((row) => {
    const product = byId.get(row.productId);
    // A product that was hidden stays in the list (greyed out) so the customer can remove it
    // and gets it back if it returns. Its price and sizes are not sent.
    if (!product) return { productId: row.productId, addedAt: row.createdAt, available: false, product: null };
    if (!product.published) {
      return {
        productId: row.productId,
        addedAt: row.createdAt,
        available: false,
        product: { id: product.id, name: product.name, slug: product.slug, primaryImage: product.primaryImage },
      };
    }
    return { productId: row.productId, addedAt: row.createdAt, available: true, product: formatProductListingResponse(product) };
  });
};

const addMany = async (userId: string, productIds: string[]) => {
  if (!productIds.length) return 0;
  const [existing, published] = await Promise.all([
    prisma.wishlist.findMany({ where: { userId }, select: { productId: true } }),
    prisma.product.findMany({ where: { id: { in: productIds }, published: true }, select: { id: true } }),
  ]);
  const have = new Set(existing.map((e) => e.productId));
  const room = Math.max(0, MAX_WISHLIST_ITEMS - have.size);
  const toAdd = published.map((p) => p.id).filter((id) => !have.has(id)).slice(0, room);
  if (!toAdd.length) return 0;
  await prisma.wishlist.createMany({ data: toAdd.map((productId) => ({ userId, productId })) });
  return toAdd.length;
};

const addToWishlist = async (userId: string, productId: unknown) => {
  const [id] = cleanProductIds(productId, 1);
  if (!id) throw new AppError(httpStatus.BAD_REQUEST, 'A valid productId is required');
  const product = await prisma.product.findUnique({ where: { id }, select: { published: true } });
  if (!product || !product.published) throw new AppError(httpStatus.NOT_FOUND, 'Product not found');
  await addMany(userId, [id]);
  return { productId: id };
};

/** After login: add what the visitor saved as a guest. Unknown or hidden products are skipped. */
const mergeWishlist = async (userId: string, productIds: unknown) => {
  await addMany(userId, cleanProductIds(productIds));
  return getWishlist(userId);
};

const removeFromWishlist = async (userId: string, productId: string) => {
  const [id] = cleanProductIds(productId, 1);
  if (!id) throw new AppError(httpStatus.BAD_REQUEST, 'A valid productId is required');
  await prisma.wishlist.deleteMany({ where: { userId, productId: id } });
  return { productId: id };
};

const clearWishlist = async (userId: string) => {
  const result = await prisma.wishlist.deleteMany({ where: { userId } });
  return { removed: result.count };
};

/**
 * Admin: every signed-in customer's saved products, newest first, grouped by customer.
 * (Guests keep their wishlist on their own device; the shop cannot see those.)
 */
const getAllWishlistsAdmin = async (searchTerm?: string) => {
  const term = String(searchTerm || '').trim();
  const rows = await prisma.wishlist.findMany({
    where: term
      ? {
          OR: [
            { product: { is: { name: { contains: term, mode: 'insensitive' } } } },
            { user: { is: { name: { contains: term, mode: 'insensitive' } } } },
            { user: { is: { email: { contains: term, mode: 'insensitive' } } } },
            { user: { is: { phone: { contains: term, mode: 'insensitive' } } } },
          ],
        }
      : undefined,
    orderBy: { createdAt: 'desc' },
    take: 1000,
    select: {
      id: true,
      createdAt: true,
      user: { select: { id: true, name: true, email: true, phone: true, imageUrl: true } },
      product: { select: { id: true, name: true, slug: true, primaryImage: true, published: true, variants: { select: { price: true } } } },
    },
  });

  type Group = {
    customer: { id: string; name: string; email: string; phone: string | null; imageUrl: string | null };
    lastAdded: Date;
    items: { id: string; addedAt: Date; product: { id: string; name: string; slug: string; primaryImage: string; available: boolean; fromPrice: number | null } }[];
  };
  const groups = new Map<string, Group>();
  for (const r of rows) {
    if (!r.user || !r.product) continue;
    let g = groups.get(r.user.id);
    if (!g) {
      g = {
        customer: { id: r.user.id, name: r.user.name, email: r.user.email, phone: r.user.phone ?? null, imageUrl: r.user.imageUrl ?? null },
        lastAdded: r.createdAt,
        items: [],
      };
      groups.set(r.user.id, g);
    }
    const prices = r.product.variants.map((v) => v.price).filter((p) => Number.isFinite(p) && p > 0);
    g.items.push({
      id: r.id,
      addedAt: r.createdAt,
      product: {
        id: r.product.id,
        name: r.product.name,
        slug: r.product.slug,
        primaryImage: r.product.primaryImage,
        available: r.product.published !== false,
        fromPrice: prices.length ? Math.min(...prices) : null,
      },
    });
  }
  const customers = [...groups.values()];
  return {
    customers,
    totals: { customers: customers.length, items: customers.reduce((n, c) => n + c.items.length, 0) },
  };
};

export const WishlistServices = { getWishlist, addToWishlist, mergeWishlist, removeFromWishlist, clearWishlist, getAllWishlistsAdmin };
