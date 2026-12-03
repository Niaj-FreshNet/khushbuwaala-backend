// AI inbox (Phase 3 stage 5): Messenger and Instagram chats, as a queue of customers waiting for a reply, with an
// AI draft a person reads, edits and sends. This file has the rules only: no network, no database
// (tested in tests/aiInbox.test.ts).
import { z } from 'zod';
import { maskPhones } from './ai.chat.pure';

export const INBOX_PLATFORMS = ['messenger', 'instagram'] as const;
export type InboxPlatform = (typeof INBOX_PLATFORMS)[number];

export const INBOX_LIMITS = {
  /** Conversations read per platform for the queue (newest first). */
  conversations: 40,
  /** Newest messages read per conversation for the queue. */
  queueMessages: 6,
  /** Messages shown when a conversation is opened. */
  threadMessages: 25,
  /** Messages the AI sees when it drafts (oldest of them first). */
  transcriptMessages: 16,
  /** Longest single message the AI sees. */
  messageChars: 600,
  /** Meta lets a Page reply freely for 24 hours after the customer's last message. */
  windowHours: 24,
  /** Instagram allows 1000 characters in a reply; Messenger 2000. One limit for both. */
  replyMax: 1000,
  draftMaxTokens: 1500,
  draftsPerDay: 150,
  factsMax: 3000,
} as const;

/** Dollars the drafts may spend in one Dhaka day (AI_INBOX_DAILY_USD, 0.1 to 20, default 1). */
export const inboxDailyUsd = (raw: string | undefined) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0.1 && n <= 20 ? n : 1;
};

// ---------------------------------------------------------------- Graph shapes (only the fields we ask for)

export type GraphPerson = { id?: string; name?: string; username?: string; email?: string };
export type GraphMessage = {
  id?: string;
  created_time?: string;
  from?: GraphPerson;
  message?: string;
  sticker?: string;
  /** Messenger gives mime_type; Instagram gives image_data / video_data / audio_data instead. */
  attachments?: { data?: { mime_type?: string; image_data?: unknown; video_data?: unknown; audio_data?: unknown }[] };
  shares?: { data?: unknown[] };
  story?: unknown;
  is_unsupported?: boolean;
};
export type GraphConversation = {
  id?: string;
  updated_time?: string;
  unread_count?: number;
  participants?: { data?: GraphPerson[] };
  messages?: { data?: GraphMessage[] };
};

export type ThreadMessage = { id: string; at: string; fromCustomer: boolean; text: string; attachments: string[] };

const minutesSince = (iso: string, now: Date) => Math.floor((now.getTime() - Date.parse(iso)) / 60_000);

type GraphAttachment = NonNullable<NonNullable<GraphMessage['attachments']>['data']>[number];
export const attachmentKind = (a: GraphAttachment) => {
  const m = (a.mime_type || '').toLowerCase();
  if (m.startsWith('image/') || a.image_data) return 'photo';
  if (m.startsWith('video/') || a.video_data) return 'video';
  if (m.startsWith('audio/') || a.audio_data) return 'voice message';
  return 'file';
};

/** One Graph message as the admin shows it. `ownIds` are the Page's and its Instagram account's ids. */
export const messageView = (m: GraphMessage, ownIds: Set<string>): ThreadMessage | null => {
  if (!m.id || !m.created_time || Number.isNaN(Date.parse(m.created_time))) return null;
  const attachments: string[] = (m.attachments?.data ?? []).map((a) => attachmentKind(a));
  if (m.sticker) attachments.push('sticker');
  if (m.shares?.data?.length) attachments.push('shared post');
  if (m.story) attachments.push('story reply');
  if (m.is_unsupported) attachments.push('message Meta cannot show here');
  return { id: m.id, at: m.created_time, fromCustomer: !ownIds.has(String(m.from?.id ?? '')), text: (m.message ?? '').trim(), attachments };
};

/** Newest first, as Graph returns them. */
export const threadOf = (conv: GraphConversation, ownIds: Set<string>) =>
  (conv.messages?.data ?? []).map((m) => messageView(m, ownIds)).filter((m): m is ThreadMessage => !!m);

