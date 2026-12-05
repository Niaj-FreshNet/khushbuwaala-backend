// Rules for "Continue with Google / Facebook" that need no database or network (tested in tests/socialAuth.test.ts).

export type SocialProvider = 'google' | 'facebook';

export const SOCIAL_PROVIDERS: readonly SocialProvider[] = ['google', 'facebook'];

export const isSocialProvider = (v: unknown): v is SocialProvider =>
  typeof v === 'string' && (SOCIAL_PROVIDERS as readonly string[]).includes(v);

/** What the provider told us, after our server checked the provider's answer itself. */
export type SocialProfile = {
  provider: SocialProvider;
  providerId: string;
  name: string;
  /** Only set when the provider says the address is confirmed; otherwise null. */
  verifiedEmail: string | null;
  imageUrl?: string | null;
};

/** The parts of a stored account these rules look at. */
export type AccountLite = {
  id: string;
  email: string;
  role: string;
  isVerified: boolean;
  /** Email changed in the profile without a code; missing on older accounts (= false). */
  emailUnconfirmed?: boolean | null;
  password?: string | null;
  googleId?: string | null;
  facebookId?: string | null;
  imageUrl?: string | null;
};

// Accounts without a real address (a Facebook account can come without one) still need a unique
// `email`, because the column is unique and required. `.invalid` can never be delivered to
// (RFC 2606), and every email sender skips it.
const PLACEHOLDER_DOMAIN = 'no-email.khushbuwaala.invalid';

export const placeholderEmail = (provider: SocialProvider, providerId: string): string =>
  `${provider === 'google' ? 'g' : 'fb'}-${providerId.replace(/[^A-Za-z0-9_-]/g, '')}@${PLACEHOLDER_DOMAIN}`;

export const isPlaceholderEmail = (email: unknown): boolean =>
  typeof email === 'string' && email.trim().toLowerCase().endsWith('.invalid');

export const normalEmail = (email: unknown): string | null => {
  if (typeof email !== 'string') return null;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !isPlaceholderEmail(e) ? e : null;
};

/** Staff sign in with email and password only, so a social account can never open the admin. */
export const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'SALESMAN', 'INVESTOR'] as const;
export const isStaffRole = (role: string): boolean => (STAFF_ROLES as readonly string[]).includes(role);

export const providerIdField = (p: SocialProvider): 'googleId' | 'facebookId' =>
  p === 'google' ? 'googleId' : 'facebookId';

export type SocialDecision =
  | { kind: 'signIn'; userId: string; update: Record<string, unknown> }
  | { kind: 'create'; data: Record<string, unknown> }
  | { kind: 'refuse'; reason: 'staff' | 'otherAccount' };

/**
 * Decide which account a verified social sign-in opens.
 * 1. An account already linked to this provider id.
 * 2. Otherwise an account whose email matches the provider-verified email (never an unverified one).
 * 3. Otherwise a new customer account (role USER only).
 */
export const decideSocialAccount = (
  profile: SocialProfile,
  byProviderId: AccountLite | null,
  byEmail: AccountLite | null,
): SocialDecision => {
  const field = providerIdField(profile.provider);

  if (byProviderId) {
    if (isStaffRole(byProviderId.role)) return { kind: 'refuse', reason: 'staff' };
    const update: Record<string, unknown> = {};
    if (!byProviderId.imageUrl && profile.imageUrl) update.imageUrl = profile.imageUrl;
    return { kind: 'signIn', userId: byProviderId.id, update };
  }

  if (byEmail && profile.verifiedEmail) {
    if (isStaffRole(byEmail.role)) return { kind: 'refuse', reason: 'staff' };
    // Already linked to a different account at the same provider: don't swap it silently.
    const linked = byEmail[field];
    if (linked && linked !== profile.providerId) return { kind: 'refuse', reason: 'otherAccount' };

    const update: Record<string, unknown> = { [field]: profile.providerId };
    if (!byEmail.imageUrl && profile.imageUrl) update.imageUrl = profile.imageUrl;
    if (!byEmail.isVerified || byEmail.emailUnconfirmed === true) {
      // The provider proved this person owns the address. A password set on an account that was
      // never confirmed may belong to someone else who typed this address, so it is dropped.
      Object.assign(update, {
        isVerified: true,
        emailUnconfirmed: false,
        password: null,
        verificationToken: null,
        verificationTokenExpiry: null,
      });
    }
    return { kind: 'signIn', userId: byEmail.id, update };
  }

  const name = profile.name.trim().slice(0, 80) || 'Khushbuwaala customer';
  return {
    kind: 'create',
    data: {
      name,
      email: profile.verifiedEmail ?? placeholderEmail(profile.provider, profile.providerId),
      [field]: profile.providerId,
      ...(profile.imageUrl ? { imageUrl: profile.imageUrl } : {}),
      role: 'USER',
      isApproved: true,
      isVerified: true,
    },
  };
};

