// The catalogue the scent guide reads: every published product with its best scent record (approved, else the
// owner's draft, else our research; see chooseScent), the gift sets and the blog posts. Kept for a minute;
// forgetCatalogue() drops it, so an approval in Scent Review counts from the next question.
import { prisma } from '../../../prisma/client';
import { availabilityOf } from '../../utils/availability';
import { salePrice } from '../Order/orderPricing';
import { catalogLine, catalogParts, chooseScent, giftLine, plainText, type CatalogBase, type CatalogItem, type CatalogSize, type GiftSet } from './consultant.pure';

const CACHE_MS = 60_000;
const GIFT_CATEGORY = 'GIFTS AND PACKAGES';

export type Catalogue = {
  at: number;
  items: CatalogItem[];
  gifts: GiftSet[];
  blogs: { slug: string; title: string; titleBn: string | null; about: string }[];
  /** published products the guide cannot talk about yet (no photo, no scent record, or rejected) */
  missing: string[];
};

let cached: Catalogue | null = null;
let base: CatalogBase | null = null;

export const forgetCatalogue = () => {
  cached = null;
};

export const catalogue = async (): Promise<Catalogue> => {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  const [products, reviews, discounts, blogs] = await Promise.all([
    prisma.product.findMany({
      where: { published: true },
      select: {
        id: true,
        slug: true,
        name: true,
        primaryImage: true,
        description: true,
        stock: true,
        showStockPublicly: true,
        salesCount: true,
        scentProfile: true,
        longevity: true,
        projection: true,
        sillage: true,
        bn: { select: { name: true } },
        category: { select: { categoryName: true } },
        variants: { where: { published: true }, select: { id: true, productId: true, size: true, unit: true, price: true, isDefault: true }, orderBy: { size: 'asc' } },
      },
    }),
    prisma.scentReview.findMany({ select: { productId: true, status: true, confidence: true, proposal: true, draft: true } }),
    prisma.discount.findMany({ where: { productId: { not: null } } }),
    prisma.blog.findMany({ where: { isPublish: true }, select: { slug: true, title: true, metaDescription: true, bn: true }, orderBy: { createdAt: 'desc' }, take: 30 }),
  ]);
  const now = new Date();
  const reviewOf = new Map(reviews.map((r) => [r.productId, r]));
  const out: Catalogue = { at: Date.now(), items: [], gifts: [], missing: [], blogs: blogs.map((b) => ({ slug: b.slug, title: b.title, titleBn: (b.bn?.content && b.bn.title) || null, about: (b.metaDescription ?? '').slice(0, 160) })) };

  for (const p of products) {
    const sizes: CatalogSize[] = p.variants
      .filter((v) => v.price > 0)
      .map((v) => {
        const price = salePrice(v, discounts, now);
        return { id: v.id, size: v.size, unit: String(v.unit), price, was: price < Math.round(v.price) ? Math.round(v.price) : null, isDefault: v.isDefault === true };
      });
    const shared = {
      id: p.id,
      slug: p.slug,
      name: p.name.trim(),
      nameBn: p.bn?.name ?? null,
      image: p.primaryImage ?? '',
      sizes,
      minPrice: sizes.length ? Math.min(...sizes.map((s) => s.price)) : 0,
      inStock: availabilityOf(p).inStock,
      salesCount: p.salesCount ?? 0,
    };
    const ready = !!shared.image && sizes.length > 0;
    const scent = ready ? chooseScent(p, reviewOf.get(p.id)) : null;
    if (ready && p.category?.categoryName === GIFT_CATEGORY) out.gifts.push({ ...shared, about: plainText(p.description, 420) });
    else if (scent) out.items.push({ ...shared, ...scent });
    else out.missing.push(shared.name);
  }
  // a fixed order keeps the AI's cached text the same from one question to the next
  out.items.sort((a, b) => a.slug.localeCompare(b.slug));
  out.gifts.sort((a, b) => b.salesCount - a.salesCount);
  cached = out;
  return out;
};

const BEST_SELLERS = 12;

/** The catalogue as text for the AI: a long part that rarely changes (cached by the AI) and the newest changes. */
export const catalogueText = async () => {
  const cat = await catalogue();
  const best = [...cat.items].sort((a, b) => b.salesCount - a.salesCount).slice(0, BEST_SELLERS);
  const lines = new Map(cat.items.map((i) => [i.slug, catalogLine(i)]));
  // the short lists are one entry each (a name with a space can never be a slug)
  lines.set('BEST SELLERS', `\nBEST SELLERS: ${best.map((i) => i.slug).sort().join(', ')}`);
  if (cat.gifts.length) lines.set('GIFT SETS', `\nGIFT SETS (slug | name | price | what the product page says)\n${cat.gifts.map(giftLine).join('\n')}`);
  if (cat.blogs.length) lines.set('BLOG POSTS', `\nBLOG POSTS\n${cat.blogs.map((b) => `- ${b.slug}: ${b.title}${b.about ? ` (${b.about})` : ''}`).join('\n')}`);
  const parts = catalogParts(base, lines, Date.now());
  base = parts.base;
  return { main: [...parts.base.lines.values()].join('\n'), changes: parts.changes };
};
