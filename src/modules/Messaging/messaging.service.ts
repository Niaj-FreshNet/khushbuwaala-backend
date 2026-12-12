// Customer messages: settings, editable templates, the outbox (queue), automatic order messages,
// promotions, unsubscribe and the "review your order" page.
//
// How a message travels: something happens (an order turns Shipped, a promotion starts) and a
// row is added to `message_logs` as QUEUED, at most once per real-world thing (dedupeKey). The
// sender (every minute, production only) takes due rows, checks the order still fits (e.g. still
// shipped), fills the template, and sends it, or, when the channel has no provider yet, marks it
// MANUAL so staff send it with one click from the admin. Every step is visible in the outbox.
import crypto from 'crypto';
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import config from '../../config';
import { asAddress } from '../../types/records';
import { nextRef } from '../../utils/shortRef';
import { errorMessage } from '../../utils/errorInfo';
import {
  AUTOMATION_EVENTS,
  CHANNELS,
  DEFAULT_SETTINGS,
  DEFAULT_TEMPLATES,
  SAMPLE_VALUES,
  VARIABLES,
  defaultTemplate,
  type AutomationEvent,
  type Channel,
  type MessagingSettings,
  type TemplateDef,
} from './messaging.defaults';
import {
  bdPhone,
  cleanEmail,
  couponBoxHtml,
  emailLayout,
  esc,
  fill,
  firstName,
  itemsTableHtml,
  orderSummaryHtml,
  outsideQuietHours,
  pickChannels,
  smsInfo,
  textToHtml,
  toPlain,
  toWhatsApp,
  unknownPlaceholders,
  type ChannelReady,
  type Line,
  type Vars,
} from './messaging.render';
import { failText, providerStatus, sendEmailMessage, sendSmsMessage, sendWhatsAppTemplate } from './messaging.providers';

type Actor = { id?: string | null } | null | undefined;

// ── Settings ────────────────────────────────────────────────────────────────────────────────

const SETTINGS_KEY = 'main';
let settingsCache: { at: number; value: MessagingSettings } | null = null;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Saved settings laid over the defaults, field by field (a new setting gets its default). */
const mergeSettings = (saved: unknown): MessagingSettings => {
  const s = isObj(saved) ? saved : {};
  const pick = <T extends object>(def: T, v: unknown): T => {
    const o = isObj(v) ? v : {};
    const out = { ...def } as Record<string, unknown>;
    for (const k of Object.keys(def)) {
      const d = (def as Record<string, unknown>)[k];
      const x = o[k];
      if (x === undefined || x === null) continue;
      if (typeof d === 'boolean') out[k] = !!x;
      else if (typeof d === 'number') out[k] = Number.isFinite(Number(x)) ? Number(x) : d;
      else if (typeof d === 'string') out[k] = String(x);
      else if (Array.isArray(d)) out[k] = Array.isArray(x) ? x : d;
      else if (isObj(d)) out[k] = pick(d, x);
    }
    return out as T;
  };
  const merged = pick(DEFAULT_SETTINGS, s);
  for (const e of AUTOMATION_EVENTS) {
    const a = merged.automations[e];
    a.order = (a.order || []).filter((c): c is Channel => CHANNELS.includes(c as Channel));
    if (!a.order.length) a.order = ['EMAIL', 'WHATSAPP', 'SMS'];
    a.mode = a.mode === 'all' ? 'all' : 'first';
    a.sources = a.sources === 'ALL' ? 'ALL' : 'WEBSITE';
    a.delayMinutes = Math.max(0, Math.min(60 * 24 * 30, Math.round(a.delayMinutes)));
  }
  for (const k of ['emailPerDay', 'smsPerDay', 'whatsappPerDay'] as const) merged.limits[k] = Math.max(0, Math.min(5000, Math.round(merged.limits[k])));
  return merged;
};

export async function getSettings(fresh = false): Promise<MessagingSettings> {
  if (!fresh && settingsCache && Date.now() - settingsCache.at < 30_000) return settingsCache.value;
  const row = await prisma.messageSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null);
  const value = mergeSettings(row?.value);
  settingsCache = { at: Date.now(), value };
  return value;
}

const URLISH = /^(https?:\/\/[^\s]+)?$/i;
const settingsProblems = (s: MessagingSettings) => {
  const p: string[] = [];
  for (const [k, v] of Object.entries({ website: s.brand.website, logoUrl: s.brand.logoUrl, facebookPage: s.brand.facebookPage, instagram: s.brand.instagram, facebookReview: s.links.facebookReview, googleReview: s.links.googleReview })) {
    if (!URLISH.test(String(v || ''))) p.push(`${k} must be a full link starting with https://`);
  }
  if (!s.brand.shopName.trim()) p.push('Shop name is needed');
  for (const c of [s.brand.primaryColor, s.brand.accentColor]) if (!/^#[0-9a-f]{6}$/i.test(c)) p.push(`Colour ${c} must look like #1b382b`);
  for (const t of [s.quietHours.start, s.quietHours.end]) if (!/^\d{1,2}:\d{2}$/.test(t)) p.push(`Time ${t} must look like 22:00`);
  if (s.brand.replyTo && !cleanEmail(s.brand.replyTo)) p.push('Reply-to must be an email address');
  if (s.brand.email && !cleanEmail(s.brand.email)) p.push('Shop email must be an email address');
  return p;
};

export async function saveSettings(patch: unknown, actor: Actor) {
  const current = await getSettings(true);
  const next = mergeSettings({ ...current, ...(isObj(patch) ? patch : {}) });
  // nested sections: lay the patch's section over the current one
  if (isObj(patch)) {
    for (const k of ['brand', 'links', 'quietHours', 'limits'] as const) if (isObj(patch[k])) Object.assign(next[k], mergeSettings({ [k]: { ...current[k], ...(patch[k] as object) } })[k]);
    if (isObj(patch.automations)) {
      const merged = mergeSettings({ automations: { ...current.automations, ...Object.fromEntries(Object.entries(patch.automations).map(([e, v]) => [e, { ...(current.automations as Record<string, object>)[e], ...(isObj(v) ? v : {}) }])) } });
      next.automations = merged.automations;
    }
  }
  const problems = settingsProblems(next);
  if (problems.length) throw new AppError(httpStatus.BAD_REQUEST, problems.join('. '));
  await prisma.messageSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, value: next as unknown as Prisma.InputJsonValue, updatedById: actor?.id || null },
    update: { value: next as unknown as Prisma.InputJsonValue, updatedById: actor?.id || null },
  });
  settingsCache = null;
  return next;
}

const channelReady = (): ChannelReady => {
  const p = providerStatus();
  return { EMAIL: p.EMAIL ? 'AUTO' : 'NONE', SMS: p.SMS ? 'AUTO' : 'MANUAL', WHATSAPP: p.WHATSAPP ? 'AUTO' : 'MANUAL' };
};

// ── Templates ───────────────────────────────────────────────────────────────────────────────

type StoredTemplate = {
  subject?: string | null; preheader?: string | null; heading?: string | null; body: string; buttonText?: string | null; buttonUrl?: string | null;
  footer?: string | null; html?: string | null; enabled: boolean; waTemplate?: string | null; updatedAt?: Date | null;
};
type Effective = TemplateDef & { enabled: boolean; html?: string | null; waTemplate?: string | null; customized: boolean; updatedAt?: Date | null };

let templateCache: { at: number; rows: Map<string, StoredTemplate> } | null = null;
const storedTemplates = async () => {
  if (templateCache && Date.now() - templateCache.at < 30_000) return templateCache.rows;
  const rows = await prisma.messageTemplate.findMany().catch(() => []);
  templateCache = { at: Date.now(), rows: new Map(rows.map((r) => [r.key, r])) };
  return templateCache.rows;
};

