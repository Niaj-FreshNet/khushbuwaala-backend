import Anthropic from '@anthropic-ai/sdk';
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { PrismaQueryBuilder } from '../../builder/QueryBuilder';
import AppError from '../../errors/AppError';
import { deleteFile } from '../../helpers/fileDelete';
import { prisma } from '../../../prisma/client';
import config from '../../config';
import { dhakaDayStart } from '../../utils/dhakaTime';
import { dhakaYmd } from '../Ai/ai.pure';
import { CHAT_MODELS, costUsd } from '../Ai/ai.chat.pure';
import { anthropic } from '../Ai/ai.chat.service';
import { DiscoveryServices } from '../Discovery/discovery.service';
import {
  BLOG_BANGLA_RULES,
  BLOG_BANGLA_TOOL,
  BLOG_LIMITS,
  blogDraftPrompt,
  cleanBanglaPost,
  cleanProductSlugs,
  excerptOf,
  hasBangla,
  isBlogCategory,
  mergeKeywords,
  nextSlugBase,
  othersWithFaqs,
  parseBlogDraft,
  parseFaqs,
  previewOk,
  previewToken,
  readMinutes,
  safeHtml,
  slugOf,
  type BlogInput,
  type BlogUpdateInput,
} from './blog.pure';

const SHOP_URL = 'https://khushbuwaala.com';
const previewSecret = () => String(process.env.BLOG_PREVIEW_SECRET || config.access_token_secret || 'khushbuwaala-blog');
const idOk = (id: string) => /^[a-f0-9]{24}$/.test(id);

const uniqueSlug = async (base: string, currentId?: string): Promise<string> => {
  const root = base || 'article';
  for (let n = 0; n < 200; n++) {
    const slug = n === 0 ? root : `${root}-${n}`;
    const existing = await prisma.blog.findUnique({ where: { slug }, select: { id: true } });
    if (!existing || existing.id === currentId) return slug;
  }
  throw new AppError(httpStatus.CONFLICT, 'Could not find a free address for this article.');
};

/** Only slugs of products that exist are kept, in the order typed. */
const realProductSlugs = async (slugs: string[] | undefined): Promise<string[]> => {
  const clean = cleanProductSlugs(slugs);
  if (!clean.length) return [];
  const found = await prisma.product.findMany({ where: { slug: { in: clean } }, select: { slug: true } });
  const known = new Set(found.map((p) => p.slug));
  return clean.filter((s) => known.has(s));
};

const bnData = (bn: BlogInput['bn'], staffName: string | null) => {
  const clean = cleanBanglaPost(bn);
  return clean ? { ...clean, updatedAt: new Date(), updatedBy: staffName } : null;
};

const createBlog = async (input: BlogInput, user: { id: string; name?: string | null }) => {
  const slug = await uniqueSlug(slugOf(input.slug || input.title));
  const isPublish = input.isPublish ?? false;
  const faqs = parseFaqs(input.faqs ?? []);
  const bn = bnData(input.bn, user.name ?? null);
  return prisma.blog.create({
    data: {
      userId: user.id,
      title: input.title.trim(),
      content: safeHtml(input.content),
      imageUrl: input.imageUrl || null,
      imageAltText: input.imageAltText?.trim().slice(0, BLOG_LIMITS.alt) || null,
      others: othersWithFaqs(faqs),
      isPublish,
      publishedAt: isPublish ? new Date() : null,
      metaTitle: input.metaTitle?.trim().slice(0, BLOG_LIMITS.metaTitle) || input.title.trim(),
      metaDescription: input.metaDescription?.trim().slice(0, BLOG_LIMITS.metaDescription) || null,
      keywords: mergeKeywords(input.keywords, input.tags),
      category: isBlogCategory(input.category) ? input.category : null,
      productSlugs: await realProductSlugs(input.productSlugs),
      ...(bn ? { bn: { set: bn } } : {}),
      slug,
    },
  });
};