/** Where to send the customer after signing in: only a path on our own shop, never another site. */
export const safeRedirectPath = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || s.length > 300) return '';
  if (/[\u0000-\u001f]/.test(s) || /^\/(login|sign-up|auth)(\/|\?|$)/.test(s)) return '';
  return s;
};

export const safeLang = (raw: unknown): 'en' | 'bn' => (raw === 'bn' ? 'bn' : 'en');

/** Short reason codes the shop turns into a friendly message (in English or Bangla). */
export type SocialErrorCode = 'cancelled' | 'failed' | 'staff' | 'otherAccount' | 'notSetUp' | 'expired';

/** Read a Google ID token's claims after the signature check, so the rules can be tested. */
export const checkGoogleClaims = (
  claims: Record<string, unknown>,
  clientId: string,
  nowSec: number,
): { ok: true; profile: SocialProfile } | { ok: false; why: string } => {
  const iss = claims.iss;
  if (iss !== 'accounts.google.com' && iss !== 'https://accounts.google.com') return { ok: false, why: 'issuer' };
  const aud = claims.aud;
  const audOk = Array.isArray(aud) ? aud.includes(clientId) : aud === clientId;
  if (!clientId || !audOk) return { ok: false, why: 'audience' };
  if (typeof claims.exp !== 'number' || claims.exp < nowSec - 60) return { ok: false, why: 'expired' };
  if (typeof claims.sub !== 'string' || !claims.sub) return { ok: false, why: 'subject' };
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  return {
    ok: true,
    profile: {
      provider: 'google',
      providerId: claims.sub,
      name: typeof claims.name === 'string' ? claims.name : '',
      verifiedEmail: verified ? normalEmail(claims.email) : null,
      imageUrl: typeof claims.picture === 'string' ? claims.picture : null,
    },
  };
};

/** Check Facebook's debug_token answer: the token must be valid, for our app, and for this person. */
export const checkFacebookDebug = (
  debug: { data?: { is_valid?: boolean; app_id?: string | number; user_id?: string | number; expires_at?: number } } | null | undefined,
  appId: string,
  nowSec: number,
): { ok: true; userId: string } | { ok: false; why: string } => {
  const d = debug?.data;
  if (!d || d.is_valid !== true) return { ok: false, why: 'invalid' };
  if (!appId || String(d.app_id) !== String(appId)) return { ok: false, why: 'app' };
  if (!d.user_id) return { ok: false, why: 'user' };
  if (typeof d.expires_at === 'number' && d.expires_at !== 0 && d.expires_at < nowSec) return { ok: false, why: 'expired' };
  return { ok: true, userId: String(d.user_id) };
};

/** Facebook /me answer to a profile. Facebook only gives an email it has confirmed with the person. */
export const facebookProfile = (
  me: { id?: string; name?: string; email?: string; picture?: { data?: { url?: string; is_silhouette?: boolean } } },
  debugUserId: string,
): SocialProfile | null => {
  if (!me?.id || String(me.id) !== debugUserId) return null;
  const pic = me.picture?.data;
  return {
    provider: 'facebook',
    providerId: String(me.id),
    name: me.name ?? '',
    verifiedEmail: normalEmail(me.email),
    imageUrl: pic?.url && !pic.is_silhouette ? pic.url : null,
  };
};