const effective = (def: TemplateDef, row?: StoredTemplate): Effective =>
  row
    ? {
        ...def,
        subject: row.subject ?? def.subject, preheader: row.preheader ?? def.preheader, heading: row.heading ?? def.heading, body: row.body,
        buttonText: row.buttonText ?? def.buttonText, buttonUrl: row.buttonUrl ?? def.buttonUrl, footer: row.footer ?? def.footer,
        html: row.html, enabled: row.enabled, waTemplate: row.waTemplate, customized: true, updatedAt: row.updatedAt,
      }
    : { ...def, enabled: true, customized: false };

export async function getTemplate(key: string): Promise<Effective> {
  const def = defaultTemplate(key);
  if (!def) throw new AppError(httpStatus.NOT_FOUND, `No message template "${key}"`);
  return effective(def, (await storedTemplates()).get(key));
}

export async function listTemplates() {
  const rows = await storedTemplates();
  return DEFAULT_TEMPLATES.map((d) => {
    const t = effective(d, rows.get(d.key));
    return { ...t, variables: VARIABLES[d.event] || [], default: d, sms: d.channel === 'EMAIL' ? null : smsInfo(toPlain(fill(t.body, SAMPLE_VALUES))) };
  });
}

const str = (v: unknown, max: number) => (v === undefined || v === null ? null : String(v).slice(0, max));

export async function saveTemplate(key: string, body: Record<string, unknown>, actor: Actor) {
  const def = defaultTemplate(key);
  if (!def) throw new AppError(httpStatus.NOT_FOUND, `No message template "${key}"`);
  const data = {
    subject: def.channel === 'EMAIL' ? str(body.subject, 200) : null,
    preheader: def.channel === 'EMAIL' ? str(body.preheader, 200) : null,
    heading: def.channel === 'EMAIL' ? str(body.heading, 200) : null,
    body: String(body.body ?? '').slice(0, def.channel === 'EMAIL' ? 10000 : 2000),
    buttonText: def.channel === 'EMAIL' ? str(body.buttonText, 60) : null,
    buttonUrl: def.channel === 'EMAIL' ? str(body.buttonUrl, 500) : null,
    footer: def.channel === 'EMAIL' ? str(body.footer, 1000) : null,
    html: def.channel === 'EMAIL' && body.html ? String(body.html).slice(0, 100000) : null,
    enabled: body.enabled === undefined ? true : !!body.enabled,
    waTemplate: def.channel === 'WHATSAPP' ? str(body.waTemplate, 200) : null,
  };
  if (!data.body.trim() && !data.html) throw new AppError(httpStatus.BAD_REQUEST, 'The message text is empty');
  if (def.channel === 'EMAIL' && !String(data.subject || '').trim()) throw new AppError(httpStatus.BAD_REQUEST, 'An email needs a subject');
  const known = [...(VARIABLES[def.event] || []), 'review_token'];
  const unknown = unknownPlaceholders([data.subject, data.preheader, data.heading, data.body, data.buttonText, data.buttonUrl, data.footer, data.html], known);
  if (unknown.length) throw new AppError(httpStatus.BAD_REQUEST, `Unknown variable${unknown.length > 1 ? 's' : ''}: ${unknown.map((u) => `{${u}}`).join(', ')}. Use the variable chips.`);
  if (data.waTemplate && !/^[a-z0-9_]+(\|[A-Za-z_]{2,6})?(\|[a-z_,\s]*)?$/.test(data.waTemplate)) throw new AppError(httpStatus.BAD_REQUEST, 'WhatsApp template must look like: order_shipped|en|first_name,invoice,tracking_link');
  const row = await prisma.messageTemplate.upsert({
    where: { key },
    create: { key, ...data, updatedById: actor?.id || null },
    update: { ...data, updatedById: actor?.id || null },
  });
  templateCache = null;
  return effective(def, row);
}

export async function resetTemplate(key: string) {
  if (!defaultTemplate(key)) throw new AppError(httpStatus.NOT_FOUND, `No message template "${key}"`);
  await prisma.messageTemplate.deleteMany({ where: { key } });
  templateCache = null;
  return getTemplate(key);
}

// ── Rendering ───────────────────────────────────────────────────────────────────────────────

export type Rendered = { subject: string; html: string; text: string };
type Maybe = string | null | undefined;
type RenderInput = {
  channel: Channel; subject?: Maybe; preheader?: Maybe; heading?: Maybe; body: string; buttonText?: Maybe; buttonUrl?: Maybe; footer?: Maybe; html?: Maybe; marketing?: boolean;
};

const shopVars = (s: MessagingSettings): Vars => ({
  shop_name: s.brand.shopName,
  shop_phone: s.brand.phone,
  shop_whatsapp: s.brand.whatsapp || s.brand.phone,
  shop_email: s.brand.email,
  website: s.brand.website,
  facebook_page: s.brand.facebookPage,
  instagram: s.brand.instagram,
});

/** Fill a template (stored or a draft from the editor) for one recipient. */
export const renderWith = (
  t: RenderInput,
  vars: Vars,
  s: MessagingSettings,
  blocks: Record<string, string> = {},
  unsubscribeUrl?: string
): Rendered => {
  const all: Vars = { ...shopVars(s), ...vars, ...(unsubscribeUrl ? { unsubscribe_link: unsubscribeUrl } : {}) };
  if (t.channel !== 'EMAIL') {
    const filled = fill(t.body, all);
    return { subject: '', html: '', text: t.channel === 'WHATSAPP' ? toWhatsApp(filled) : toPlain(filled) };
  }
  const subject = toPlain(fill(t.subject || '', all)).replace(/\s+/g, ' ').trim();
  const blockNames = ['items_table', 'order_summary', 'coupon_box'];
  const text = toPlain(fill(t.body, all, undefined, blockNames)) + (t.buttonText && t.buttonUrl ? `\n\n${fill(t.buttonText, all)}: ${fill(t.buttonUrl, all)}` : '');
  if (t.html && t.html.trim()) {
    return { subject, html: fill(t.html, all, esc).replace(/\{(items_table|order_summary|coupon_box)\}/g, (_m, k: string) => blocks[k] || ''), text };
  }
  const bodyHtml = textToHtml(fill(t.body, all, undefined, blockNames), blocks, s.brand.primaryColor);
  const html = emailLayout(s, {
    preheader: fill(t.preheader || '', all),
    heading: fill(t.heading || '', all),
    bodyHtml,
    buttonText: fill(t.buttonText || '', all),
    buttonUrl: fill(t.buttonUrl || '', all),
    footer: t.footer ? textToHtml(fill(t.footer, all), {}, s.brand.primaryColor).replace(/<\/?p[^>]*>/g, '') : '',
    unsubscribeUrl,
  });
  return { subject, html, text };
};

// ── Orders as message values ────────────────────────────────────────────────────────────────

