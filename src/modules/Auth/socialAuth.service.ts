// "Continue with Google / Facebook": server-side OAuth (authorization code flow).
//
// The shop only links to GET /api/auth/oauth/:provider/start. The provider sends the person back
// to our callback with a code; this server swaps the code for the provider's tokens with the
// client secret, checks them itself (Google: ID token signature, issuer and audience; Facebook:
// debug_token says the token belongs to our app), finds or creates the account by the rules in
// socialAuth.pure.ts, and sends the person to the shop's /auth/social page with a one-time ticket
// (2 minutes) that the shop swaps for the usual tokens (POST /api/auth/oauth/exchange). No email
// sent by a browser is ever trusted. Full redirects (no pop-ups) work in phone browsers and in
// Facebook's in-app browser.
//
// Env (all optional: a provider without its keys is simply "not set up"):
//   GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET
//   FACEBOOK_LOGIN_APP_ID, FACEBOOK_LOGIN_APP_SECRET, FACEBOOK_LOGIN_GRAPH_VERSION (default v23.0)
//   OAUTH_CALLBACK_BASE_URL (default https://api.khushbuwaala.com; callbacks are
//   <base>/api/auth/oauth/google/callback and <base>/api/auth/oauth/facebook/callback)

import axios from 'axios';
import crypto from 'crypto';
import jwt, { JwtHeader } from 'jsonwebtoken';
import config from '../../config';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import { nextRef } from '../../utils/shortRef';
import { errorMessage } from '../../utils/errorInfo';
import { createToken } from './auth.utils';
import {
  AccountLite,
  SocialErrorCode,
  SocialProfile,
  SocialProvider,
  checkFacebookDebug,
  checkGoogleClaims,
  decideSocialAccount,
  facebookProfile,
  isPlaceholderEmail,
  providerIdField,
  safeLang,
  safeRedirectPath,
} from './socialAuth.pure';

const env = (k: string) => (process.env[k] ?? '').trim();

const keys = {
  google: () => ({ id: env('GOOGLE_OAUTH_CLIENT_ID'), secret: env('GOOGLE_OAUTH_CLIENT_SECRET') }),
  facebook: () => ({ id: env('FACEBOOK_LOGIN_APP_ID'), secret: env('FACEBOOK_LOGIN_APP_SECRET') }),
};

const fbVersion = () => env('FACEBOOK_LOGIN_GRAPH_VERSION') || 'v23.0';

export const providersReady = (): Record<SocialProvider, boolean> => ({
  google: !!(keys.google().id && keys.google().secret),
  facebook: !!(keys.facebook().id && keys.facebook().secret),
});

const callbackBase = (): string => {
  const set = env('OAUTH_CALLBACK_BASE_URL');
  if (set) return set.replace(/\/+$/, '');
  if (config.node_env !== 'production') return `http://localhost:${config.port || 5000}`;
  return 'https://api.khushbuwaala.com';
};

export const callbackUrl = (p: SocialProvider) => `${callbackBase()}/api/auth/oauth/${p}/callback`;

const shopUrl = () => (config.live_url || 'https://khushbuwaala.com').replace(/\/+$/, '');

const secret = () => {
  const s = config.access_token_secret;
  if (!s) throw new AppError(500, 'Sign-in is not set up');
  return s;
};

// ---------- start ----------

export const STATE_COOKIE = 'kw_oauth';

type StatePayload = { purpose: 'oauth-state'; p: SocialProvider; s: string; r: string; l: 'en' | 'bn' };

export const startUrl = (p: SocialProvider, rawRedirect: unknown, rawLang: unknown) => {
  const lang = safeLang(rawLang);
  const redirect = safeRedirectPath(rawRedirect);
  if (!providersReady()[p]) return { url: errorUrl('notSetUp', redirect, lang), cookie: null };

  const nonce = crypto.randomBytes(16).toString('hex');
  const state: StatePayload = { purpose: 'oauth-state', p, s: nonce, r: redirect, l: lang };
  const cookie = jwt.sign(state, secret(), { expiresIn: '10m' });

  let url: string;
  if (p === 'google') {
    const q = new URLSearchParams({
      client_id: keys.google().id,
      redirect_uri: callbackUrl('google'),
      response_type: 'code',
      scope: 'openid email profile',
      state: nonce,
      prompt: 'select_account',
      include_granted_scopes: 'true',
    });
    url = `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  } else {
    const q = new URLSearchParams({
      client_id: keys.facebook().id,
      redirect_uri: callbackUrl('facebook'),
      response_type: 'code',
      scope: 'public_profile,email',
      state: nonce,
    });
    url = `https://www.facebook.com/${fbVersion()}/dialog/oauth?${q}`;
  }
  return { url, cookie };
};