/** The customer in a conversation: the participant who is not the shop. */
export const customerOf = (conv: GraphConversation, ownIds: Set<string>) => {
  const p = (conv.participants?.data ?? []).find((x) => x.id && !ownIds.has(String(x.id)));
  return p ? { id: String(p.id), name: (p.name || (p.username ? `@${p.username}` : '') || 'Customer').trim() } : null;
};

// ---------------------------------------------------------------- what a customer is asking about

/** Plain keyword tags for the customer's unanswered messages (English, Bangla and Banglish). Hints only. */
const TAGS: [string, RegExp][] = [
  ['PRICE', /\b(price|prices|dam|daam|koto|rate)\b|দাম|কত/i],
  ['ORDER', /\b(order|nibo|nite chai|lagbe|kinbo|buy)\b|অর্ডার|নিব|নিতে চাই|লাগবে|কিনব/i],
  ['DELIVERY', /\b(delivery|deliver|courier|shipping|kobe pabo|pabo)\b|ডেলিভারি|কুরিয়ার|কবে পাব|পাঠাবেন/i],
  ['WHOLESALE', /\b(wholesale|paikari|reseller|bulk|litre|liter)\b|পাইকারি|হোলসেল|লিটার/i],
  ['COMPLAINT', /\b(problem|fake|broken|damaged?|refund|return|wrong|late|kharap)\b|সমস্যা|নকল|ভাঙ্গা|ভাঙা|ফেরত|রিটার্ন|খারাপ|দেরি/i],
  ['STOCK', /\b(stock|available|ache|ase)\b|আছে|স্টক/i],
];
export const tagsFor = (texts: string[]) => {
  const all = texts.join('\n');
  return TAGS.filter(([, re]) => re.test(all)).map(([t]) => t);
};

/** What an earlier draft is worth now: answered (the shop wrote after it: hidden), stale (the customer wrote after it)
 *  or current. `thread` is newest first. */
export const draftState = (draftAt: Date, thread: ThreadMessage[]): 'CURRENT' | 'STALE' | 'ANSWERED' => {
  const at = draftAt.getTime();
  const shop = thread.find((m) => !m.fromCustomer);
  if (shop && Date.parse(shop.at) > at) return 'ANSWERED';
  const customer = thread.find((m) => m.fromCustomer);
  return customer && Date.parse(customer.at) > at ? 'STALE' : 'CURRENT';
};

// ---------------------------------------------------------------- the queue

export type ChatState = 'WAITING' | 'MISSED' | 'ANSWERED';
export type QueueItem = {
  id: string;
  platform: InboxPlatform;
  customer: string;
  lastAt: string;
  lastFromCustomer: boolean;
  preview: string;
  /** Minutes since the customer's message when the shop has not answered yet. */
  waitingMinutes: number | null;
  /** Minutes left to reply in Meta's 24-hour window (0 = closed; null = not seen in the messages read). */
  windowLeftMinutes: number | null;
  state: ChatState;
  unread: number | null;
  tags: string[];
};

/** Minutes left to reply, counted from the customer's newest message (newest-first list). */
export const windowLeft = (thread: ThreadMessage[], now: Date) => {
  const last = thread.find((m) => m.fromCustomer);
  if (!last) return null;
  return Math.max(0, INBOX_LIMITS.windowHours * 60 - minutesSince(last.at, now));
};

export const previewOf = (m: ThreadMessage) => {
  const text = m.text || (m.attachments.length ? `[${m.attachments.join(', ')}]` : '');
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 140 ? `${flat.slice(0, 139).trimEnd()}…` : flat;
};

