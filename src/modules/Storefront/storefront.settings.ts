// What the shop owner can change about the storefront without a developer: the announcement bar,
// the hero banners and the product rows on the home page. Pure functions: defaults + cleaning of
// whatever the admin screen sends, so the storefront can always render what is stored.

export type HeroSlide = {
  image: string;
  mobileImage?: string;
  /** Pixel size of the pictures as uploaded. The storefront shapes the banner box from these, so a
   *  picture is shown whole instead of being cut to a fixed strip. Absent on banners saved earlier. */
  imageWidth?: number;
  imageHeight?: number;
  mobileWidth?: number;
  mobileHeight?: number;
  alt: string;
  /** Empty = no button: the whole banner is the link (for artwork that carries its own text). */
  buttonText: string;
  link: string;
};

export type HomeRow = {
  title: string;
  /** Written like a shop address: "category=oriental-attar", "notes=oud&maxPrice=500", "sort=newest" */
  query: string;
  href: string;
  linkLabel: string;
  enabled: boolean;
};

/** What the shop says on a pre-order (a product whose stock is shown to customers and is at 0 or below). */
export type PreOrderSettings = {
  leadText: { en: string; bn: string };
  /** Days until a pre-order ships at the latest: the date Google's listing needs. */
  leadDays: number;
};

export type StorefrontSettings = {
  preOrder: PreOrderSettings;
  notices: string[];
  hero: HeroSlide[];
  homeRows: HomeRow[];
};

// The storefront as it was before this screen existed.
export const DEFAULT_SETTINGS: StorefrontSettings = {
  preOrder: { leadText: { en: 'Ships in 3-7 days', bn: '৩-৭ দিনের মধ্যে পাঠানো হবে' }, leadDays: 7 },
  notices: ['Free shipping on orders over ৳1000', 'Premium Quality, Authentic Products', 'Cash on Delivery Available'],
  hero: [
    { image: '/hero1desktop11.webp', mobileImage: '/hero1mobile11.webp', alt: 'Khushbuwaala perfume oils', buttonText: 'Shop Now', link: '/shop' },
    { image: '/hero2desktop22.webp', mobileImage: '/hero2mobile22.webp', alt: 'Khushbuwaala attars and oud', buttonText: 'Explore Collections', link: '/shop' },
    { image: '/hero3desktop33.webp', mobileImage: '/hero3mobile33.webp', alt: 'Khushbuwaala attars and oud', buttonText: 'Best Sellers', link: '/shop?sort=popular' },
  ],
  homeRows: [
    { title: 'Best Sellers', query: 'sort=popular&inStock=1', href: '/shop', linkLabel: 'See all perfumes', enabled: true },
    { title: 'Arabian Attar', query: 'category=oriental-attar&inStock=1', href: '/oriental-attar', linkLabel: 'All Arabian attar', enabled: true },
    { title: 'Oud Collection', query: 'category=artificial-oud&inStock=1', href: '/artificial-oud', linkLabel: 'All oud', enabled: true },
    { title: 'Inspired Perfume Oils', query: 'category=inspired-perfume-oil&inStock=1', href: '/inspired-perfume-oil', linkLabel: 'All inspired oils', enabled: true },
    { title: 'New Arrivals', query: 'sort=newest&inStock=1', href: '/new-arrivals', linkLabel: 'All new arrivals', enabled: true },
  ],
};

export const LIMITS = { notices: 6, noticeLength: 90, hero: 6, homeRows: 8, title: 50, label: 40, alt: 140, query: 240, leadText: 60, leadDays: 90 } as const;

/** Hosts a banner picture may come from (the storefront only loads images from these). */
const IMAGE_HOSTS = ['res.cloudinary.com'];