const langPrefix = (l: 'en' | 'bn') => (l === 'bn' ? '/bn' : '');

export const errorUrl = (code: SocialErrorCode, redirect: string, lang: 'en' | 'bn') => {
  const q = new URLSearchParams({ social_error: code });
  if (redirect) q.set('redirect', redirect);
  return `${shopUrl()}${langPrefix(lang)}/login?${q}`;
};

// ---------- provider checks ----------

let googleKeys: { at: number; keys: Array<crypto.JsonWebKey> } | null = null;

const googleKey = async (kid: string) => {
  const fresh = googleKeys && Date.now() - googleKeys.at < 60 * 60 * 1000;
  if (!fresh || !googleKeys!.keys.some((k) => k.kid === kid)) {
    const res = await axios.get<{ keys: Array<crypto.JsonWebKey> }>(
      'https://www.googleapis.com/oauth2/v3/certs',
      { timeout: 10000 },
    );
    googleKeys = { at: Date.now(), keys: res.data.keys ?? [] };
  }
  const jwk = googleKeys!.keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error('Google signing key not found');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
};

const googleProfile = async (code: string): Promise<SocialProfile> => {
  const { id, secret: clientSecret } = keys.google();
  const res = await axios.post<{ id_token?: string }>(
    'https://oauth2.googleapis.com/token',
    new URLSearchParams({
      code,
      client_id: id,
      client_secret: clientSecret,
      redirect_uri: callbackUrl('google'),
      grant_type: 'authorization_code',
    }).toString(),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 },
  );
  const idToken = res.data.id_token;
  if (!idToken) throw new Error('Google sent no ID token');

  const decoded = jwt.decode(idToken, { complete: true }) as { header: JwtHeader } | null;
  const kid = decoded?.header?.kid;
  if (!kid || decoded?.header.alg !== 'RS256') throw new Error('Google ID token header');
  const key = await googleKey(kid);
  // Signature (and expiry) checked here; issuer, audience and email_verified in checkGoogleClaims.
  const claims = jwt.verify(idToken, key, { algorithms: ['RS256'] }) as Record<string, unknown>;
  const checked = checkGoogleClaims(claims, id, Math.floor(Date.now() / 1000));
  if (!checked.ok) throw new Error(`Google ID token refused: ${checked.why}`);
  return checked.profile;
};

const fbProfile = async (code: string): Promise<SocialProfile> => {
  const { id, secret: appSecret } = keys.facebook();
  const base = `https://graph.facebook.com/${fbVersion()}`;
  const tok = await axios.get<{ access_token?: string }>(`${base}/oauth/access_token`, {
    params: { client_id: id, client_secret: appSecret, redirect_uri: callbackUrl('facebook'), code },
    timeout: 15000,
  });
  const userToken = tok.data.access_token;
  if (!userToken) throw new Error('Facebook sent no access token');

  const debug = await axios.get(`${base}/debug_token`, {
    params: { input_token: userToken, access_token: `${id}|${appSecret}` },
    timeout: 15000,
  });
  const checked = checkFacebookDebug(debug.data, id, Math.floor(Date.now() / 1000));
  if (!checked.ok) throw new Error(`Facebook token refused: ${checked.why}`);

  const proof = crypto.createHmac('sha256', appSecret).update(userToken).digest('hex');
  const me = await axios.get(`${base}/me`, {
    params: { fields: 'id,name,email,picture.width(200).height(200)', appsecret_proof: proof },
    headers: { Authorization: `Bearer ${userToken}` },
    timeout: 15000,
  });
  const profile = facebookProfile(me.data, checked.userId);
  if (!profile) throw new Error('Facebook profile does not match the token');
  return profile;
};

// ---------- account ----------

const accountSelect = {
  id: true,
  email: true,
  role: true,
  isVerified: true,
  emailUnconfirmed: true,
  password: true,
  googleId: true,
  facebookId: true,
  imageUrl: true,
} as const;

const findAccount = async (profile: SocialProfile) => {
  const field = providerIdField(profile.provider);
  const byProviderId = (await prisma.user.findFirst({
    where: { [field]: profile.providerId },
    select: accountSelect,
  })) as AccountLite | null;
  const byEmail = profile.verifiedEmail
    ? ((await prisma.user.findUnique({ where: { email: profile.verifiedEmail }, select: accountSelect })) as AccountLite | null)
    : null;
  return { byProviderId, byEmail };
};