const tk = (n: number) => `৳${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const dhakaDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });

const secret = () => String(process.env.MESSAGE_LINK_SECRET || config.access_token_secret || 'khushbuwaala');
const sign = (what: string) => crypto.createHmac('sha256', secret()).update(what).digest('base64url').slice(0, 22);
const sameSig = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const reviewToken = (invoice: string) => sign(`review:${invoice}`);
export const unsubscribeToken = (contact: string) => sign(`unsub:${contact}`);

const backendUrl = () => String(process.env.BACKEND_LIVE_URL || 'https://api.khushbuwaala.com').replace(/\/$/, '');
const unsubscribeUrlFor = (contact: string) => `${backendUrl()}/api/messages/unsubscribe?c=${encodeURIComponent(contact)}&t=${unsubscribeToken(contact)}`;

const orderInclude = {
  orderItems: { include: { product: { select: { id: true, name: true, primaryImage: true } } } },
  customer: { select: { name: true, email: true, phone: true } },
} satisfies Prisma.OrderInclude;
type FullOrder = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

const orderContact = (o: FullOrder) => {
  const ship = asAddress(o.shipping);
  const bill = asAddress(o.billing);
  return {
    name: ship.name || bill.name || o.name || o.customer?.name || '',
    email: cleanEmail(ship.email) || cleanEmail(o.email) || cleanEmail(bill.email) || cleanEmail(o.customer?.email),
    phone: bdPhone(ship.phone) || bdPhone(o.phone) || bdPhone(bill.phone) || bdPhone(o.customer?.phone),
    address: [ship.address || o.address, ship.thana, ship.district].filter(Boolean).join(', '),
  };
};

const orderLines = (o: FullOrder): Line[] =>
  o.orderItems.map((i) => ({
    name: i.product?.name || 'Product',
    size: i.size ? `${i.size} ${i.unit || ''}`.trim() : '',
    qty: i.quantity || 1,
    price: Number(i.price) || 0,
    image: i.product?.primaryImage || '',
    preOrder: i.isPreOrder === true,
  }));

const methodLabel = (m?: string | null) => {
  const s = String(m || '').toLowerCase();
  if (!s || /cash|cod/.test(s)) return 'Cash on delivery';
  if (/dgepay|online|card/.test(s)) return 'Paid online';
  return m || '';
};

export const orderVars = (o: FullOrder, s: MessagingSettings) => {
  const c = orderContact(o);
  const lines = orderLines(o);
  const inv = String(o.invoice);
  const token = reviewToken(inv);
  const builtInReview = `${s.brand.website.replace(/\/$/, '')}/review?order=${inv}&t=${token}`;
  const reviewSetting = String(s.links.websiteReview || '').trim();
  const review = reviewSetting && reviewSetting !== DEFAULT_SETTINGS.links.websiteReview
    ? fill(reviewSetting, { website: s.brand.website.replace(/\/$/, ''), invoice: inv, review_token: token })
    : builtInReview;
  const subtotal = lines.reduce((n, l) => n + l.qty * l.price, 0);
  const vars: Vars = {
    customer_name: c.name || 'Customer',
    first_name: firstName(c.name),
    invoice: inv,
    order_total: tk(o.amount),
    order_date: dhakaDate(o.orderTime),
    items: lines.map((l) => `${l.name}${l.size ? ` ${l.size}` : ''} × ${l.qty}${l.preOrder ? ' (pre-order)' : ''}`).join(', '),
    item_count: String(lines.reduce((n, l) => n + l.qty, 0)),
    payment_method: methodLabel(o.method),
    payment_status: o.isPaid ? 'Paid' : 'Due',
    shipping_address: c.address,
    phone: c.phone ? `0${c.phone.slice(3)}` : '',
    customer_email: c.email || '',
    note: o.additionalNotes || '',
    tracking_code: o.trackingCode || '',
    tracking_link: o.trackingLink || `${s.brand.website.replace(/\/$/, '')}/track-order?query=${inv}`,
    track_order_link: `${s.brand.website.replace(/\/$/, '')}/track-order?query=${inv}`,
    courier: o.consignmentId || o.trackingCode ? 'Steadfast courier' : 'our courier',
    review_link: review,
    review_token: token,
    facebook_review_link: s.links.facebookReview,
    google_review_link: s.links.googleReview,
    admin_order_link: `https://admin.khushbuwaala.com/orders?tab=all&q=${inv}`,
  };
  const blocks = {
    items_table: itemsTableHtml(lines),
    order_summary: orderSummaryHtml([
      ['Items', tk(subtotal)],
      ...(o.discountAmount ? ([['Discount', `-${tk(o.discountAmount)}`]] as [string, string][]) : []),
      ['Delivery', tk(o.shippingCost)],
      ['Total', tk(o.amount), true],
      ['Payment', `${methodLabel(o.method)} · ${o.isPaid ? 'Paid' : 'Due'}`],
    ]),
  };
  return { vars, blocks, contact: c };
};

// ── Queue ───────────────────────────────────────────────────────────────────────────────────

type QueueItem = {
  event: string; channel: Channel; to: string; toName?: string | null; templateKey?: string | null; orderId?: string | null; invoice?: string | null;
  campaignId?: string | null; dedupeKey?: string | null; sendAfter?: Date; subject?: string | null; body?: string; html?: string | null; status?: string; byId?: string | null; note?: string | null;
};

const isDuplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/** Add a message to the outbox; returns null when this dedupeKey was already queued. */
async function enqueue(m: QueueItem) {
  if (m.dedupeKey && (await prisma.messageLog.findFirst({ where: { dedupeKey: m.dedupeKey }, select: { id: true } }))) return null;
  try {
    return await prisma.messageLog.create({
      data: {
        dedupeKey: m.dedupeKey || null, event: m.event, channel: m.channel, templateKey: m.templateKey || null, to: m.to, toName: m.toName || null,
        orderId: m.orderId || null, invoice: m.invoice || null, campaignId: m.campaignId || null, subject: m.subject || null, body: m.body || '',
        html: m.html || null, status: m.status || 'QUEUED', sendAfter: m.sendAfter || new Date(), byId: m.byId || null, note: m.note || null,
      },
    });
  } catch (e) {
    if (isDuplicate(e)) return null;
    throw e;
  }
}

const EVENT_FOR_STATUS: Record<string, AutomationEvent> = { SHIPPED: 'order_shipped', DELIVERED: 'order_delivered', COMPLETED: 'order_delivered', CANCELED: 'order_canceled' };
/** At send time the order must still be in one of these, or the message is skipped. */
const STILL_TRUE: Record<string, string[]> = {
  order_placed: ['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED'],
  order_shipped: ['SHIPPED'],
  order_delivered: ['DELIVERED', 'COMPLETED'],
  order_canceled: ['CANCELED'],
};

const queueOrderEvent = async (orderId: string, event: AutomationEvent) => {
  const s = await getSettings();
  const a = s.automations[event];
  if (!a?.enabled) return 0;
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!o) return 0;
  if (a.sources === 'WEBSITE' && o.orderSource !== 'WEBSITE') return 0;
  // a status change on a very old order (a late correction) is not news to the customer
  if (Date.now() - o.orderTime.getTime() > 60 * 864e5) return 0;
  const { contact } = orderVars(o, s);
  const channels = pickChannels(a, contact, channelReady());
  const sendAfter = new Date(Date.now() + Math.max(1, a.delayMinutes) * 60e3);
  let n = 0;
  for (const ch of channels) {
    const to = ch === 'EMAIL' ? contact.email : contact.phone;
    if (!to) continue;
    const row = await enqueue({
      event, channel: ch, to, toName: contact.name, templateKey: `${event}.${ch.toLowerCase()}`, orderId: o.id, invoice: o.invoice,
      dedupeKey: `order:${o.id}:${event}:${ch}`, sendAfter,
    });
    if (row) n++;
  }
  if (n) kickSender();
  return n;
};

/** Call after an order's status changed (any place that changes it). Never throws. */
export function onOrderStatus(orderId: string, status: string | null | undefined, previous?: string | null) {
  // The first time an order is delivered or completed: remembered for the 7-day exchange window
  if ((status === 'DELIVERED' || status === 'COMPLETED') && previous !== status) {
    prisma.order
      .updateMany({ where: { id: orderId, OR: [{ deliveredAt: null }, { deliveredAt: { isSet: false } }] }, data: { deliveredAt: new Date() } })
      .catch((e) => console.error('[orders] deliveredAt', orderId, errorMessage(e)));
  }
  const event = EVENT_FOR_STATUS[String(status || '')];
  if (!event || (previous && previous === status)) return;
  queueOrderEvent(orderId, event).catch((e) => console.error('[messages] queue', event, orderId, errorMessage(e)));
}

/** Call once a website order is placed (or paid online). Never throws. */
export function onOrderPlaced(orderId: string) {
  queueOrderEvent(orderId, 'order_placed').catch((e) => console.error('[messages] queue order_placed', orderId, errorMessage(e)));
}

// ── Sender ──────────────────────────────────────────────────────────────────────────────────