export const queueItem = (conv: GraphConversation, platform: InboxPlatform, ownIds: Set<string>, now: Date): QueueItem | null => {
  const thread = threadOf(conv, ownIds);
  if (!conv.id || !thread.length) return null;
  const last = thread[0];
  const left = windowLeft(thread, now);
  // the customer's messages since the shop last wrote (they are what needs an answer)
  const unanswered: string[] = [];
  for (const m of thread) {
    if (!m.fromCustomer) break;
    if (m.text) unanswered.push(m.text);
  }
  const state: ChatState = !last.fromCustomer ? 'ANSWERED' : left && left > 0 ? 'WAITING' : 'MISSED';
  return {
    id: conv.id,
    platform,
    customer: customerOf(conv, ownIds)?.name ?? 'Customer',
    lastAt: last.at,
    lastFromCustomer: last.fromCustomer,
    preview: previewOf(last),
    waitingMinutes: last.fromCustomer ? Math.max(0, minutesSince(last.at, now)) : null,
    windowLeftMinutes: left,
    state,
    unread: typeof conv.unread_count === 'number' ? conv.unread_count : null,
    tags: tagsFor(unanswered),
  };
};

const RANK: Record<ChatState, number> = { WAITING: 0, MISSED: 1, ANSWERED: 2 };
/** Waiting first (the one whose window closes soonest on top), then missed, then answered; newest first within. */
export const sortQueue = (items: QueueItem[]) =>
  [...items].sort((a, b) => {
    if (a.state !== b.state) return RANK[a.state] - RANK[b.state];
    if (a.state === 'WAITING') return (a.windowLeftMinutes ?? 0) - (b.windowLeftMinutes ?? 0);
    return Date.parse(b.lastAt) - Date.parse(a.lastAt);
  });

export const queueCounts = (items: QueueItem[]) => ({
  waiting: items.filter((i) => i.state === 'WAITING').length,
  waitingOverAnHour: items.filter((i) => i.state === 'WAITING' && (i.waitingMinutes ?? 0) >= 60).length,
  closingSoon: items.filter((i) => i.state === 'WAITING' && (i.windowLeftMinutes ?? 0) < 180).length,
  missed: items.filter((i) => i.state === 'MISSED').length,
});

// ---------------------------------------------------------------- what the AI sees

