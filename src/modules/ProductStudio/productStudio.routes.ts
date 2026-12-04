import { Router, Request, Response } from 'express';
import httpStatus from 'http-status';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../errors/AppError';
import { requireUser } from '../../utils/requestUser';
import { ProductStudioServices as S } from './productStudio.service';

// /api/product-studio: AI Product Studio. Admins add names, read research, fix it and create
// products (hidden); only the Super Admin publishes straight away or approves scent facts at once.

const router = Router();
const ADMINS = ['ADMIN', 'SUPER_ADMIN'] as const;

const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{24}$/i.test(v)) throw new AppError(httpStatus.BAD_REQUEST, 'That is not a valid id.');
  return v;
};
const body = (req: Request) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const ok = <T>(res: Response, message: string, data: T, statusCode: number = httpStatus.OK) => sendResponse(res, { statusCode, success: true, message, data });
const h = (fn: (req: Request) => Promise<unknown>, message = 'Done') => catchAsync(async (req, res) => ok(res, message, await fn(req)));

router.get('/', auth(...ADMINS), h((r) => S.list(typeof r.query.status === 'string' ? r.query.status : undefined)));
router.get('/usage', auth(...ADMINS), h(() => S.usage()));
router.get('/categories', auth(...ADMINS), h(() => S.categoryList()));
router.get('/price-guide', auth(...ADMINS), h((r) => S.priceGuideFor(typeof r.query.categoryId === 'string' && /^[0-9a-f]{24}$/i.test(r.query.categoryId) ? r.query.categoryId : null)));
router.post('/queue', auth(...ADMINS), h((r) => S.queue(body(r), requireUser(r)), 'Added to the studio'));
router.post('/import-page', auth(...ADMINS), h((r) => S.importPage(body(r), requireUser(r)), 'Page read'));
router.get('/:id', auth(...ADMINS), h((r) => S.getOne(id(r.params.id))));
router.patch('/:id', auth(...ADMINS), h((r) => S.update(id(r.params.id), body(r), requireUser(r)), 'Saved'));
router.post('/:id/create', auth(...ADMINS), h((r) => S.create(id(r.params.id), body(r), requireUser(r)), 'Product created'));

export const ProductStudioRoutes = router;
