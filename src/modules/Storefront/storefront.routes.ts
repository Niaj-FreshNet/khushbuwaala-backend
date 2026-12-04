import { Router } from 'express';
import httpStatus from 'http-status';
import auth from '../../middlewares/auth';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { requireUser } from '../../utils/requestUser';
import { StorefrontServices } from './storefront.service';
import { DEFAULT_SETTINGS, LIMITS } from './storefront.settings';
import AppError from '../../errors/AppError';
import { PolicyPageServices } from './policyPages.service';
import { isPolicySlug, type PolicySlug } from './policyPages.defaults';
import { isPolicyLang, type PolicyLang } from './policyPages.pure';

const router = Router();

// Public: what the storefront shows (announcement bar, banners, home rows).
router.get(
  '/settings',
  catchAsync(async (_req, res) => {
    const data = await StorefrontServices.getSettings();
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Storefront settings', data });
  })
);

// Admin screen: the same, plus the limits and the built-in defaults ("reset" button).
router.get(
  '/settings/admin',
  auth('ADMIN', 'SUPER_ADMIN'),
  catchAsync(async (_req, res) => {
    const data = await StorefrontServices.getSettings();
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Storefront settings', data: { ...data, defaults: DEFAULT_SETTINGS, limits: LIMITS } });
  })
);

router.put(
  '/settings',
  auth('ADMIN', 'SUPER_ADMIN'),
  catchAsync(async (req, res) => {
    const data = await StorefrontServices.saveSettings(req.body, requireUser(req).id);
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Storefront updated', data });
  })
);

// ---------- Policy pages (shipping, exchange, refund, privacy, terms) ----------

const slugOf = (v: unknown): PolicySlug => {
  if (!isPolicySlug(v)) throw new AppError(httpStatus.NOT_FOUND, 'No such page');
  return v;
};
const langOf = (v: unknown): PolicyLang => {
  if (v === undefined || v === '') return 'en';
  if (!isPolicyLang(v)) throw new AppError(httpStatus.BAD_REQUEST, 'Language must be en or bn');
  return v;
};

// Admin: the list, one page with its history (Admins may read; only the Super Admin may change).
router.get(
  '/policy-pages-admin',
  auth('ADMIN', 'SUPER_ADMIN'),
  catchAsync(async (_req, res) => {
    const data = await PolicyPageServices.list();
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Policy pages', data });
  })
);

router.get(
  '/policy-pages-admin/:slug',
  auth('ADMIN', 'SUPER_ADMIN'),
  catchAsync(async (req, res) => {
    const data = await PolicyPageServices.getAdmin(slugOf(req.params.slug));
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Policy page', data });
  })
);

router.put(
  '/policy-pages-admin/:slug/:lang',
  auth('SUPER_ADMIN'),
  catchAsync(async (req, res) => {
    const data = await PolicyPageServices.save(slugOf(req.params.slug), langOf(req.params.lang), req.body, requireUser(req));
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: data.saved ? 'Page saved' : 'Nothing changed', data });
  })
);

router.post(
  '/policy-pages-admin/:slug/:lang/restore',
  auth('SUPER_ADMIN'),
  catchAsync(async (req, res) => {
    const data = await PolicyPageServices.restore(slugOf(req.params.slug), langOf(req.params.lang), req.body, requireUser(req));
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Earlier version restored', data });
  })
);

// Public: what the shop shows (`?lang=bn` falls back to English until a Bangla version is saved).
router.get(
  '/policy-pages/:slug',
  catchAsync(async (req, res) => {
    const data = await PolicyPageServices.getPublic(slugOf(req.params.slug), langOf(req.query.lang));
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Policy page', data });
  })
);

export const StorefrontRoutes = router;