const dhakaDayStart = (d = new Date()) => {
  const x = new Date(d.getTime() + 6 * 3600e3);
  x.setUTCHours(0, 0, 0, 0);
  return new Date(x.getTime() - 6 * 3600e3);
};
const tomorrowMorning = (s: MessagingSettings) => {
  const t = new Date(dhakaDayStart().getTime() + 24 * 3600e3 + 9 * 3600e3);
  return outsideQuietHours(t, s.quietHours);
};

let sending = false;
let kickTimer: NodeJS.Timeout | null = null;
const isLive = () => process.env.NODE_ENV === 'production' && process.env.MESSAGES_ENABLED !== '0';
const kickSender = () => {
  if (!isLive() || kickTimer) return;
  kickTimer = setTimeout(() => { kickTimer = null; void processQueue(); }, 65_000).unref();
};

type LogRow = Prisma.MessageLogGetPayload<object>;

const contactOptedOut = async (contact: string) => !!(await prisma.messageOptOut.findUnique({ where: { contact } }).catch(() => null));

/** Build the words of one queued message. null = no longer applies (skip, with the reason). */
async function build(m: LogRow, s: MessagingSettings): Promise<{ r: Rendered; waVars?: Record<string, string>; waTemplate?: string | null } | { skip: string }> {
  if (m.campaignId) {
    const c = await prisma.messageCampaign.findUnique({ where: { id: m.campaignId } });
    if (!c || c.status === 'CANCELED') return { skip: 'Promotion was cancelled' };
    if (await contactOptedOut(m.to)) return { skip: 'Unsubscribed from offers' };
    const vars: Vars = { customer_name: m.toName || 'Customer', first_name: firstName(m.toName), coupon_code: c.couponCode || '' };
    const unsub = m.channel === 'EMAIL' ? unsubscribeUrlFor(m.to) : undefined;
    const blocks = { coupon_box: couponBoxHtml(c.couponCode || '', s.brand.primaryColor) };
    const r = renderWith({ channel: m.channel as Channel, subject: c.subject, preheader: c.preheader, heading: c.heading, body: c.body, buttonText: c.buttonText, buttonUrl: c.buttonUrl, footer: null, html: null, marketing: true }, vars, s, blocks, unsub);
    if (m.channel === 'SMS') r.text = `${r.text}\nSTOP: ${s.brand.whatsapp || s.brand.phone || 'reply STOP'}`.trim();
    return { r, waVars: Object.fromEntries(Object.entries({ ...shopVars(s), ...vars }).map(([k, v]) => [k, String(v ?? '')])) };
  }
  const t = m.templateKey ? await getTemplate(m.templateKey) : null;
  if (!t) return { r: { subject: m.subject || '', html: m.html || '', text: m.body } };
  if (!t.enabled) return { skip: 'Template is switched off' };
  if (m.orderId) {
    const o = await prisma.order.findUnique({ where: { id: m.orderId }, include: orderInclude });
    if (!o) return { skip: 'Order no longer exists' };
    const still = STILL_TRUE[m.event];
    if (still && !still.includes(o.status)) return { skip: `Order is now ${o.status}` };
    const { vars, blocks } = orderVars(o, s);
    const r = renderWith(t, vars, s, blocks);
    return { r, waTemplate: t.waTemplate, waVars: Object.fromEntries(Object.entries({ ...shopVars(s), ...vars }).map(([k, v]) => [k, String(v ?? '')])) };
  }
  return { r: { subject: m.subject || '', html: m.html || '', text: m.body } };
}

async function sendOne(m: LogRow, s: MessagingSettings, ready: ChannelReady) {
  const done = (data: Prisma.MessageLogUpdateInput) => prisma.messageLog.update({ where: { id: m.id }, data });
  const built = await build(m, s);
  if ('skip' in built) return done({ status: 'SKIPPED', note: built.skip });
  const { r } = built;
  const ch = m.channel as Channel;
  const content = { subject: r.subject || m.subject, body: r.text, html: r.html || null };

  // channels without a provider (or WhatsApp without an approved template) wait for one click
  const waAuto = ch === 'WHATSAPP' && ready.WHATSAPP === 'AUTO' && !!built.waTemplate;
  if ((ch === 'SMS' && ready.SMS !== 'AUTO') || (ch === 'WHATSAPP' && !waAuto)) return done({ ...content, status: 'MANUAL', note: 'Send with one click from the outbox' });
  if (ch === 'EMAIL' && ready.EMAIL !== 'AUTO') return done({ ...content, status: 'FAILED', note: 'Email is not set up on the server' });

  // quiet hours: SMS and WhatsApp wait until morning (emails can arrive any time)
  if (ch !== 'EMAIL') {
    const at = outsideQuietHours(new Date(), s.quietHours);
    if (at.getTime() > Date.now() + 60e3) return done({ ...content, status: 'QUEUED', sendAfter: at, attempts: { decrement: 1 }, note: 'Waiting for the end of quiet hours' });
  }
  // daily limits (Gmail allows about 500 a day)
  const cap = ch === 'EMAIL' ? s.limits.emailPerDay : ch === 'SMS' ? s.limits.smsPerDay : s.limits.whatsappPerDay;
  const today = await prisma.messageLog.count({ where: { channel: ch, status: 'SENT', sentAt: { gte: dhakaDayStart() } } });
  if (today >= cap) return done({ ...content, status: 'QUEUED', sendAfter: tomorrowMorning(s), attempts: { decrement: 1 }, note: `Daily limit of ${cap} reached; continues tomorrow` });

  try {
    let res;
    if (ch === 'EMAIL') {
      res = await sendEmailMessage({
        to: m.to, toName: m.toName, subject: r.subject, html: r.html, text: r.text, senderName: s.brand.senderName || s.brand.shopName,
        replyTo: s.brand.replyTo || undefined, unsubscribeUrl: m.campaignId ? unsubscribeUrlFor(m.to) : undefined,
      });
    } else if (ch === 'SMS') res = await sendSmsMessage(m.to, r.text);
    else res = await sendWhatsAppTemplate(m.to, String(built.waTemplate), built.waVars || {});
    return done({ ...content, status: 'SENT', sentAt: new Date(), provider: res.provider, providerId: res.providerId || null, note: null });
  } catch (e) {
    const again = m.attempts < 3;
    return done({ ...content, status: again ? 'QUEUED' : 'FAILED', sendAfter: new Date(Date.now() + m.attempts * 10 * 60e3), note: failText(e) });
  }
}

/** One pass of the sender: due messages, oldest first. */
export async function processQueue(limit = 25) {
  if (sending) return { sent: 0, busy: true };
  sending = true;
  try {
    // a send that never finished (server restart) is not repeated blindly
    await prisma.messageLog.updateMany({
      where: { status: 'SENDING', updatedAt: { lt: new Date(Date.now() - 15 * 60e3) } },
      data: { status: 'FAILED', note: 'Stopped while sending; check before trying again' },
    });
    const s = await getSettings(true);
    const ready = channelReady();
    const due = await prisma.messageLog.findMany({ where: { status: 'QUEUED', sendAfter: { lte: new Date() } }, orderBy: { sendAfter: 'asc' }, take: limit });
    let handled = 0;
    for (const m of due) {
      const claimed = await prisma.messageLog.updateMany({ where: { id: m.id, status: 'QUEUED' }, data: { status: 'SENDING', attempts: { increment: 1 } } });
      if (!claimed.count) continue;
      try {
        await sendOne({ ...m, attempts: m.attempts + 1 }, s, ready);
      } catch (e) {
        await prisma.messageLog.update({ where: { id: m.id }, data: { status: 'FAILED', note: failText(e) } }).catch(() => undefined);
      }
      handled++;
      if (m.channel === 'EMAIL') await new Promise((r) => setTimeout(r, 1500)); // gentle on Gmail
    }
    await finishCampaigns();
    return { sent: handled, busy: false };
  } finally {
    sending = false;
  }
}

export function startMessageSender() {
  if (!isLive()) {
    console.log('[messages] sender off (not production or MESSAGES_ENABLED=0)');
    return;
  }
  setInterval(() => void processQueue().catch((e) => console.error('[messages] sender', errorMessage(e))), 60_000).unref();
  setInterval(() => void runScheduledCampaigns().catch((e) => console.error('[messages] campaigns', errorMessage(e))), 5 * 60_000).unref();
  console.log('[messages] sender every minute');
}

