import { Router, Request, Response } from 'express';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { rateLimit } from '../../middlewares/rateLimit';
import { requireUser } from '../../utils/requestUser';
import { HomeVisitServices } from './homeVisit.service';

// Khushbuwaali at Home. Public: options and booking (guests welcome); before it is live they need the
// consultant's preview key (header x-preview-key) or a signed-in admin.
const router = Router();
const ok = (res: Response, data: unknown, message = 'OK') => sendResponse(res, { statusCode: 200, success: true, message, data });

router.get('/options', auth('OPTIONAL'), catchAsync(async (req: Request, res: Response) => ok(res, await HomeVisitServices.options(req))));
router.post(
  '/',
  rateLimit({ name: 'home-visit', max: 6, windowMs: 60 * 60_000, message: 'Too many bookings from here. Please message us on WhatsApp.' }),
  auth('OPTIONAL'),
  catchAsync(async (req: Request, res: Response) => ok(res, await HomeVisitServices.book(req), 'Visit booked')),
);
router.get('/mine', auth('USER', 'SALESMAN', 'ADMIN', 'SUPER_ADMIN', 'INVESTOR'), catchAsync(async (req: Request, res: Response) => ok(res, await HomeVisitServices.mine(requireUser(req)))));

// Admin: the visit list and its changes; settings are the Super Admin's.
router.get('/admin', auth('ADMIN', 'SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await HomeVisitServices.list(req.query))));
router.patch('/admin/settings', auth('SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await HomeVisitServices.saveSettings(req.body, requireUser(req)), 'Saved')));
router.patch('/admin/:id', auth('ADMIN', 'SUPER_ADMIN'), catchAsync(async (req: Request, res: Response) => ok(res, await HomeVisitServices.update(String(req.params.id), req.body, requireUser(req)), 'Saved')));

export const HomeVisitRoutes = router;