const settleAccount = async (profile: SocialProfile): Promise<{ userId: string; isNew: boolean } | { refused: SocialErrorCode }> => {
  const { byProviderId, byEmail } = await findAccount(profile);
  const d = decideSocialAccount(profile, byProviderId, byEmail);
  if (d.kind === 'refuse') return { refused: d.reason };
  if (d.kind === 'signIn') {
    if (Object.keys(d.update).length) await prisma.user.update({ where: { id: d.userId }, data: d.update });
    return { userId: d.userId, isNew: false };
  }
  const created = await prisma.user.create({
    data: { ...(d.data as { name: string; email: string }), ref: await nextRef('user') },
    select: { id: true },
  });
  return { userId: created.id, isNew: true };
};

// ---------- callback ----------

type TicketPayload = { purpose: 'social-ticket'; uid: string; jti: string; isNew: boolean };

export const handleCallback = async (
  p: SocialProvider,
  query: Record<string, unknown>,
  stateCookie: string | undefined,
): Promise<string> => {
  let state: StatePayload | null = null;
  try {
    const v = stateCookie ? (jwt.verify(stateCookie, secret()) as StatePayload) : null;
    if (v && v.purpose === 'oauth-state' && v.p === p) state = v;
  } catch {
    state = null;
  }
  const redirect = state?.r ?? '';
  const lang = state?.l ?? 'en';

  if (typeof query.error === 'string' || typeof query.error_code === 'string') {
    return errorUrl('cancelled', redirect, lang);
  }
  if (!state) return errorUrl('expired', redirect, lang);
  if (typeof query.state !== 'string' || query.state !== state.s) return errorUrl('expired', redirect, lang);
  if (typeof query.code !== 'string' || !query.code || query.code.length > 2000) return errorUrl('failed', redirect, lang);
  if (!providersReady()[p]) return errorUrl('notSetUp', redirect, lang);

  try {
    const profile = p === 'google' ? await googleProfile(query.code) : await fbProfile(query.code);
    const result = await settleAccount(profile);
    if ('refused' in result) return errorUrl(result.refused, redirect, lang);

    const ticket: TicketPayload = { purpose: 'social-ticket', uid: result.userId, jti: crypto.randomUUID(), isNew: result.isNew };
    const signed = jwt.sign(ticket, secret(), { expiresIn: '2m' });
    const hash = new URLSearchParams({ ticket: signed });
    if (redirect) hash.set('redirect', redirect);
    // The ticket goes in the # part: browsers never send it to any server or in a Referer.
    return `${shopUrl()}${langPrefix(lang)}/auth/social#${hash}`;
  } catch (e) {
    console.error(`[social-login] ${p} failed:`, errorMessage(e));
    return errorUrl('failed', redirect, lang);
  }
};

// ---------- exchange ----------

const usedTickets = new Map<string, number>();

export const exchangeTicket = async (ticket: unknown) => {
  if (typeof ticket !== 'string' || !ticket || ticket.length > 2000) throw new AppError(400, 'Sign-in link is missing');
  let t: TicketPayload;
  try {
    t = jwt.verify(ticket, secret()) as TicketPayload;
  } catch {
    throw new AppError(401, 'This sign-in link has expired. Please try again.');
  }
  if (t.purpose !== 'social-ticket' || !t.uid || !t.jti) throw new AppError(401, 'Invalid sign-in link');

  const now = Date.now();
  for (const [k, exp] of usedTickets) if (exp < now) usedTickets.delete(k);
  if (usedTickets.has(t.jti)) throw new AppError(401, 'This sign-in link was already used. Please try again.');
  usedTickets.set(t.jti, now + 5 * 60 * 1000);

  const user = await prisma.user.findUnique({
    where: { id: t.uid },
    select: { id: true, email: true, name: true, role: true, imageUrl: true, phone: true, isVerified: true },
  });
  if (!user) throw new AppError(401, 'Account not found');

  const payload = { email: user.email, userId: user.id, role: user.role };
  const accessToken = createToken(payload, config.access_token_secret!, config.access_token_expires!);
  const refreshToken = createToken(payload, config.refresh_token_secret!, config.refresh_token_expires!);

  const { phone, ...rest } = user;
  return {
    user: { ...rest, email: isPlaceholderEmail(user.email) ? '' : user.email },
    accessToken,
    refreshToken,
    isNew: t.isNew,
    needsPhone: !phone,
  };
};