// ── Outbox (admin) ──────────────────────────────────────────────────────────────────────────

const STATUSES = ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'MANUAL', 'DONE', 'SKIPPED', 'CANCELED'];

export async function outbox(q: Record<string, unknown>) {
  const where: Prisma.MessageLogWhereInput = {};
  const status = String(q.status || '');
  if (status === 'ATTENTION') where.status = { in: ['MANUAL', 'FAILED'] };
  else if (STATUSES.includes(status)) where.status = status;
  if (CHANNELS.includes(String(q.channel) as Channel)) where.channel = String(q.channel);
  if (q.event) where.event = String(q.event).slice(0, 40);
  if (q.campaignId && /^[a-f0-9]{24}$/.test(String(q.campaignId))) where.campaignId = String(q.campaignId);
  if (q.orderId && /^[a-f0-9]{24}$/.test(String(q.orderId))) where.orderId = String(q.orderId);
  const search = String(q.q || '').trim().replace(/^#/, '');
  if (search) {
    const phone = bdPhone(search);
    where.OR = [{ invoice: search }, { to: { contains: search.toLowerCase() } }, ...(phone ? [{ to: phone }] : []), { toName: { contains: search, mode: 'insensitive' } }];
  }
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(100, Math.max(5, Number(q.limit) || 25));
  const [rows, total] = await Promise.all([
    prisma.messageLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, omit: { html: true } }),
    prisma.messageLog.count({ where }),
  ]);
  return { meta: { page, limit, total, totalPage: Math.ceil(total / limit) }, data: rows };
}

export async function outboxSummary() {
  const since = dhakaDayStart();
  const [byStatus, sentToday] = await Promise.all([
    prisma.messageLog.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.messageLog.groupBy({ by: ['channel'], where: { status: 'SENT', sentAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const s = await getSettings();
  return {
    status: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
    sentToday: Object.fromEntries(sentToday.map((r) => [r.channel, r._count._all])),
    limits: s.limits,
    providers: providerStatus(),
    live: isLive(),
  };
}

export async function getMessage(id: string) {
  const m = await prisma.messageLog.findUnique({ where: { id } });
  if (!m) throw new AppError(httpStatus.NOT_FOUND, 'Message not found');
  return m;
}

/** Staff sent a MANUAL message from their own WhatsApp/SMS (or decided not to). */
export async function markMessage(id: string, action: 'done' | 'skip' | 'retry', actor: Actor) {
  const m = await getMessage(id);
  const from: Record<typeof action, string[]> = { done: ['MANUAL', 'FAILED', 'QUEUED'], skip: ['MANUAL', 'FAILED', 'QUEUED'], retry: ['FAILED', 'SKIPPED', 'CANCELED'] };
  if (!from[action].includes(m.status)) throw new AppError(httpStatus.CONFLICT, `This message is ${m.status.toLowerCase()}`);
  const data: Prisma.MessageLogUpdateInput =
    action === 'done' ? { status: 'DONE', sentAt: new Date(), byId: actor?.id || null, provider: 'by hand' }
      : action === 'skip' ? { status: 'CANCELED', byId: actor?.id || null, note: 'Not sent (staff)' }
        : { status: 'QUEUED', sendAfter: new Date(), attempts: 0, note: null };
  const updated = await prisma.messageLog.update({ where: { id }, data, omit: { html: true } });
  if (action === 'retry') kickSender();
  return updated;
}

/** The order page's message history and ready-to-send texts (staff Message button). */
export async function orderMessages(orderId: string) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!o) throw new AppError(httpStatus.NOT_FOUND, 'Order not found');
  const s = await getSettings();
  const { vars, blocks, contact } = orderVars(o, s);
  const keys = DEFAULT_TEMPLATES.filter((d) => d.group === 'ORDER' && d.channel !== 'EMAIL').map((d) => d.key);
  const ready: { key: string; event: string; channel: Channel; name: string; text: string }[] = [];
  for (const key of keys) {
    const t = await getTemplate(key);
    if (!t.enabled) continue;
    ready.push({ key, event: t.event, channel: t.channel, name: t.name, text: renderWith(t, vars, s, blocks).text });
  }
  const history = await prisma.messageLog.findMany({ where: { orderId }, orderBy: { createdAt: 'desc' }, take: 50, omit: { html: true } });
  return { contact: { name: contact.name, email: contact.email, phone: contact.phone }, templates: ready, history };
}

/** Staff sends one message about an order: email goes now, WhatsApp/SMS is recorded as sent by hand. */
export async function sendForOrder(orderId: string, body: Record<string, unknown>, actor: Actor) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!o) throw new AppError(httpStatus.NOT_FOUND, 'Order not found');
  const channel = String(body.channel || '') as Channel;
  if (!CHANNELS.includes(channel)) throw new AppError(httpStatus.BAD_REQUEST, 'Pick email, SMS or WhatsApp');
  const s = await getSettings();
  const { vars, blocks, contact } = orderVars(o, s);
  const to = channel === 'EMAIL' ? contact.email : contact.phone;
  if (!to) throw new AppError(httpStatus.BAD_REQUEST, channel === 'EMAIL' ? 'This order has no email address' : 'This order has no mobile number');
  const key = String(body.templateKey || '');
  const text = String(body.text || '').slice(0, 4000);
  let rendered: Rendered;
  if (key) {
    const t = await getTemplate(key);
    rendered = renderWith(t, vars, s, blocks);
    if (text.trim() && channel !== 'EMAIL') rendered.text = text.trim();
  } else {
    if (!text.trim()) throw new AppError(httpStatus.BAD_REQUEST, 'The message is empty');
    rendered = channel === 'EMAIL'
      ? renderWith({ channel, subject: String(body.subject || `About your order #${o.invoice}`), body: text, heading: String(body.subject || `About your order #${o.invoice}`), preheader: '', buttonText: '', buttonUrl: '', footer: '', html: null }, vars, s, blocks)
      : { subject: '', html: '', text: text.trim() };
  }
  const event = key ? key.split('.')[0] : 'manual';
  if (channel === 'EMAIL') {
    const row = await enqueue({ event, channel, to, toName: contact.name, orderId: o.id, invoice: o.invoice, subject: rendered.subject, body: rendered.text, html: rendered.html, byId: actor?.id || null, status: 'SENDING' });
    try {
      const res = await sendEmailMessage({ to, toName: contact.name, subject: rendered.subject, html: rendered.html, text: rendered.text, senderName: s.brand.senderName || s.brand.shopName, replyTo: s.brand.replyTo || undefined });
      return prisma.messageLog.update({ where: { id: row!.id }, data: { status: 'SENT', sentAt: new Date(), provider: res.provider, providerId: res.providerId || null }, omit: { html: true } });
    } catch (e) {
      await prisma.messageLog.update({ where: { id: row!.id }, data: { status: 'FAILED', note: failText(e) } });
      throw new AppError(httpStatus.BAD_GATEWAY, `Email not sent: ${failText(e)}`);
    }
  }
  // WhatsApp / SMS: the admin opens the chat with this text; we keep a record that it was sent
  return enqueue({ event, channel, to, toName: contact.name, orderId: o.id, invoice: o.invoice, body: rendered.text, byId: actor?.id || null, status: 'DONE', note: 'Sent by staff (one click)' });
}

// ── Previews and test messages ──────────────────────────────────────────────────────────────

const sampleBlocks = (s: MessagingSettings) => ({
  items_table: itemsTableHtml([
    { name: 'Kathgolap', size: '12 ml', qty: 1, price: 990, image: '' },
    { name: 'Oud Al Layl', size: '6 ml', qty: 2, price: 230, image: '' },
  ]),
  order_summary: orderSummaryHtml([['Items', '৳1,450'], ['Delivery', '৳60'], ['Total', '৳1,510', true], ['Payment', 'Cash on delivery · Due']]),
  coupon_box: couponBoxHtml(SAMPLE_VALUES.coupon_code, s.brand.primaryColor),
});

/** Preview a template (as saved, or the editor's unsaved draft) with example values. */
export async function previewTemplate(key: string, draft: Record<string, unknown> | null, settingsDraft?: unknown) {
  const t = await getTemplate(key);
  const s = settingsDraft && isObj(settingsDraft) ? mergeSettings({ ...(await getSettings()), ...settingsDraft }) : await getSettings();
  const d = draft && isObj(draft) ? draft : {};
  const pickStr = (k: keyof Effective) => (d[k] !== undefined ? String(d[k] ?? '') : (t[k] as string | undefined));
  const use = { ...t, subject: pickStr('subject'), preheader: pickStr('preheader'), heading: pickStr('heading'), body: pickStr('body') || '', buttonText: pickStr('buttonText'), buttonUrl: pickStr('buttonUrl'), footer: pickStr('footer'), html: d.html !== undefined ? String(d.html || '') : t.html };
  const r = renderWith(use, SAMPLE_VALUES, s, sampleBlocks(s), t.marketing ? `${backendUrl()}/api/messages/unsubscribe?c=example` : undefined);
  const unknown = unknownPlaceholders([use.subject, use.preheader, use.heading, use.body, use.buttonText, use.buttonUrl, use.footer, use.html], [...(VARIABLES[t.event] || []), 'review_token']);
  return { ...r, sms: t.channel === 'EMAIL' ? null : smsInfo(r.text), unknown };
}

/** Send one example of a template to the person testing it (their own email or phone). */
export async function sendTest(key: string, body: Record<string, unknown>, actor: Actor) {
  const t = await getTemplate(key);
  const s = await getSettings();
  const to = t.channel === 'EMAIL' ? cleanEmail(body.to) : bdPhone(body.to);
  if (!to) throw new AppError(httpStatus.BAD_REQUEST, t.channel === 'EMAIL' ? 'Type the email address to send the test to' : 'Type a Bangladeshi mobile number');
  const r = renderWith(t, SAMPLE_VALUES, s, sampleBlocks(s));
  const ready = channelReady();
  if (t.channel === 'EMAIL') {
    if (ready.EMAIL !== 'AUTO') throw new AppError(httpStatus.BAD_REQUEST, 'Email is not set up on the server');
    const res = await sendEmailMessage({ to, subject: `[Test] ${r.subject}`, html: r.html, text: r.text, senderName: s.brand.senderName || s.brand.shopName, replyTo: s.brand.replyTo || undefined });
    await enqueue({ event: 'test', channel: 'EMAIL', to, templateKey: key, subject: `[Test] ${r.subject}`, body: r.text, status: 'SENT', byId: actor?.id || null, note: 'Test' })
      .then((row) => row && prisma.messageLog.update({ where: { id: row.id }, data: { sentAt: new Date(), provider: res.provider } }));
    return { sent: true, channel: 'EMAIL', to };
  }
  if (t.channel === 'SMS' && ready.SMS === 'AUTO') {
    const res = await sendSmsMessage(to, r.text);
    await enqueue({ event: 'test', channel: 'SMS', to, templateKey: key, body: r.text, status: 'SENT', byId: actor?.id || null, note: `Test (${res.provider})` });
    return { sent: true, channel: 'SMS', to };
  }
  // WhatsApp (and SMS without a gateway): give the one-click link back
  return { sent: false, channel: t.channel, to, text: r.text };
}

// ── Promotions ──────────────────────────────────────────────────────────────────────────────

export type AudienceFilter = {
  who: 'CUSTOMERS' | 'ACCOUNTS' | 'BOTH';
  orderedWithinDays?: number | null; // bought at least once in the last N days
  notOrderedForDays?: number | null; // and nothing in the last N days (win back)
  minOrders?: number | null;
  minSpent?: number | null;
  productIds?: string[];
  districts?: string[];
};

type Recipient = { contact: string; name: string; orders: number; spent: number };

const cleanAudience = (a: unknown): AudienceFilter => {
  const o = isObj(a) ? a : {};
  const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Math.round(Number(v)));
  return {
    who: o.who === 'ACCOUNTS' || o.who === 'BOTH' ? o.who : 'CUSTOMERS',
    orderedWithinDays: n(o.orderedWithinDays),
    notOrderedForDays: n(o.notOrderedForDays),
    minOrders: n(o.minOrders),
    minSpent: n(o.minSpent),
    productIds: Array.isArray(o.productIds) ? o.productIds.map(String).filter((x) => /^[a-f0-9]{24}$/.test(x)).slice(0, 50) : [],
    districts: Array.isArray(o.districts) ? o.districts.map((x) => String(x).trim()).filter(Boolean).slice(0, 64) : [],
  };
};

