import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import config from '../../config';
import { isSocialProvider, safeLang, safeRedirectPath } from './socialAuth.pure';
import { STATE_COOKIE, errorUrl, exchangeTicket, handleCallback, providersReady, startUrl } from './socialAuth.service';

const isProd = () => config.node_env === 'production';
const stateCookieOptions = () => ({
  httpOnly: true,
  secure: isProd(),
  // "lax": the provider sends the person back with a top-level GET, which must carry the cookie.
  sameSite: 'lax' as const,
  path: '/api/auth/oauth',
  maxAge: 10 * 60 * 1000,
});

const providers = catchAsync(async (_req: Request, res: Response) => {
  sendResponse(res, { statusCode: 200, success: true, message: 'Sign-in options', data: providersReady() });
});

const start = (req: Request, res: Response) => {
  const p = req.params.provider;
  if (!isSocialProvider(p)) {
    res.redirect(302, errorUrl('failed', safeRedirectPath(req.query.redirect), safeLang(req.query.lang)));
    return;
  }
  const { url, cookie } = startUrl(p, req.query.redirect, req.query.lang);
  if (cookie) res.cookie(STATE_COOKIE, cookie, stateCookieOptions());
  res.set('Cache-Control', 'no-store');
  res.redirect(302, url);
};

const callback = catchAsync(async (req: Request, res: Response) => {
  const p = req.params.provider;
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (!isSocialProvider(p)) {
    res.redirect(302, errorUrl('failed', '', 'en'));
    return;
  }
  const url = await handleCallback(p, req.query as Record<string, unknown>, req.cookies?.[STATE_COOKIE]);
  res.clearCookie(STATE_COOKIE, { ...stateCookieOptions(), maxAge: undefined });
  res.redirect(302, url);
});

const exchange = catchAsync(async (req: Request, res: Response) => {
  const result = await exchangeTicket(req.body?.ticket);
  res.cookie('refreshToken', result.refreshToken, {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Login Successful',
    data: { user: result.user, accessToken: result.accessToken, isNew: result.isNew, needsPhone: result.needsPhone },
  });
});

export const SocialAuthController = { providers, start, callback, exchange };