const text = (value: unknown, max: number): string =>
  String(value ?? '')
    .replace(/[\u0000-\u001f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** A picture's side in pixels, or nothing when it was not sent or makes no sense. */
const pixels = (value: unknown): number | undefined => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 50 && n <= 20000 ? n : undefined;
};

/** A link inside the shop ("/shop?notes=oud"). Anything else (other sites, javascript:) is refused. */
export const internalLink = (value: unknown): string | null => {
  const v = String(value ?? '').trim();
  if (!/^\/(?!\/)[A-Za-z0-9\-._~/?&=%,+]*$/.test(v) || v.length > 300) return null;
  return v;
};

/** A picture already in the storefront ("/hero1.webp") or uploaded to our image host. */
export const imageUrl = (value: unknown): string | null => {
  const v = String(value ?? '').trim();
  if (!v || v.length > 500) return null;
  if (/^\/(?!\/)[A-Za-z0-9\-._/]+\.(webp|png|jpe?g|avif)$/i.test(v)) return v;
  try {
    const url = new URL(v);
    if (url.protocol !== 'https:' || !IMAGE_HOSTS.includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
};

/** A row's product selection: only the filter names the shop understands, safe characters only. */
const QUERY_KEYS = new Set([
  'q', 'category', 'families', 'notes', 'longevity', 'projection', 'occasions', 'times', 'seasons',
  'gender', 'minPrice', 'maxPrice', 'inStock', 'onSale', 'sort',
]);
export const rowQuery = (value: unknown): string | null => {
  const v = String(value ?? '').trim().replace(/^\?/, '');
  if (!v || v.length > LIMITS.query) return null;
  const parts: string[] = [];
  for (const [key, val] of new URLSearchParams(v)) {
    if (!QUERY_KEYS.has(key)) return null;
    // letters (with Bangla vowel signs), digits and the few separators filters use
    if (!/^[\p{L}\p{M}\p{N} ,._-]{1,80}$/u.test(val)) return null;
    parts.push(`${key}=${encodeURIComponent(val).replace(/%2C/gi, ',')}`);
  }
  return parts.length ? parts.join('&') : null;
};

/** Pre-order wording as sent by the admin; an empty text falls back to the default wording. */
const cleanPreOrder = (value: unknown, problems: string[]): PreOrderSettings => {
  const fallback = DEFAULT_SETTINGS.preOrder;
  if (value === undefined || value === null) return fallback;
  const raw = record(value);
  const lead = record(raw.leadText);
  const days = raw.leadDays === undefined || raw.leadDays === null || raw.leadDays === '' ? fallback.leadDays : Number(raw.leadDays);
  const daysOk = Number.isInteger(days) && days >= 1 && days <= LIMITS.leadDays;
  if (!daysOk) problems.push(`Pre-order: the number of days must be a whole number from 1 to ${LIMITS.leadDays}.`);
  return {
    leadText: {
      en: text(lead.en, LIMITS.leadText) || fallback.leadText.en,
      bn: text(lead.bn, LIMITS.leadText) || fallback.leadText.bn,
    },
    leadDays: daysOk ? days : fallback.leadDays,
  };
};

export type CleanResult = { settings: StorefrontSettings; problems: string[] };

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Turn what the admin screen sent into settings the storefront can render. Each thing that could
 * not be kept is reported in `problems`, so the admin sees exactly what to fix; nothing is
 * silently "corrected" into something else.
 */
export const cleanSettings = (input: unknown): CleanResult => {
  const raw = record(input);
  const problems: string[] = [];

  const notices = list(raw.notices)
    .map((n) => text(n, LIMITS.noticeLength))
    .filter(Boolean)
    .slice(0, LIMITS.notices);

  const hero: HeroSlide[] = [];
  list(raw.hero).slice(0, LIMITS.hero).forEach((entry, i) => {
    const s = record(entry);
    const image = imageUrl(s.image);
    const link = internalLink(s.link);
    if (!image) return void problems.push(`Banner ${i + 1}: the picture must be uploaded here or be a file already on the site.`);
    if (!link) return void problems.push(`Banner ${i + 1}: the link must be a page of the shop, starting with "/".`);
    const mobile = s.mobileImage ? imageUrl(s.mobileImage) : null;
    if (s.mobileImage && !mobile) return void problems.push(`Banner ${i + 1}: the phone picture is not a valid image.`);
    const [w, h, mw, mh] = [pixels(s.imageWidth), pixels(s.imageHeight), pixels(s.mobileWidth), pixels(s.mobileHeight)];
    hero.push({
      image,
      ...(mobile ? { mobileImage: mobile } : {}),
      // a size is only useful as a pair
      ...(w && h ? { imageWidth: w, imageHeight: h } : {}),
      ...(mobile && mw && mh ? { mobileWidth: mw, mobileHeight: mh } : {}),
      alt: text(s.alt, LIMITS.alt) || 'Khushbuwaala',
      // not sent at all = the usual button; sent empty = the owner wants no button
      buttonText: s.buttonText === undefined || s.buttonText === null ? 'Shop Now' : text(s.buttonText, LIMITS.label),
      link,
    });
  });

  const homeRows: HomeRow[] = [];
  list(raw.homeRows).slice(0, LIMITS.homeRows).forEach((entry, i) => {
    const r = record(entry);
    const title = text(r.title, LIMITS.title);
    const query = rowQuery(r.query);
    const href = internalLink(r.href);
    if (!title) return void problems.push(`Row ${i + 1}: a title is needed.`);
    if (!query) return void problems.push(`Row "${title}": the product selection is not valid (for example: category=oriental-attar or notes=oud&maxPrice=500).`);
    if (!href) return void problems.push(`Row "${title}": the "see all" link must be a page of the shop, starting with "/".`);
    homeRows.push({ title, query, href, linkLabel: text(r.linkLabel, LIMITS.label) || 'See all', enabled: r.enabled !== false });
  });

  const preOrder = cleanPreOrder(raw.preOrder, problems);

  return { settings: { preOrder, notices, hero, homeRows }, problems };
};

/** Stored settings with defaults for anything missing or emptied, so the shop never shows a blank bar or hero. */
export const withDefaults = (stored: unknown): StorefrontSettings => {
  const { settings } = cleanSettings(stored);
  const raw = record(stored);
  return {
    preOrder: settings.preOrder,
    notices: Array.isArray(raw.notices) ? settings.notices : DEFAULT_SETTINGS.notices,
    hero: settings.hero.length ? settings.hero : DEFAULT_SETTINGS.hero,
    homeRows: Array.isArray(raw.homeRows) && settings.homeRows.length ? settings.homeRows : DEFAULT_SETTINGS.homeRows,
  };
};