/** Everyone a promotion would reach on this channel (opted-out contacts left out). */
async function audience(channel: Channel, a: AudienceFilter): Promise<Recipient[]> {
  const byContact = new Map<string, Recipient & { last: number; products: Set<string>; district: string }>();
  const add = (contact: string | null, name: string, at: number, amount: number, products: string[], district: string, isOrder: boolean) => {
    if (!contact) return;
    const r = byContact.get(contact) || { contact, name: '', orders: 0, spent: 0, last: 0, products: new Set<string>(), district: '' };
    if (!r.name && name) r.name = name;
    if (isOrder) { r.orders++; r.spent += amount; r.last = Math.max(r.last, at); products.forEach((p) => r.products.add(p)); }
    if (district && !r.district) r.district = district;
    byContact.set(contact, r);
  };
  if (a.who !== 'ACCOUNTS') {
    const orders = await prisma.order.findMany({
      where: { status: { in: ['DELIVERED', 'COMPLETED', 'SHIPPED', 'PROCESSING', 'PENDING'] } },
      select: { name: true, phone: true, email: true, shipping: true, amount: true, orderTime: true, productIds: true, status: true, customer: { select: { name: true, email: true, phone: true } } },
    });
    for (const o of orders) {
      const ship = asAddress(o.shipping);
      const contact = channel === 'EMAIL'
        ? cleanEmail(ship.email) || cleanEmail(o.email) || cleanEmail(o.customer?.email)
        : bdPhone(ship.phone) || bdPhone(o.phone) || bdPhone(o.customer?.phone);
      const counted = ['DELIVERED', 'COMPLETED'].includes(o.status);
      add(contact, ship.name || o.name || o.customer?.name || '', o.orderTime.getTime(), counted ? Number(o.amount) || 0 : 0, o.productIds || [], String(ship.district || ''), true);
    }
  }
  if (a.who !== 'CUSTOMERS') {
    const users = await prisma.user.findMany({ where: { role: 'USER' }, select: { name: true, email: true, phone: true } });
    for (const u of users) add(channel === 'EMAIL' ? cleanEmail(u.email) : bdPhone(u.phone), u.name, 0, 0, [], '', false);
  }
  const now = Date.now();
  const optedOut = new Set((await prisma.messageOptOut.findMany({ select: { contact: true } })).map((o) => o.contact));
  return [...byContact.values()]
    .filter((r) => !optedOut.has(r.contact))
    .filter((r) => !a.orderedWithinDays || (r.last && now - r.last <= a.orderedWithinDays * 864e5))
    .filter((r) => !a.notOrderedForDays || (r.last && now - r.last >= a.notOrderedForDays * 864e5))
    .filter((r) => !a.minOrders || r.orders >= a.minOrders)
    .filter((r) => !a.minSpent || r.spent >= a.minSpent)
    .filter((r) => !a.productIds?.length || a.productIds.some((p) => r.products.has(p)))
    .filter((r) => !a.districts?.length || a.districts.some((d) => r.district.toLowerCase().includes(d.toLowerCase())))
    .map(({ contact, name, orders, spent }) => ({ contact, name, orders, spent }))
    .sort((x, y) => y.spent - x.spent);
}