const updateBlog = async (id: string, input: BlogUpdateInput, user: { name?: string | null }) => {
  if (!idOk(id)) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  const existing = await prisma.blog.findUnique({ where: { id } });
  if (!existing) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');

  const data: Prisma.BlogUpdateInput = {};
  if (input.title !== undefined) data.title = input.title.trim();
  if (input.content !== undefined) data.content = safeHtml(input.content);
  if (input.imageUrl !== undefined && input.imageUrl !== existing.imageUrl) {
    if (existing.imageUrl?.includes('/Uploads/')) await deleteFile(existing.imageUrl);
    data.imageUrl = input.imageUrl || null;
  }
  if (input.imageAltText !== undefined) data.imageAltText = input.imageAltText?.trim().slice(0, BLOG_LIMITS.alt) || null;
  if (input.metaTitle !== undefined) data.metaTitle = input.metaTitle?.trim().slice(0, BLOG_LIMITS.metaTitle) || null;
  if (input.metaDescription !== undefined) data.metaDescription = input.metaDescription?.trim().slice(0, BLOG_LIMITS.metaDescription) || null;
  if (input.keywords !== undefined || input.tags) data.keywords = mergeKeywords(input.keywords ?? existing.keywords, input.tags);
  if (input.faqs !== undefined) data.others = othersWithFaqs(parseFaqs(input.faqs ?? []));
  if (input.category !== undefined) data.category = isBlogCategory(input.category) ? input.category : null;
  if (input.productSlugs !== undefined) data.productSlugs = { set: await realProductSlugs(input.productSlugs) };
  if (input.bn !== undefined) {
    const bn = bnData(input.bn, user.name ?? null);
    data.bn = bn ? { set: bn } : { unset: true };
  }
  if (input.isPublish !== undefined) {
    data.isPublish = input.isPublish;
    if (input.isPublish && !existing.publishedAt) data.publishedAt = new Date();
  }

  const everPublished = existing.isPublish || !!existing.publishedAt;
  const base = nextSlugBase({ typedSlug: input.slug, newTitle: input.title, currentSlug: existing.slug, everPublished });
  if (base) data.slug = await uniqueSlug(base, id);

  return prisma.blog.update({ where: { id }, data });
};

// ------------------------------------------------------------------ public reads

const cardSelect = {
  id: true,
  title: true,
  slug: true,
  content: true,
  imageUrl: true,
  imageAltText: true,
  metaDescription: true,
  keywords: true,
  category: true,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
  bn: true,
} as const;
type CardRow = Prisma.BlogGetPayload<{ select: typeof cardSelect }>;

/** A post as the list and "read more" boxes show it: no body, short text in both languages. */
const toCard = (b: CardRow) => {
  const bangla = hasBangla(b.bn);
  return {
    id: b.id,
    title: b.title,
    slug: b.slug,
    imageUrl: b.imageUrl,
    imageAltText: b.imageAltText,
    category: b.category,
    keywords: b.keywords,
    excerpt: excerptOf(b.metaDescription, b.content),
    readMinutes: readMinutes(b.content),
    publishedAt: b.publishedAt ?? b.createdAt,
    updatedAt: b.updatedAt,
    createdAt: b.createdAt,
    bn: bangla
      ? { title: b.bn?.title ?? null, excerpt: excerptOf(b.bn?.metaDescription, b.bn?.content ?? ''), readMinutes: readMinutes(b.bn?.content ?? '') }
      : null,
  };
};