export const maskEmails = (text: string) => text.replace(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, '[email]');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The customer's name (and each part of it of 3 letters or more) becomes "[name]", in anyone's words. */
export const maskNames = (text: string, names: string[]) => {
  const parts = new Set<string>();
  for (const n of names) {
    const clean = n.replace(/^@/, '').trim();
    if (clean.length >= 3) parts.add(clean);
    for (const w of clean.split(/[\s._-]+/)) if (w.length >= 3) parts.add(w);
  }
  let out = text;
  // longest first, so "Yasin Arafat" goes before "Yasin"
  for (const p of [...parts].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(p)}(?![\\p{L}\\p{N}])`, 'giu'), '[name]');
  }
  return out.replace(/\[name\](\s+\[name\])+/g, '[name]');
};

/** The chat for the drafting model, oldest first: "Customer" and "Shop", the customer's name as "[name]", and phone
 *  numbers and emails masked in the customer's words. */
export const transcriptFor = (thread: ThreadMessage[], names: string[] = [], limit: number = INBOX_LIMITS.transcriptMessages) =>
  [...thread]
    .slice(0, limit)
    .reverse()
    .map((m) => {
      let text = m.text.length > INBOX_LIMITS.messageChars ? `${m.text.slice(0, INBOX_LIMITS.messageChars)}…` : m.text;
      if (m.fromCustomer) text = maskEmails(maskPhones(text));
      text = maskNames(text, names);
      const extra = m.attachments.length ? `${text ? ' ' : ''}[sent ${m.attachments.map((a) => `a ${a}`).join(', ')}]` : '';
      return `${m.fromCustomer ? 'Customer' : 'Shop'}: ${text}${extra}`;
    })
    .join('\n');

/** The model's answer: the reply, and an optional note for the shop on a last line "NOTE: ...". */
export const parseDraft = (raw: string) => {
  const text = raw.replace(/\r/g, '').trim();
  const at = text.search(/^\s*NOTE\s*:/im);
  if (at < 0) return { reply: text, note: null as string | null };
  const reply = text.slice(0, at).trim();
  const note = text.slice(at).replace(/^\s*NOTE\s*:\s*/i, '').trim();
  return { reply, note: note || null };
};

// ---------------------------------------------------------------- shop facts and prices for the drafts

const UNIT: Record<string, string> = { ML: 'ml', GM: 'g', PACKAGE: 'pack' };
const sizeOf = (v: { size: number; unit: string }) => `${v.size} ${UNIT[v.unit] ?? v.unit.toLowerCase()}`;
export type CatalogProduct = { name: string; variants: { size: number; unit: string; price: number }[] };
export type CatalogCombo = { name: string; price: number; items: { product: string; size: number; unit: string; quantity: number }[] };

/** One line per published product (each size's price), then one per published combo (its price and what is in it). */
export const catalogText = (products: CatalogProduct[], combos: CatalogCombo[] = []) =>
  [
    ...products
      .filter((p) => p.variants.length)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => `- ${p.name}: ${[...p.variants].sort((a, b) => a.size - b.size).map((v) => `${sizeOf(v)} ৳${Math.round(v.price)}`).join(', ')}`),
    ...[...combos]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => `- ${c.name} (combo): ৳${Math.round(c.price)}${c.items.length ? `, has ${c.items.map((i) => `${i.quantity > 1 ? `${i.quantity} x ` : ''}${i.product} ${sizeOf(i)}`).join(' + ')}` : ''}`),
  ].join('\n');

export const DEFAULT_FACTS = `Orders by message: ask for the customer's name, full address with district, and phone number; the shop confirms the total before sending.
Payment: cash on delivery.`;

export type InboxSettings = { sendEnabled: boolean; facts: string };
export const DEFAULT_INBOX: InboxSettings = { sendEnabled: false, facts: DEFAULT_FACTS };

export const cleanInbox = (stored: unknown): InboxSettings => {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<InboxSettings>;
  return {
    sendEnabled: s.sendEnabled === true,
    facts: typeof s.facts === 'string' ? s.facts.slice(0, INBOX_LIMITS.factsMax) : DEFAULT_FACTS,
  };
};

export const inboxPatch = z
  .object({ sendEnabled: z.boolean().optional(), facts: z.string().max(INBOX_LIMITS.factsMax, `At most ${INBOX_LIMITS.factsMax} characters`).optional() })
  .strict();

// ---------------------------------------------------------------- input and the checks before a reply is sent

export const conversationIdOk = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_=-]{4,200}$/.test(id);

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'a record id');
export const draftInput = z.object({ platform: z.enum(INBOX_PLATFORMS) }).strict();
export const replyInput = z
  .object({
    platform: z.enum(INBOX_PLATFORMS),
    text: z.string().trim().min(1, 'Write a reply').max(INBOX_LIMITS.replyMax, `At most ${INBOX_LIMITS.replyMax} characters`),
    draftId: objectId.optional(),
  })
  .strict();

const hostOf = (url: string) => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};

/** Reasons a reply must not be sent now (empty = fine). `shopHosts` are the shop's own web addresses. */
export const replyProblems = (text: string, ctx: { windowLeftMinutes: number | null; shopHosts: string[] }) => {
  const out: string[] = [];
  if (!text.trim()) out.push('The reply is empty.');
  if (text.length > INBOX_LIMITS.replyMax) out.push(`The reply is longer than ${INBOX_LIMITS.replyMax} characters.`);
  if (!ctx.windowLeftMinutes)
    out.push("Meta lets the Page reply only within 24 hours of the customer's last message. Answer this one in Meta Business Suite instead.");
  const own = ctx.shopHosts.map((h) => h.toLowerCase().replace(/^www\./, ''));
  for (const link of text.match(/\bhttps?:\/\/[^\s]+|\bwww\.[^\s]+/gi) ?? []) {
    const host = hostOf(link.replace(/[).,!?]+$/, ''));
    if (!host || !own.some((h) => host === h || host.endsWith(`.${h}`))) {
      out.push(`The reply links to another website (${host ?? link}). Remove it or use the shop's own website.`);
      break;
    }
  }
  return out;
};
