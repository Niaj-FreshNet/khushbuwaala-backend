import { Router, Request, Response } from 'express';
import httpStatus from 'http-status';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../errors/AppError';
import { rateLimit } from '../../middlewares/rateLimit';
import { MessagingServices as S } from './messaging.service';
import { esc } from './messaging.render';

// /api/messages: customer messages (templates, automations, outbox, promotions).
// Staff roles: reading and editing for ADMIN + SUPER_ADMIN; the order Message button also for
// SALESMAN; starting a promotion (a message to many customers) for SUPER_ADMIN only.

const router = Router();
const ADMINS = ['ADMIN', 'SUPER_ADMIN'] as const;
const STAFF = ['SALESMAN', 'ADMIN', 'SUPER_ADMIN'] as const;

const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{24}$/i.test(v)) throw new AppError(httpStatus.BAD_REQUEST, 'That is not a valid id.');
  return v;
};
const key = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-z_]+\.(email|sms|whatsapp)$/.test(v)) throw new AppError(httpStatus.BAD_REQUEST, 'That is not a template.');
  return v;
};
const body = (req: Request) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const ok = <T>(res: Response, message: string, data: T) => sendResponse(res, { statusCode: httpStatus.OK, success: true, message, data });
const h = (fn: (req: Request) => Promise<unknown>, message = 'Done') => catchAsync(async (req, res) => ok(res, message, await fn(req)));

// settings
router.get('/settings', auth(...ADMINS), h(async () => ({ settings: await S.getSettings(true), summary: await S.outboxSummary() })));
router.patch('/settings', auth(...ADMINS), h((r) => S.saveSettings(body(r), r.user), 'Settings saved'));

// templates
router.get('/templates', auth(...STAFF), h(() => S.listTemplates()));
router.get('/templates/:key', auth(...STAFF), h((r) => S.getTemplate(key(r.params.key))));
router.put('/templates/:key', auth(...ADMINS), h((r) => S.saveTemplate(key(r.params.key), body(r), r.user), 'Template saved'));
router.delete('/templates/:key', auth(...ADMINS), h((r) => S.resetTemplate(key(r.params.key)), 'Back to the default text'));
router.post('/templates/:key/preview', auth(...STAFF), h((r) => S.previewTemplate(key(r.params.key), (body(r).draft as Record<string, unknown>) || null, body(r).settings)));
router.post('/templates/:key/test', auth(...ADMINS), rateLimit({ name: 'msg-test', max: 20, windowMs: 60 * 60e3 }), h((r) => S.sendTest(key(r.params.key), body(r), r.user)));

// outbox
router.get('/outbox', auth(...ADMINS), h((r) => S.outbox(r.query as Record<string, unknown>)));
router.get('/outbox/summary', auth(...ADMINS), h(() => S.outboxSummary()));
router.get('/outbox/:id', auth(...ADMINS), h((r) => S.getMessage(id(r.params.id))));
router.post('/outbox/:id/done', auth(...STAFF), h((r) => S.markMessage(id(r.params.id), 'done', r.user), 'Marked as sent'));
router.post('/outbox/:id/skip', auth(...ADMINS), h((r) => S.markMessage(id(r.params.id), 'skip', r.user), 'Will not be sent'));
router.post('/outbox/:id/retry', auth(...ADMINS), h((r) => S.markMessage(id(r.params.id), 'retry', r.user), 'Will be tried again'));
router.post('/outbox/run', auth('SUPER_ADMIN'), h(() => S.processQueue()));

// one order (the Message button)
router.get('/orders/:orderId', auth(...STAFF), h((r) => S.orderMessages(id(r.params.orderId))));
router.post('/orders/:orderId/send', auth(...STAFF), h((r) => S.sendForOrder(id(r.params.orderId), body(r), r.user), 'Message recorded'));

// promotions
router.get('/campaigns', auth(...ADMINS), h(() => S.listCampaigns()));
router.post('/campaigns/audience', auth(...ADMINS), h((r) => S.previewAudience(body(r))));
router.post('/campaigns/preview', auth(...ADMINS), h((r) => S.previewCampaign(body(r))));
router.post('/campaigns', auth(...ADMINS), h((r) => S.saveCampaign(null, body(r), r.user), 'Promotion saved'));
router.get('/campaigns/:id', auth(...ADMINS), h((r) => S.getCampaign(id(r.params.id))));
router.patch('/campaigns/:id', auth(...ADMINS), h((r) => S.saveCampaign(id(r.params.id), body(r), r.user), 'Promotion saved'));
router.post('/campaigns/:id/start', auth('SUPER_ADMIN'), h((r) => S.startCampaign(id(r.params.id), body(r), r.user), 'Promotion started'));
router.post('/campaigns/:id/cancel', auth(...ADMINS), h((r) => S.cancelCampaign(id(r.params.id)), 'Promotion stopped'));

// opt-outs
router.get('/opt-outs', auth(...ADMINS), h(() => S.listOptOuts()));
router.post('/opt-outs', auth(...ADMINS), h((r) => S.addOptOut(body(r).contact), 'Will not get offers'));
router.delete('/opt-outs/:id', auth(...ADMINS), h((r) => S.removeOptOut(id(r.params.id)), 'Removed'));

// ── public ──
const page = (title: string, text: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;font-family:Arial,sans-serif;background:#f4f1ea;color:#1f2933"><div style="max-width:460px;margin:12vh auto;background:#fff;border-radius:14px;padding:32px;text-align:center;border:1px solid #e7e1d4">
<div style="font-family:Georgia,serif;font-size:24px;font-weight:700;color:#1b382b">Khushbuwaala</div><h1 style="font-size:20px;margin:18px 0 8px">${esc(title)}</h1><p style="margin:0 0 20px;line-height:1.6">${esc(text)}</p>
<a href="https://khushbuwaala.com" style="color:#1b382b">Visit the shop</a></div></body></html>`;

const unsub = catchAsync(async (req, res) => {
  const q = { ...(req.query as Record<string, unknown>), ...body(req) };
  const r = await S.unsubscribe(q.c, q.t);
  res.status(r.ok ? 200 : 400).type('html').send(r.ok
    ? page('You are unsubscribed', 'You will not get offers from us any more. Messages about your own orders (like shipping updates) still come.')
    : page('This link is not valid', 'Please use the link from the latest email, or contact us and we will take you off the list.'));
});
const publicLimit = rateLimit({ name: 'msg-public', max: 30, windowMs: 10 * 60e3 });
router.get('/unsubscribe', publicLimit, unsub);
router.post('/unsubscribe', publicLimit, unsub); // one-click unsubscribe from the mail app (RFC 8058)
router.get('/review-order', publicLimit, h((r) => S.reviewOrder(r.query.order, r.query.t)));
router.post('/review-order', publicLimit, h((r) => S.submitOrderReviews(body(r)), 'Thank you for your review'));

export const MessagingRoutes = router;
