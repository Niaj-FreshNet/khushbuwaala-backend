// The only places a message leaves the server. Keys live in .env (never in the database or the
// admin); without them a channel is "not connected" and its messages wait in the admin's outbox
// for a one-click send from staff's own WhatsApp / SMS app.
//
//   Email     GMAIL_USER + GMAIL_APP_PASSWORD (already used for order emails)
//   SMS       SMS_PROVIDER=bulksmsbd, SMS_API_KEY, SMS_SENDER_ID
//             or SMS_PROVIDER=http with SMS_API_URL containing {to} {message} {key} {sender}
//   WhatsApp  WA_PHONE_NUMBER_ID + WA_ACCESS_TOKEN (WhatsApp Business Cloud API). Messages that
//             start a chat must use a template Meta has approved: each message template in the
//             admin names one ("WhatsApp API template"), otherwise it goes by one click.
import nodemailer, { type Transporter } from 'nodemailer';
import { errorMessage } from '../../utils/errorInfo';

export type SendResult = { provider: string; providerId?: string };

const env = (k: string) => String(process.env[k] || '').trim();

export const providerStatus = () => ({
  EMAIL: !!(env('GMAIL_USER') && env('GMAIL_APP_PASSWORD')),
  SMS: env('SMS_PROVIDER') === 'http' ? !!env('SMS_API_URL') : !!(env('SMS_API_KEY') && env('SMS_SENDER_ID')),
  WHATSAPP: !!(env('WA_PHONE_NUMBER_ID') && env('WA_ACCESS_TOKEN')),
});

let transporter: Transporter | null = null;
const mailer = () =>
  (transporter ??= nodemailer.createTransport({
    service: 'gmail',
    pool: true,
    maxConnections: 2,
    auth: { user: env('GMAIL_USER'), pass: env('GMAIL_APP_PASSWORD') },
  }));

export async function sendEmailMessage(m: {
  to: string;
  toName?: string | null;
  subject: string;
  html: string;
  text: string;
  senderName: string;
  replyTo?: string;
  unsubscribeUrl?: string;
}): Promise<SendResult> {
  const from = env('GMAIL_USER');
  const info = await mailer().sendMail({
    from: { name: m.senderName || 'Khushbuwaala', address: from },
    to: m.toName ? { name: m.toName, address: m.to } : m.to,
    subject: m.subject,
    html: m.html,
    text: m.text,
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    ...(m.unsubscribeUrl
      ? { headers: { 'List-Unsubscribe': `<${m.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
      : {}),
  });
  return { provider: 'gmail', providerId: String(info.messageId || '') };
}

export async function sendSmsMessage(to: string, text: string): Promise<SendResult> {
  const provider = env('SMS_PROVIDER') || 'bulksmsbd';
  if (provider === 'http') {
    const url = env('SMS_API_URL')
      .replace('{to}', encodeURIComponent(to))
      .replace('{message}', encodeURIComponent(text))
      .replace('{key}', encodeURIComponent(env('SMS_API_KEY')))
      .replace('{sender}', encodeURIComponent(env('SMS_SENDER_ID')));
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const body = await res.text();
    if (!res.ok) throw new Error(`SMS gateway answered ${res.status}: ${body.slice(0, 200)}`);
    return { provider: 'sms-http', providerId: body.slice(0, 120) };
  }
  // BulkSMSBD: response_code 202 = accepted
  const qs = new URLSearchParams({ api_key: env('SMS_API_KEY'), type: 'text', number: to, senderid: env('SMS_SENDER_ID'), message: text });
  const res = await fetch(`https://bulksmsbd.net/api/smsapi?${qs}`, { signal: AbortSignal.timeout(20000) });
  const raw = await res.text();
  let json: { response_code?: number; success_message?: string; error_message?: string; message_id?: string } = {};
  try { json = JSON.parse(raw); } catch { /* not JSON */ }
  if (Number(json.response_code) !== 202) throw new Error(`SMS not accepted: ${json.error_message || raw.slice(0, 200)}`);
  return { provider: 'bulksmsbd', providerId: String(json.message_id || json.success_message || '') };
}

/**
 * WhatsApp Cloud API template message. `spec` is the template field from the admin:
 * "template_name|language|var1,var2" (language defaults to en; vars are our {variables} filling
 * the template's {{1}}, {{2}}… in order).
 */
export async function sendWhatsAppTemplate(to: string, spec: string, vars: Record<string, string>): Promise<SendResult> {
  const [name, lang, list] = spec.split('|').map((s) => (s || '').trim());
  if (!name) throw new Error('No WhatsApp template name');
  const params = (list || '').split(',').map((v) => v.trim()).filter(Boolean).map((v) => ({ type: 'text', text: String(vars[v] ?? '').slice(0, 1000) || '-' }));
  const version = env('WA_GRAPH_VERSION') || 'v23.0';
  const res = await fetch(`https://graph.facebook.com/${version}/${env('WA_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('WA_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: { name, language: { code: lang || 'en' }, ...(params.length ? { components: [{ type: 'body', parameters: params }] } : {}) },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`WhatsApp: ${json.error?.message || res.status}`);
  return { provider: 'whatsapp-cloud', providerId: json.messages?.[0]?.id };
}

export const failText = (e: unknown) => errorMessage(e).slice(0, 300);
