// Turning a template into the words and the email a customer receives. Pure: no database, no
// network, so every rule here is tested (tests/messaging.test.ts).
import type { Automation, Channel, MessagingSettings } from './messaging.defaults';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

export type Vars = Record<string, string | number | null | undefined>;

/**
 * Put values into {placeholders}. Unknown placeholders are left out (so a typo never reaches a
 * customer as "{frist_name}"); `keep` lists placeholders to leave as they are (blocks).
 */
export const fill = (template: string, vars: Vars, escape?: (v: string) => string, keep: string[] = []) =>
  String(template ?? '').replace(/\{(\w+)\}/g, (_m, key: string) => {
    if (keep.includes(key)) return `{${key}}`;
    const v = vars[key];
    if (v === undefined || v === null) return '';
    const s = String(v);
    return escape ? escape(s) : s;
  });

/** The placeholders a text uses, and those of them that are not known for this template. */
export const placeholders = (text: string) => [...new Set([...String(text ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
export const unknownPlaceholders = (texts: (string | null | undefined)[], known: string[]) =>
  [...new Set(texts.flatMap((t) => placeholders(t || '')))].filter((k) => !known.includes(k));

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;

/** Light formatting for email bodies: paragraphs, **bold**, "- " lists, links, and block lines. */
export const textToHtml = (text: string, blocks: Record<string, string>, color: string) => {
  const inline = (line: string) =>
    esc(line)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(URL_RE, (u) => `<a href="${u}" style="color:${color};text-decoration:underline;word-break:break-all">${u}</a>`);
  const out: string[] = [];
  for (const para of String(text ?? '').replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const block = /^\{(\w+)\}$/.exec(trimmed);
    if (block) {
      if (blocks[block[1]]) out.push(blocks[block[1]]);
      continue;
    }
    const lines = trimmed.split('\n');
    if (lines.every((l) => /^\s*[-•]\s+/.test(l))) {
      const items = lines.map((l) => l.replace(/^\s*[-•]\s+/, '')).filter((l) => l.replace(/\*|\s|:/g, '') && !/:\s*(\*\*\s*\*\*)?\s*$/.test(l));
      if (items.length)
        out.push(`<ul style="margin:0 0 16px;padding-left:20px">${items.map((l) => `<li style="margin:0 0 6px">${inline(l)}</li>`).join('')}</ul>`);
      continue;
    }
    out.push(`<p style="margin:0 0 16px">${lines.map(inline).join('<br>')}</p>`);
  }
  return out.join('\n');
};

/** Text for SMS / WhatsApp / the plain part of an email: blocks and ** marks taken out. */
export const toPlain = (text: string) =>
  String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !/^\s*\{\w+\}\s*$/.test(l))
    .map((l) => l.replace(/\*\*(.+?)\*\*/g, '$1'))
    .filter((l, i, all) => !(l.trim() === '' && (all[i - 1] ?? '').trim() === ''))
    .join('\n')
    .replace(/^[-•]\s+[^:\n]*:\s*$/gm, '') // a "- Label:" line whose value is empty
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** WhatsApp shows *bold*: turn **bold** into *bold* for WhatsApp messages. */
export const toWhatsApp = (text: string) =>
  toPlain(String(text ?? '').replace(/\*\*(.+?)\*\*/g, '\u0001$1\u0001')).replace(/\u0001/g, '*');

/** How many SMS a text costs: 160/153 plain characters, 70/67 when it has Bangla or other Unicode. */
export const smsInfo = (text: string) => {
  const GSM = /^[\n\r A-Za-z0-9@£$¥èéùìòÇØøÅå_ÆæßÉ!"#%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;
  const unicode = !GSM.test(text);
  const len = [...text].length;
  const segments = len === 0 ? 0 : unicode ? (len <= 70 ? 1 : Math.ceil(len / 67)) : len <= 160 ? 1 : Math.ceil(len / 153);
  return { length: len, unicode, segments };
};

/** A Bangladeshi mobile number as 8801XXXXXXXXX, or null. */
export const bdPhone = (raw: unknown): string | null => {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (/^8801[3-9]\d{8}$/.test(d)) return d;
  if (/^01[3-9]\d{8}$/.test(d)) return '88' + d;
  if (/^1[3-9]\d{8}$/.test(d)) return '880' + d;
  return null;
};

export const cleanEmail = (raw: unknown): string | null => {
  const s = String(raw ?? '').trim().toLowerCase();
  // placeholder addresses (…@khushbuwaala.local for walk-in sales, example/test) are not real
  return /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(s) && !/@(example|test)\./.test(s) && !/\.(local|invalid|test)$/.test(s) ? s : null;
};

export const firstName = (name: unknown) => {
  const s = String(name ?? '').trim();
  if (!s) return 'there';
  const first = s.split(/\s+/)[0];
  return /^(md\.?|mohammad|mohammed|muhammad|mst\.?|mrs?\.?|ms\.?)$/i.test(first) && s.split(/\s+/)[1] ? s.split(/\s+/)[1] : first;
};

// ── Email layout ────────────────────────────────────────────────────────────────────────────

export type EmailParts = {
  preheader?: string;
  heading?: string;
  bodyHtml: string;
  buttonText?: string;
  buttonUrl?: string;
  footer?: string;
  unsubscribeUrl?: string;
};

const safeColor = (c: string, fallback: string) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : fallback);
const safeUrl = (u?: string) => (u && /^(https?:\/\/|mailto:|tel:)/i.test(u.trim()) ? u.trim() : '');

export const emailLayout = (s: MessagingSettings, p: EmailParts) => {
  const b = s.brand;
  const primary = safeColor(b.primaryColor, '#1b382b');
  const accent = safeColor(b.accentColor, '#c9a227');
  const logo = safeUrl(b.logoUrl);
  const site = safeUrl(b.website);
  const button = p.buttonText && safeUrl(p.buttonUrl)
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 24px"><tr><td style="border-radius:8px;background:${primary}">
<a href="${esc(safeUrl(p.buttonUrl))}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">${esc(p.buttonText)}</a>
</td></tr></table>`
    : '';
  const contact = [b.phone && `Phone ${esc(b.phone)}`, b.whatsapp && `WhatsApp ${esc(b.whatsapp)}`, b.email && esc(b.email)].filter(Boolean).join(' · ');
  const social = [
    safeUrl(b.facebookPage) && `<a href="${esc(safeUrl(b.facebookPage))}" style="color:${primary}">Facebook</a>`,
    safeUrl(b.instagram) && `<a href="${esc(safeUrl(b.instagram))}" style="color:${primary}">Instagram</a>`,
    site && `<a href="${esc(site)}" style="color:${primary}">${esc(site.replace(/^https?:\/\//, ''))}</a>`,
  ].filter(Boolean).join(' &nbsp;·&nbsp; ');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(p.heading || b.shopName)}</title></head>
<body style="margin:0;padding:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
${p.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(p.preheader)}</div>` : ''}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f1ea;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7e1d4">
<tr><td style="background:${primary};padding:22px 28px;text-align:center">
${logo ? `<img src="${esc(logo)}" alt="${esc(b.shopName)}" style="max-height:48px;max-width:220px;border:0">` : `<div style="font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;color:#ffffff;letter-spacing:.5px">${esc(b.shopName)}</div>`}
</td></tr>
<tr><td style="height:3px;background:${accent};line-height:3px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:30px 28px 8px;font-size:15px;line-height:1.6">
${p.heading ? `<h1 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-size:23px;line-height:1.3;color:#111">${esc(p.heading)}</h1>` : ''}
${p.bodyHtml}
${button}
${p.footer ? `<p style="margin:0 0 20px;font-size:13px;color:#52606d">${p.footer}</p>` : ''}
</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid #eee7d9;background:#fbf9f4;font-size:12px;line-height:1.6;color:#7b8794;text-align:center">
${b.footerText ? `<div style="margin-bottom:6px">${esc(b.footerText)}</div>` : ''}
${contact ? `<div>${contact}</div>` : ''}
${social ? `<div style="margin-top:6px">${social}</div>` : ''}
${b.address ? `<div style="margin-top:6px">${esc(b.address)}</div>` : ''}
<div style="margin-top:6px">&copy; ${new Date().getFullYear()} ${esc(b.shopName)}</div>
${p.unsubscribeUrl ? `<div style="margin-top:10px"><a href="${esc(p.unsubscribeUrl)}" style="color:#7b8794">Unsubscribe from offers</a></div>` : ''}
</td></tr>
</table></td></tr></table></body></html>`;
};

// ── Order blocks for emails ─────────────────────────────────────────────────────────────────

export type Line = { name: string; size?: string; qty: number; price: number; image?: string; preOrder?: boolean };
const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;

export const itemsTableHtml = (lines: Line[]) =>
  lines.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 18px;border-collapse:collapse">${lines
        .map(
          (l) => `<tr>
<td style="padding:10px 0;border-bottom:1px solid #f0ebe0;width:56px;vertical-align:top">${l.image && safeUrl(l.image) ? `<img src="${esc(l.image)}" alt="" width="48" height="48" style="border-radius:6px;object-fit:cover;border:1px solid #eee">` : ''}</td>
<td style="padding:10px 8px;border-bottom:1px solid #f0ebe0;vertical-align:top;font-size:14px"><strong>${esc(l.name)}</strong>${l.size ? `<br><span style="color:#7b8794;font-size:12px">${esc(l.size)}</span>` : ''}${l.preOrder ? '<br><span style="color:#b45309;font-size:12px;font-weight:700">Pre-order</span>' : ''}<br><span style="color:#7b8794;font-size:12px">${l.qty} × ${tk(l.price)}</span></td>
<td style="padding:10px 0;border-bottom:1px solid #f0ebe0;vertical-align:top;text-align:right;font-size:14px;white-space:nowrap"><strong>${tk(l.qty * l.price)}</strong></td></tr>`
        )
        .join('')}</table>`
    : '';

export const orderSummaryHtml = (rows: [string, string, boolean?][]) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px;font-size:14px">${rows
    .map(([k, v, strong]) => `<tr><td style="padding:3px 0;color:${strong ? '#111' : '#52606d'}">${strong ? `<strong>${esc(k)}</strong>` : esc(k)}</td><td style="padding:3px 0;text-align:right">${strong ? `<strong>${esc(v)}</strong>` : esc(v)}</td></tr>`)
    .join('')}</table>`;

export const couponBoxHtml = (code: string, color: string) =>
  code
    ? `<div style="margin:4px 0 20px;padding:18px;border:2px dashed ${color};border-radius:10px;text-align:center"><div style="font-size:12px;color:#7b8794;letter-spacing:1px">YOUR CODE</div><div style="font-size:26px;font-weight:700;letter-spacing:3px;color:${color}">${esc(code)}</div></div>`
    : '';

// ── Choosing channels and times ─────────────────────────────────────────────────────────────

/** How a channel can go out now: AUTO (a provider sends it), MANUAL (one-click in the admin), NONE. */
export type ChannelReady = Record<Channel, 'AUTO' | 'MANUAL' | 'NONE'>;

/**
 * Which channels to use for this customer. "all": every switched-on channel they can get.
 * "first": the first in the chosen order that can go automatically; if none can, the first that
 * can go by one click (WhatsApp/SMS from the admin).
 */
export const pickChannels = (a: Automation, contact: { email: string | null; phone: string | null }, ready: ChannelReady): Channel[] => {
  const can = (c: Channel) => a.channels[c] && ready[c] !== 'NONE' && (c === 'EMAIL' ? !!contact.email : !!contact.phone);
  const order = [...new Set([...(a.order || []), 'EMAIL', 'WHATSAPP', 'SMS'] as Channel[])];
  const usable = order.filter(can);
  if (a.mode === 'all') return usable;
  const auto = usable.find((c) => ready[c] === 'AUTO');
  return auto ? [auto] : usable.slice(0, 1);
};

const hm = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  return m ? Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])) : null;
};

/** The first moment at or after `at` outside the quiet hours (Dhaka time, UTC+6, no DST). */
export const outsideQuietHours = (at: Date, q: { enabled: boolean; start: string; end: string }) => {
  const start = hm(q.start);
  const end = hm(q.end);
  if (!q.enabled || start === null || end === null || start === end) return at;
  const dhaka = new Date(at.getTime() + 6 * 3600e3);
  const minute = dhaka.getUTCHours() * 60 + dhaka.getUTCMinutes();
  const quiet = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  if (!quiet) return at;
  let wait = end - minute;
  if (wait <= 0) wait += 24 * 60;
  const out = new Date(at.getTime() + wait * 60e3);
  out.setUTCSeconds(0, 0);
  return out;
};
