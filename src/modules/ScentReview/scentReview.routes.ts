import { Router, Request, Response } from 'express';
import httpStatus from 'http-status';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../errors/AppError';
import { requireUser } from '../../utils/requestUser';
import { ScentReviewServices as S } from './scentReview.service';

// /api/scent-reviews: researched scent facts per product. Admins read, add notes and save drafts;
// only the Super Admin approves (that writes the product) or undoes an approval.

const router = Router();
const ADMINS = ['ADMIN', 'SUPER_ADMIN'] as const;

const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{24}$/i.test(v)) throw new AppError(httpStatus.BAD_REQUEST, 'That is not a valid id.');
  return v;
};
const body = (req: Request) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const ok = <T>(res: Response, message: string, data: T) => sendResponse(res, { statusCode: httpStatus.OK, success: true, message, data });
const h = (fn: (req: Request) => Promise<unknown>, message = 'Done') => catchAsync(async (req, res) => ok(res, message, await fn(req)));

router.get('/', auth(...ADMINS), h(() => S.list()));
router.get('/vocab', auth(...ADMINS), h(async () => S.vocab()));
router.get('/:id', auth(...ADMINS), h((r) => S.getOne(id(r.params.id))));
router.patch('/:id', auth(...ADMINS), h((r) => S.update(id(r.params.id), body(r), requireUser(r)), 'Saved'));
router.post('/:id/approve', auth('SUPER_ADMIN'), h((r) => S.approve(id(r.params.id), body(r), requireUser(r)), 'Approved and saved to the product'));
router.post('/:id/undo', auth('SUPER_ADMIN'), h((r) => S.undo(id(r.params.id), requireUser(r)), 'Approval undone'));

export const ScentReviewRoutes = router;