const mask = (c: string) => (c.includes('@') ? c.replace(/^(.{2}).*(@.*)$/, '$1•••$2') : `0${c.slice(3, 6)}•••${c.slice(-3)}`);

export async function previewAudience(body: Record<string, unknown>) {
  const channel = String(body.channel || 'EMAIL') as Channel;
  if (!CHANNELS.includes(channel)) throw new AppError(httpStatus.BAD_REQUEST, 'Pick a channel');
  const list = await audience(channel, cleanAudience(body.audience));
  const s = await getSettings();
  const cap = channel === 'EMAIL' ? s.limits.emailPerDay : channel === 'SMS' ? s.limits.smsPerDay : s.limits.whatsappPerDay;
  return { count: list.length, sample: list.slice(0, 8).map((r) => ({ contact: mask(r.contact), name: r.name, orders: r.orders, spent: Math.round(r.spent) })), days: cap ? Math.max(1, Math.ceil(list.length / cap)) : null, perDay: cap };
}

const campaignData = (b: Record<string, unknown>) => {
  const channel = String(b.channel || 'EMAIL') as Channel;
  if (!CHANNELS.includes(channel)) throw new AppError(httpStatus.BAD_REQUEST, 'Pick email, SMS or WhatsApp');
  const data = {
    name: String(b.name || '').trim().slice(0, 120),
    channel,
    subject: channel === 'EMAIL' ? str(b.subject, 200) : null,
    preheader: channel === 'EMAIL' ? str(b.preheader, 200) : null,
    heading: channel === 'EMAIL' ? str(b.heading, 200) : null,
    body: String(b.body || '').slice(0, channel === 'EMAIL' ? 10000 : 1000),
    buttonText: channel === 'EMAIL' ? str(b.buttonText, 60) : null,
    buttonUrl: channel === 'EMAIL' ? str(b.buttonUrl, 500) : null,
    audience: cleanAudience(b.audience) as unknown as Prisma.InputJsonValue,
    couponCode: str(b.couponCode, 40)?.trim().toUpperCase() || null,
    scheduledAt: b.scheduledAt ? new Date(String(b.scheduledAt)) : null,
  };
  if (!data.name) throw new AppError(httpStatus.BAD_REQUEST, 'Give the promotion a name');
  if (!data.body.trim()) throw new AppError(httpStatus.BAD_REQUEST, 'The message is empty');
  if (channel === 'EMAIL' && !String(data.subject || '').trim()) throw new AppError(httpStatus.BAD_REQUEST, 'An email needs a subject');
  if (data.scheduledAt && Number.isNaN(data.scheduledAt.getTime())) throw new AppError(httpStatus.BAD_REQUEST, 'The send time is not a date');
  const unknown = unknownPlaceholders([data.subject, data.preheader, data.heading, data.body, data.buttonText, data.buttonUrl], VARIABLES.promotion);
  if (unknown.length) throw new AppError(httpStatus.BAD_REQUEST, `Unknown variable${unknown.length > 1 ? 's' : ''}: ${unknown.map((u) => `{${u}}`).join(', ')}`);
  return data;
};

const checkCoupon = async (code: string | null) => {
  if (!code) return;
  const d = await prisma.discount.findFirst({ where: { code }, select: { endDate: true, maxUsage: true, usedCount: true } });
  if (!d) throw new AppError(httpStatus.BAD_REQUEST, `There is no discount code ${code}. Create it in Discounts first.`);
  if (d.endDate && d.endDate.getTime() < Date.now()) throw new AppError(httpStatus.BAD_REQUEST, `The code ${code} has already ended`);
  if (d.maxUsage && d.usedCount >= d.maxUsage) throw new AppError(httpStatus.BAD_REQUEST, `The code ${code} is used up`);
};

export async function listCampaigns() {
  const rows = await prisma.messageCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  const counts = await prisma.messageLog.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
  return rows.map((r) => ({ ...r, live: Object.fromEntries(counts.filter((c) => c.campaignId === r.id).map((c) => [c.status, c._count._all])) }));
}

export async function getCampaign(id: string) {
  const c = await prisma.messageCampaign.findUnique({ where: { id } });
  if (!c) throw new AppError(httpStatus.NOT_FOUND, 'Promotion not found');
  return c;
}

export async function saveCampaign(id: string | null, body: Record<string, unknown>, actor: Actor) {
  const data = campaignData(body);
  if (id) {
    const c = await getCampaign(id);
    if (!['DRAFT', 'SCHEDULED'].includes(c.status)) throw new AppError(httpStatus.CONFLICT, 'A promotion that has started cannot be changed');
    return prisma.messageCampaign.update({ where: { id }, data: { ...data, status: 'DRAFT' } });
  }
  return prisma.messageCampaign.create({ data: { ...data, ref: await nextRef('campaign'), status: 'DRAFT', byId: actor?.id || null } });
}

export async function previewCampaign(body: Record<string, unknown>) {
  const data = campaignData({ name: 'preview', ...body });
  const s = await getSettings();
  const r = renderWith(
    { channel: data.channel, subject: data.subject, preheader: data.preheader, heading: data.heading, body: data.body, buttonText: data.buttonText, buttonUrl: data.buttonUrl, footer: null, html: null, marketing: true },
    { customer_name: 'Rahim Uddin', first_name: 'Rahim', coupon_code: data.couponCode || '' },
    s,
    { coupon_box: couponBoxHtml(data.couponCode || '', s.brand.primaryColor) },
    data.channel === 'EMAIL' ? `${backendUrl()}/api/messages/unsubscribe?c=example` : undefined
  );
  return { ...r, sms: data.channel === 'EMAIL' ? null : smsInfo(r.text) };
}

/** Start now, or at its time: puts one outbox row per recipient (spread over days by the daily limit). */
export async function startCampaign(id: string, body: Record<string, unknown>, actor: Actor) {
  const c = await getCampaign(id);
  if (!['DRAFT', 'SCHEDULED'].includes(c.status)) throw new AppError(httpStatus.CONFLICT, `This promotion is ${c.status.toLowerCase()}`);
  await checkCoupon(c.couponCode);
  const at = body.scheduledAt ? new Date(String(body.scheduledAt)) : null;
  if (at && !Number.isNaN(at.getTime()) && at.getTime() > Date.now() + 60e3) {
    return prisma.messageCampaign.update({ where: { id }, data: { status: 'SCHEDULED', scheduledAt: at, byId: c.byId || actor?.id || null } });
  }
  const claimed = await prisma.messageCampaign.updateMany({ where: { id, status: { in: ['DRAFT', 'SCHEDULED'] } }, data: { status: 'SENDING', startedAt: new Date() } });
  if (!claimed.count) throw new AppError(httpStatus.CONFLICT, 'This promotion has already started');
  const list = await audience(c.channel as Channel, cleanAudience(c.audience));
  for (const r of list) {
    await enqueue({ event: 'campaign', channel: c.channel as Channel, to: r.contact, toName: r.name, campaignId: c.id, dedupeKey: `campaign:${c.id}:${r.contact}`, byId: actor?.id || null });
  }
  await prisma.messageCampaign.update({ where: { id }, data: { counts: { recipients: list.length } } });
  if (!list.length) await prisma.messageCampaign.update({ where: { id }, data: { status: 'SENT', finishedAt: new Date() } });
  kickSender();
  return getCampaign(id);
}

export async function cancelCampaign(id: string) {
  const c = await getCampaign(id);
  if (['SENT', 'CANCELED'].includes(c.status)) throw new AppError(httpStatus.CONFLICT, `This promotion is already ${c.status.toLowerCase()}`);
  const stopped = await prisma.messageLog.updateMany({ where: { campaignId: id, status: { in: ['QUEUED', 'MANUAL'] } }, data: { status: 'CANCELED', note: 'Promotion stopped' } });
  return prisma.messageCampaign.update({ where: { id }, data: { status: 'CANCELED', finishedAt: new Date(), counts: { ...(isObj(c.counts) ? c.counts : {}), stopped: stopped.count } } });
}