const getAllBlogs = async (queryParams: Record<string, unknown>) => {
  const page = Math.max(1, Math.floor(Number(queryParams.page) || 1));
  const limit = Math.min(48, Math.max(1, Math.floor(Number(queryParams.limit) || 9)));
  const where: Prisma.BlogWhereInput = { isPublish: true };
  if (isBlogCategory(queryParams.category)) where.category = queryParams.category;
  const [rows, total] = await Promise.all([
    prisma.blog.findMany({ where, select: cardSelect, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
    prisma.blog.count({ where }),
  ]);
  return { meta: { page, limit, total, totalPage: Math.max(1, Math.ceil(total / limit)) }, data: rows.map(toCard) };
};

/** Every published post address, for the sitemap. */
const getSlugs = async () => {
  const rows = await prisma.blog.findMany({
    where: { isPublish: true },
    select: { slug: true, updatedAt: true, bn: { select: { title: true, content: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt, hasBn: hasBangla(r.bn) }));
};

/** Published posts that show this product (for the product page). */
const forProduct = async (slug: string) => {
  const rows = await prisma.blog.findMany({
    where: { isPublish: true, productSlugs: { has: slug } },
    select: cardSelect,
    orderBy: { createdAt: 'desc' },
    take: 3,
  });
  return rows.map(toCard);
};

const getBlog = async (slug: string, preview?: unknown) => {
  const blog = await prisma.blog.findUnique({
    where: { slug },
    include: {
      // public route: never send the author's email to visitors
      user: { select: { id: true, name: true, imageUrl: true } },
    },
  });
  if (!blog) return null;
  const isPreview = !blog.isPublish && previewOk(blog.id, preview, previewSecret());
  if (!blog.isPublish && !isPreview) return null;

  const productSlugs = blog.productSlugs ?? [];
  const [products, sameCategory, newest] = await Promise.all([
    DiscoveryServices.bySlugs(productSlugs),
    blog.category
      ? prisma.blog.findMany({ where: { isPublish: true, category: blog.category, NOT: { id: blog.id } }, select: cardSelect, orderBy: { createdAt: 'desc' }, take: 3 })
      : Promise.resolve([]),
    prisma.blog.findMany({ where: { isPublish: true, NOT: { id: blog.id } }, select: cardSelect, orderBy: { createdAt: 'desc' }, take: 4 }),
  ]);
  const related = [...sameCategory, ...newest.filter((b) => !sameCategory.some((s) => s.id === b.id))].slice(0, 3).map(toCard);

  const bangla = hasBangla(blog.bn);
  return {
    blog: {
      id: blog.id,
      title: blog.title,
      slug: blog.slug,
      content: blog.content,
      imageUrl: blog.imageUrl,
      imageAltText: blog.imageAltText,
      metaTitle: blog.metaTitle,
      metaDescription: blog.metaDescription,
      keywords: blog.keywords,
      category: blog.category,
      others: blog.others, // old storefront reads the FAQs from here
      faqs: parseFaqs(blog.others ?? ''),
      publishedAt: blog.publishedAt ?? blog.createdAt,
      createdAt: blog.createdAt,
      updatedAt: blog.updatedAt,
      readMinutes: readMinutes(blog.content),
      user: blog.user,
      bn: bangla
        ? {
            title: blog.bn?.title ?? null,
            content: blog.bn?.content ?? null,
            metaTitle: blog.bn?.metaTitle ?? null,
            metaDescription: blog.bn?.metaDescription ?? null,
            faqs: parseFaqs(blog.bn?.faqs ?? ''),
            readMinutes: readMinutes(blog.bn?.content ?? ''),
          }
        : null,
    },
    products,
    relatedBlogs: related,
    preview: isPreview,
  };
};

// ------------------------------------------------------------------ admin

const getAllBlogsAdmin = async (queryParams: Record<string, unknown>) => {
  const queryBuilder = new PrismaQueryBuilder(queryParams, ['title', 'content', 'keywords']);
  const prismaQuery = queryBuilder.buildWhere().buildSort().buildPagination().buildSelect().getQuery();
  const blogs = await prisma.blog.findMany({
    ...prismaQuery,
    include: { user: { select: { id: true, name: true, imageUrl: true } } },
    orderBy: { createdAt: 'desc' },
  });
  const meta = await queryBuilder.getPaginationMeta((where) => prisma.blog.count({ where }));
  return { meta, data: blogs.map((b) => ({ ...b, hasBn: hasBangla(b.bn) })) };
};

/** One post for the admin editor, with its preview link. */
const getBlogAdmin = async (id: string) => {
  if (!idOk(id)) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  const blog = await prisma.blog.findUnique({ where: { id }, include: { user: { select: { id: true, name: true } } } });
  if (!blog) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  const products = (blog.productSlugs ?? []).length
    ? await prisma.product.findMany({ where: { slug: { in: blog.productSlugs } }, select: { id: true, name: true, slug: true, primaryImage: true, published: true } })
    : [];
  const ordered = (blog.productSlugs ?? []).map((s) => products.find((p) => p.slug === s)).filter((p): p is NonNullable<typeof p> => !!p);
  return {
    ...blog,
    faqs: parseFaqs(blog.others ?? ''),
    bn: blog.bn ? { ...blog.bn, faqs: parseFaqs(blog.bn.faqs ?? '') } : null,
    products: ordered,
    url: `${SHOP_URL}/blog/${blog.slug}`,
    previewUrl: `${SHOP_URL}/blog/${blog.slug}?preview=${previewToken(blog.id, previewSecret())}`,
  };
};

const deleteBlog = async (id: string) => {
  if (!idOk(id)) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  const blog = await prisma.blog.findUnique({ where: { id } });
  if (!blog) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  if (blog.imageUrl?.includes('/Uploads/')) await deleteFile(blog.imageUrl);
  return prisma.blog.delete({ where: { id } });
};

// ------------------------------------------------------------------ Bangla AI draft

const DRAFT_EVENT = 'BLOG_BANGLA_DRAFT';
const draftModel = () => {
  const raw = process.env.AI_BANGLA_MODEL?.trim();
  return raw && CHAT_MODELS[raw] ? raw : 'claude-opus-5-5';
};

/** The AI writes a Bangla version of the saved English post for staff to read. Nothing is saved. */
const draftBangla = async (id: string, note: string | undefined, user: { id: string; name?: string | null }) => {
  if (process.env.AI_BANGLA_ENABLED === '0') throw new AppError(httpStatus.SERVICE_UNAVAILABLE, 'The Bangla AI helper is switched off.');
  if (!idOk(id)) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  const blog = await prisma.blog.findUnique({ where: { id } });
  if (!blog) throw new AppError(httpStatus.NOT_FOUND, 'Blog not found');
  const now = new Date();
  const today = await prisma.aiActionLog.count({ where: { event: DRAFT_EVENT, at: { gte: dhakaDayStart(dhakaYmd(now)) } } });
  if (today >= BLOG_LIMITS.draftsPerDay) {
    throw new AppError(httpStatus.TOO_MANY_REQUESTS, `Today's limit of ${BLOG_LIMITS.draftsPerDay} Bangla article drafts is used up. Try again tomorrow.`);
  }

  const model = draftModel();
  const prompt = blogDraftPrompt(
    { title: blog.title, content: blog.content, metaTitle: blog.metaTitle, metaDescription: blog.metaDescription, faqs: parseFaqs(blog.others ?? '') },
    note,
  );
  let res: Anthropic.Message;
  try {
    res = await anthropic()
      .messages.stream({
        model,
        max_tokens: BLOG_LIMITS.draftMaxTokens,
        system: [{ type: 'text', text: BLOG_BANGLA_RULES, cache_control: { type: 'ephemeral' } }],
        tools: [BLOG_BANGLA_TOOL],
        // Opus 5.5 refuses a forced tool: 'auto' plus the prompt asking for the tool
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: prompt }],
      })
      .finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new AppError(httpStatus.TOO_MANY_REQUESTS, 'The AI service is busy. Try again in a minute.');
    if (e instanceof Anthropic.APIError) throw new AppError(httpStatus.BAD_GATEWAY, `The AI service did not answer (${e.status ?? 'network'}). Try again.`);
    throw e;
  }
  const spent = costUsd(model, res.usage);
  const call = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
  const result = call ? parseBlogDraft(call.input) : null;
  await prisma.aiActionLog.create({
    data: {
      event: DRAFT_EVENT,
      actor: user.id,
      actorName: user.name ?? null,
      detail: { blogId: id, model, costUsd: spent, ok: !!result, stop: res.stop_reason } as Prisma.InputJsonValue,
    },
  });
  if (!result) throw new AppError(httpStatus.BAD_GATEWAY, 'The AI did not write a usable draft. Please try again.');
  if (res.stop_reason === 'max_tokens') result.note = `${result.note ? `${result.note} ` : ''}(The draft was cut short: check the end.)`;
  return { draft: result, model, costUsd: spent, left: Math.max(0, BLOG_LIMITS.draftsPerDay - today - 1) };
};

export const BlogServices = {
  createBlog,
  getAllBlogs,
  getAllBlogsAdmin,
  getBlog,
  getBlogAdmin,
  getSlugs,
  forProduct,
  updateBlog,
  deleteBlog,
  draftBangla,
};
