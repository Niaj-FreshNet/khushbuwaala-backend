import { Router, Request, Response } from 'express';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { rateLimit } from '../../middlewares/rateLimit';
import { requireUser } from '../../utils/requestUser';
import { ConsultantServices } from './consultant.service';

// The Khushbuwaala scent guide, the shop's scent consultant. Public routes work for guests (auth OPTIONAL); before it is
// live they need the preview key (header x-preview-key) or a signed-in admin.
const router = Router();
const MIN = 60_000;
const ok = (res: Response, data: unknown, message = 'OK') => sendResponse(res, { statusCode: 200, success: true, message, data });

router.get('/config', auth('OPTIONAL'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.config(req))));
router.post(
  '/quiz',
  rateLimit({ name: 'consultant-quiz', max: 40, windowMs: 10 * MIN }),
  auth('OPTIONAL'),
  catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.quiz(req))),
);
// Many phones in Bangladesh share one address, so the short limit is generous; the day's limit stops a script
// from using up the whole AI budget.
const chatLimits = [
  rateLimit({ name: 'consultant-chat', max: 40, windowMs: 10 * MIN, message: 'Too many messages. Please wait a few minutes.' }),
  rateLimit({ name: 'consultant-chat-day', max: 150, windowMs: 24 * 60 * MIN, message: 'Too many messages today. Please come back tomorrow, or message us on WhatsApp.' }),
];
router.post('/chat', ...chatLimits, auth('OPTIONAL'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.chat(req))));
router.post('/chat/stream', ...chatLimits, auth('OPTIONAL'), catchAsync(async (req: Request, res: Response) => ConsultantServices.chatStream(req, res)));
router.post(
  '/track',
  rateLimit({ name: 'consultant-track', max: 60, windowMs: 10 * MIN }),
  auth('OPTIONAL'),
  catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.track(req))),
);
router.get('/mine', auth('OPTIONAL'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.mine(req))));
router.post(
  '/messages/:id/feedback',
  rateLimit({ name: 'consultant-feedback', max: 30, windowMs: 10 * MIN }),
  auth('OPTIONAL'),
  catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.feedback(req))),
);

// Admin: what visitors ask, what was recommended, answers marked wrong; settings (Super Admin).
router.get('/admin/overview', auth('ADMIN', 'SUPER_ADMIN'), catchAsync(async (_req: Request, res: Response) => ok(res, await ConsultantServices.overview())));
router.get('/admin/chats', auth('ADMIN', 'SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.adminChats(req.query))));
router.get('/admin/chats/:id', auth('ADMIN', 'SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.adminChat(String(req.params.id)))));
router.patch('/admin/settings', auth('SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.saveSettings(req.body, requireUser(req)), 'Saved')));
router.post('/admin/preview-key', auth('SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await ConsultantServices.newPreviewKey(requireUser(req)), 'New preview link made')));

export const ConsultantRoutes = router;