async function runScheduledCampaigns() {
  const due = await prisma.messageCampaign.findMany({ where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } }, select: { id: true, byId: true } });
  for (const c of due) await startCampaign(c.id, {}, { id: c.byId }).catch((e) => console.error('[messages] scheduled promotion', c.id, errorMessage(e)));
}

async function finishCampaigns() {
  const open = await prisma.messageCampaign.findMany({ where: { status: 'SENDING' }, select: { id: true } });
  for (const c of open) {
    const waiting = await prisma.messageLog.count({ where: { campaignId: c.id, status: { in: ['QUEUED', 'SENDING'] } } });
    if (!waiting) await prisma.messageCampaign.update({ where: { id: c.id }, data: { status: 'SENT', finishedAt: new Date() } });
  }
}

// ── Unsubscribe (public) ────────────────────────────────────────────────────────────────────

export async function unsubscribe(contactRaw: unknown, token: unknown) {
  const contact = cleanEmail(contactRaw) || bdPhone(contactRaw);
  if (!contact || !sameSig(String(token || ''), unsubscribeToken(contact))) return { ok: false };
  await prisma.messageOptOut.upsert({ where: { contact }, create: { contact, reason: 'link' }, update: {} });
  await prisma.messageLog.updateMany({ where: { to: contact, campaignId: { not: null }, status: { in: ['QUEUED', 'MANUAL'] } }, data: { status: 'CANCELED', note: 'Unsubscribed' } });
  return { ok: true, contact };
}

export async function listOptOuts() {
  return prisma.messageOptOut.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
}
export async function addOptOut(raw: unknown) {
  const contact = cleanEmail(raw) || bdPhone(raw);
  if (!contact) throw new AppError(httpStatus.BAD_REQUEST, 'Type an email address or a Bangladeshi mobile number');
  return prisma.messageOptOut.upsert({ where: { contact }, create: { contact, reason: 'staff' }, update: {} });
}
export async function removeOptOut(id: string) {
  await prisma.messageOptOut.deleteMany({ where: { id } });
  return { removed: true };
}

// ── Review your order (public, from the delivered message) ─────────────────────────────────

const orderForReview = async (invoiceRaw: unknown, token: unknown) => {
  const invoice = String(invoiceRaw || '').replace(/^#/, '').trim();
  if (!/^\d{4,8}$/.test(invoice) || !sameSig(String(token || ''), reviewToken(invoice))) throw new AppError(httpStatus.NOT_FOUND, 'This review link is not valid');
  const o = await prisma.order.findUnique({ where: { invoice }, include: orderInclude });
  if (!o) throw new AppError(httpStatus.NOT_FOUND, 'This review link is not valid');
  return o;
};

export async function reviewOrder(invoice: unknown, token: unknown) {
  const o = await orderForReview(invoice, token);
  const c = orderContact(o);
  const done = await prisma.review.findMany({ where: { orderId: o.id }, select: { productId: true, rating: true } });
  const seen = new Set<string>();
  const products = o.orderItems
    .filter((i) => i.product && !seen.has(i.product.id) && seen.add(i.product.id))
    .map((i) => ({ productId: i.product!.id, name: i.product!.name, image: i.product!.primaryImage || '', reviewed: done.find((d) => d.productId === i.product!.id)?.rating ?? null }));
  return { invoice: o.invoice, firstName: firstName(c.name), name: c.name, delivered: ['DELIVERED', 'COMPLETED'].includes(o.status), products };
}

export async function submitOrderReviews(body: Record<string, unknown>) {
  const o = await orderForReview(body.order, body.t);
  if (!['DELIVERED', 'COMPLETED', 'SHIPPED'].includes(o.status)) throw new AppError(httpStatus.BAD_REQUEST, 'Reviews open once your order is delivered');
  const c = orderContact(o);
  const name = String(body.name || c.name || 'Customer').trim().slice(0, 60);
  const items = Array.isArray(body.reviews) ? body.reviews.slice(0, 20) : [];
  const productIds = new Set(o.orderItems.map((i) => i.productId));
  const existing = new Set((await prisma.review.findMany({ where: { orderId: o.id }, select: { productId: true } })).map((r) => r.productId));
  let saved = 0;
  for (const raw of items) {
    if (!isObj(raw)) continue;
    const productId = String(raw.productId || '');
    const rating = Math.round(Number(raw.rating));
    const comment = String(raw.comment || '').trim().slice(0, 2000);
    if (!productIds.has(productId) || existing.has(productId) || !(rating >= 1 && rating <= 5)) continue;
    await prisma.review.create({
      data: {
        // the shop shows a review's "title" as the reviewer's name (same as the product page form)
        ref: await nextRef('review'), rating, title: name,
        comment, productId, orderId: o.id, name, email: c.email, userId: o.customerId || undefined, verified: true, isPublished: true,
      },
    });
    existing.add(productId);
    saved++;
  }
  if (!saved) throw new AppError(httpStatus.BAD_REQUEST, 'Choose at least one star rating');
  return { saved };
}

export const MessagingServices = {
  getSettings, saveSettings, listTemplates, getTemplate, saveTemplate, resetTemplate, previewTemplate, sendTest,
  outbox, outboxSummary, getMessage, markMessage, orderMessages, sendForOrder, processQueue,
  listCampaigns, getCampaign, saveCampaign, previewCampaign, previewAudience, startCampaign, cancelCampaign,
  unsubscribe, listOptOuts, addOptOut, removeOptOut, reviewOrder, submitOrderReviews,
};

// ── Emails that go out at once (account emails, the shop's own emails) ─────────────────────

/** These must always work, so switching their template off is ignored. */
const ALWAYS_ON = ['account_verify.email', 'password_reset.email'];
/** Their text holds a code or a link that opens an account: the outbox keeps only a note. */
const SECRET_BODY = ['account_verify.email', 'password_reset.email'];

/**
 * Render an email template and send it now (throws when sending fails). Logged in the outbox.
 * Used for account emails and the shop's own emails, which must not wait for the queue.
 */
export async function sendTemplatedEmail(templateKey: string, toRaw: string, vars: Vars, blocks: Record<string, string> = {}) {
  const to = cleanEmail(toRaw);
  if (!to) return null;
  const t = await getTemplate(templateKey);
  if (!t.enabled && !ALWAYS_ON.includes(templateKey)) return null;
  const s = await getSettings();
  const r = renderWith(t, vars, s, blocks);
  const hidden = SECRET_BODY.includes(templateKey);
  const row = await enqueue({ event: t.event, channel: 'EMAIL', to, toName: String(vars.customer_name || '') || null, templateKey, subject: r.subject, body: hidden ? '(not kept: it holds a code or a sign-in link)' : r.text, status: 'SENDING' }).catch(() => null);
  try {
    const res = await sendEmailMessage({ to, toName: String(vars.customer_name || '') || null, subject: r.subject, html: r.html, text: r.text, senderName: s.brand.senderName || s.brand.shopName, replyTo: s.brand.replyTo || undefined });
    if (row) await prisma.messageLog.update({ where: { id: row.id }, data: { status: 'SENT', sentAt: new Date(), provider: res.provider, providerId: res.providerId || null } }).catch(() => undefined);
    return res;
  } catch (e) {
    if (row) await prisma.messageLog.update({ where: { id: row.id }, data: { status: 'FAILED', note: failText(e) } }).catch(() => undefined);
    throw e;
  }
}

/** The shop's "new order" email, built from the saved order. */
export async function sendAdminNewOrder(invoice: string, to: string) {
  const o = await prisma.order.findUnique({ where: { invoice }, include: orderInclude });
  if (!o) return null;
  const s = await getSettings();
  const { vars, blocks } = orderVars(o, s);
  return sendTemplatedEmail('admin_new_order.email', to, { ...vars, note: o.additionalNotes || '-', customer_email: vars.customer_email || '-' }, blocks);
}
