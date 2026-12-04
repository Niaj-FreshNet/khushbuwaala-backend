// Policy pages stored in `storefront_settings` (one document per page, key `policy-page:<slug>`),
// the same collection as the home page settings, so no new collection or Prisma change is needed.
import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import AppError from '../../errors/AppError';
import type { AuthUser } from '../../types';
import { POLICY_DEFAULTS, POLICY_SLUGS, type PolicySlug } from './policyPages.defaults';
import {
  cleanPolicyContent,
  FACT_PLACES,
  factWarnings,
  policyKey,
  publicPolicy,
  readPolicyDoc,
  sameContent,
  withVersion,
  type PolicyDoc,
  type PolicyLang,
  type PolicyVersion,
} from './policyPages.pure';

const findRow = (slug: PolicySlug) =>
  prisma.storefrontSetting.findFirst({ where: { key: policyKey(slug) }, orderBy: { updatedAt: 'desc' } });

const getPublic = async (slug: PolicySlug, lang: PolicyLang) => {
  const row = await findRow(slug);
  return publicPolicy(slug, lang, row ? readPolicyDoc(row.data) : null);
};

const summary = (v: PolicyVersion | null) => (v ? { savedAt: v.savedAt, savedByName: v.savedByName, title: v.title } : null);

const list = async () => {
  const rows = await prisma.storefrontSetting.findMany({ where: { key: { in: POLICY_SLUGS.map(policyKey) } } });
  const byKey = new Map(rows.map((r) => [r.key, readPolicyDoc(r.data)]));
  return POLICY_SLUGS.map((slug) => {
    const doc = byKey.get(policyKey(slug));
    return { slug, en: summary(doc?.en ?? null), bn: summary(doc?.bn ?? null), title: doc?.en?.title || POLICY_DEFAULTS[slug].title };
  });
};

const getAdmin = async (slug: PolicySlug) => {
  const row = await findRow(slug);
  const doc = readPolicyDoc(row?.data);
  return {
    slug,
    en: doc.en,
    bn: doc.bn,
    history: doc.history,
    builtIn: POLICY_DEFAULTS[slug],
    factPlaces: FACT_PLACES[slug] ?? [],
    warnings: { en: doc.en ? factWarnings(slug, doc.en.body) : [], bn: doc.bn ? factWarnings(slug, doc.bn.body) : [] },
  };
};

const write = async (slug: PolicySlug, doc: PolicyDoc, userId: string) => {
  const data = doc as unknown as Prisma.InputJsonValue;
  const row = await findRow(slug);
  if (row) await prisma.storefrontSetting.update({ where: { id: row.id }, data: { data, updatedById: userId } });
  else await prisma.storefrontSetting.create({ data: { key: policyKey(slug), data, updatedById: userId } });
};

/** Someone else saved since this editor opened the page? Then refuse instead of overwriting. */
const checkBase = (current: PolicyVersion | null, baseSavedAt: unknown) => {
  const base = typeof baseSavedAt === 'string' ? baseSavedAt : '';
  if ((current?.savedAt ?? '') !== base)
    throw new AppError(
      httpStatus.CONFLICT,
      `This page was saved by ${current?.savedByName || 'someone'} since you opened it. Copy your text, reload the page and apply your change again.`
    );
};

const save = async (slug: PolicySlug, lang: PolicyLang, input: unknown, user: AuthUser) => {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const row = await findRow(slug);
  const doc = readPolicyDoc(row?.data);
  checkBase(doc[lang], raw.baseSavedAt);

  // Bangla can be removed: the Bangla page then shows the English text again.
  if (raw.remove === true) {
    if (lang === 'en') throw new AppError(httpStatus.BAD_REQUEST, 'The English page cannot be removed.');
    if (!doc.bn) throw new AppError(httpStatus.BAD_REQUEST, 'There is no Bangla version to remove.');
    await write(slug, withVersion(doc, 'bn', null), user.id);
    return { ...(await getAdmin(slug)), saved: true };
  }

  const { content, problems } = cleanPolicyContent(raw);
  if (problems.length) throw new AppError(httpStatus.BAD_REQUEST, problems.join(' '));
  if (sameContent(doc[lang], content)) return { ...(await getAdmin(slug)), saved: false };

  const version: PolicyVersion = { ...content, savedAt: new Date().toISOString(), savedById: user.id, savedByName: user.name || user.email };
  await write(slug, withVersion(doc, lang, version), user.id);
  return { ...(await getAdmin(slug)), saved: true };
};

/** Put an older version back. The version that was showing goes into the history, so this can be undone too. */
const restore = async (slug: PolicySlug, lang: PolicyLang, input: unknown, user: AuthUser) => {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const row = await findRow(slug);
  const doc = readPolicyDoc(row?.data);
  checkBase(doc[lang], raw.baseSavedAt);
  const old = doc.history[lang].find((v) => v.savedAt === raw.savedAt);
  if (!old) throw new AppError(httpStatus.NOT_FOUND, 'That earlier version is no longer kept.');
  const version: PolicyVersion = { ...old, savedAt: new Date().toISOString(), savedById: user.id, savedByName: `${user.name || user.email} (restored)` };
  await write(slug, withVersion(doc, lang, version), user.id);
  return { ...(await getAdmin(slug)), saved: true };
};

export const PolicyPageServices = { getPublic, list, getAdmin, save, restore };
