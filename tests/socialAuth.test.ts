import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AccountLite,
  SocialProfile,
  checkFacebookDebug,
  checkGoogleClaims,
  decideSocialAccount,
  facebookProfile,
  isPlaceholderEmail,
  normalEmail,
  placeholderEmail,
  safeRedirectPath,
} from '../src/modules/Auth/socialAuth.pure';

const google = (over: Partial<SocialProfile> = {}): SocialProfile => ({
  provider: 'google',
  providerId: 'g123',
  name: 'Rahim Uddin',
  verifiedEmail: 'rahim@gmail.com',
  imageUrl: 'https://img/p.jpg',
  ...over,
});

const acct = (over: Partial<AccountLite> = {}): AccountLite => ({
  id: 'u1',
  email: 'rahim@gmail.com',
  role: 'USER',
  isVerified: true,
  password: 'hash',
  googleId: null,
  facebookId: null,
  imageUrl: null,
  ...over,
});

test('an account already linked to the provider id signs in', () => {
  const d = decideSocialAccount(google(), acct({ googleId: 'g123', imageUrl: 'x' }), null);
  assert.deepEqual(d, { kind: 'signIn', userId: 'u1', update: {} });
});

test('a verified email links to the existing account and stores the provider id', () => {
  const d = decideSocialAccount(google(), null, acct());
  assert.equal(d.kind, 'signIn');
  if (d.kind !== 'signIn') return;
  assert.equal(d.update.googleId, 'g123');
  assert.equal(d.update.imageUrl, 'https://img/p.jpg');
  assert.equal('password' in d.update, false, 'a confirmed account keeps its password');
});

test('linking a never-confirmed account confirms it and drops the unproven password', () => {
  const d = decideSocialAccount(google(), null, acct({ isVerified: false }));
  assert.equal(d.kind, 'signIn');
  if (d.kind !== 'signIn') return;
  assert.equal(d.update.isVerified, true);
  assert.equal(d.update.password, null);
  assert.equal(d.update.verificationToken, null);
});

test('an email typed into the profile (never confirmed) is treated like an unconfirmed account', () => {
  const d = decideSocialAccount(google(), null, acct({ emailUnconfirmed: true }));
  assert.equal(d.kind, 'signIn');
  if (d.kind !== 'signIn') return;
  assert.equal(d.update.password, null);
  assert.equal(d.update.emailUnconfirmed, false);
});

test('without a verified email an existing account is never matched', () => {
  const d = decideSocialAccount(google({ verifiedEmail: null }), null, acct());
  assert.equal(d.kind, 'create');
  if (d.kind !== 'create') return;
  assert.equal(d.data.email, 'g-g123@no-email.khushbuwaala.invalid');
});

test('staff accounts never open with a social sign-in', () => {
  for (const role of ['SUPER_ADMIN', 'ADMIN', 'SALESMAN', 'INVESTOR']) {
    assert.deepEqual(decideSocialAccount(google(), null, acct({ role })), { kind: 'refuse', reason: 'staff' });
    assert.deepEqual(decideSocialAccount(google(), acct({ role, googleId: 'g123' }), null), { kind: 'refuse', reason: 'staff' });
  }
});

test('an email already linked to another Google account is refused, not swapped', () => {
  const d = decideSocialAccount(google(), null, acct({ googleId: 'gOTHER' }));
  assert.deepEqual(d, { kind: 'refuse', reason: 'otherAccount' });
});

test('a new account is a confirmed USER with the provider id', () => {
  const d = decideSocialAccount(google(), null, null);
  assert.equal(d.kind, 'create');
  if (d.kind !== 'create') return;
  assert.equal(d.data.role, 'USER');
  assert.equal(d.data.isVerified, true);
  assert.equal(d.data.googleId, 'g123');
  assert.equal(d.data.email, 'rahim@gmail.com');
});

test('a Facebook account without email gets a stand-in address that is never mailed', () => {
  const p: SocialProfile = { provider: 'facebook', providerId: '987', name: '', verifiedEmail: null };
  const d = decideSocialAccount(p, null, null);
  assert.equal(d.kind, 'create');
  if (d.kind !== 'create') return;
  assert.equal(d.data.facebookId, '987');
  assert.equal(d.data.name, 'Khushbuwaala customer');
  assert.ok(isPlaceholderEmail(d.data.email));
  assert.equal(placeholderEmail('facebook', '9/8.7'), 'fb-987@no-email.khushbuwaala.invalid');
});

test('emails are cleaned and stand-ins are not real emails', () => {
  assert.equal(normalEmail('  Rahim@Gmail.COM '), 'rahim@gmail.com');
  assert.equal(normalEmail('nope'), null);
  assert.equal(normalEmail('fb-1@no-email.khushbuwaala.invalid'), null);
});

test('the return path stays on our shop', () => {
  assert.equal(safeRedirectPath('/checkout'), '/checkout');
  assert.equal(safeRedirectPath('/scent-guide?x=1'), '/scent-guide?x=1');
  for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', 'checkout', '/login', '/sign-up?x', '/auth/social', 42, null]) {
    assert.equal(safeRedirectPath(bad), '', String(bad));
  }
});

test('Google ID token claims: issuer, audience, expiry and email_verified', () => {
  const now = 1_800_000_000;
  const good = { iss: 'https://accounts.google.com', aud: 'CID', exp: now + 300, sub: 's1', email: 'A@b.com', email_verified: true, name: 'A' };
  const ok = checkGoogleClaims(good, 'CID', now);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.profile.verifiedEmail, 'a@b.com');

  assert.deepEqual(checkGoogleClaims({ ...good, aud: 'OTHER' }, 'CID', now), { ok: false, why: 'audience' });
  assert.deepEqual(checkGoogleClaims({ ...good, iss: 'evil' }, 'CID', now), { ok: false, why: 'issuer' });
  assert.deepEqual(checkGoogleClaims({ ...good, exp: now - 3600 }, 'CID', now), { ok: false, why: 'expired' });
  assert.deepEqual(checkGoogleClaims(good, '', now), { ok: false, why: 'audience' });

  const unverified = checkGoogleClaims({ ...good, email_verified: false }, 'CID', now);
  assert.equal(unverified.ok && unverified.profile.verifiedEmail, null);
});

test('Facebook debug_token must be valid, for our app, and match /me', () => {
  const now = 1_800_000_000;
  const good = { data: { is_valid: true, app_id: '555', user_id: '987', expires_at: now + 1000 } };
  assert.deepEqual(checkFacebookDebug(good, '555', now), { ok: true, userId: '987' });
  assert.deepEqual(checkFacebookDebug({ data: { ...good.data, app_id: '999' } }, '555', now), { ok: false, why: 'app' });
  assert.deepEqual(checkFacebookDebug({ data: { ...good.data, is_valid: false } }, '555', now), { ok: false, why: 'invalid' });
  assert.deepEqual(checkFacebookDebug(null, '555', now), { ok: false, why: 'invalid' });

  assert.equal(facebookProfile({ id: '111', name: 'X' }, '987'), null, 'a /me for another person is refused');
  const p = facebookProfile({ id: '987', name: 'X', email: 'x@y.com', picture: { data: { url: 'u', is_silhouette: true } } }, '987');
  assert.equal(p?.verifiedEmail, 'x@y.com');
  assert.equal(p?.imageUrl, null);
});
