// Meta Marketing API for AI actions: read a campaign, an ad and a day's spend; change a daily budget or a status.
// Only ai.actions.defs.ts calls this, and only after the Super Admin's click and the limits in ai.actions.pure.ts.
// The token (META_ADS_ACCESS_TOKEN) travels in the Authorization header, never in a URL, and is never logged.
import axios from 'axios';
import { toCents } from './ai.actions.pure';

const GRAPH = 'https://graph.facebook.com';

export const metaAdsConfig = () => {
  const raw = (process.env.META_AD_ACCOUNT_ID || '').trim();
  return {
    token: process.env.META_ADS_ACCESS_TOKEN || '',
    account: raw ? (raw.startsWith('act_') ? raw : `act_${raw}`) : undefined,
    allow: (process.env.META_CAMPAIGN_ALLOWLIST || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    version: process.env.FB_GRAPH_VERSION || 'v23.0',
  };
};

export const metaAdsReady = () => {
  const c = metaAdsConfig();
  return !!c.token && !!c.account && c.allow.length > 0;
};

/** Meta's own error text (never the request, which carries the token). */
export const metaError = (e: unknown): string => {
  if (axios.isAxiosError(e)) {
    const data = e.response?.data as { error?: { message?: string; error_user_msg?: string } } | undefined;
    return data?.error?.error_user_msg || data?.error?.message || `Meta did not answer (${e.code || e.response?.status || 'network'})`;
  }
  return e instanceof Error ? e.message : 'unknown error';
};

const get = async <T>(path: string, params: Record<string, string>): Promise<T> => {
  const c = metaAdsConfig();
  const res = await axios.get(`${GRAPH}/${c.version}/${path}`, { params, headers: { Authorization: `Bearer ${c.token}` }, timeout: 30_000 });
  return res.data as T;
};

const post = async (path: string, form: Record<string, string>): Promise<void> => {
  const c = metaAdsConfig();
  await axios.post(`${GRAPH}/${c.version}/${path}`, new URLSearchParams(form), { headers: { Authorization: `Bearer ${c.token}` }, timeout: 30_000 });
};

let accountCurrency: { account: string; currency: string } | null = null;
const currencyOf = async (account: string) => {
  if (accountCurrency?.account === account) return accountCurrency.currency;
  const a = await get<{ currency?: string }>(account, { fields: 'currency' });
  accountCurrency = { account, currency: a.currency || 'unknown' };
  return accountCurrency.currency;
};

export type MetaCampaign = { id: string; name: string; status: string; dailyUsd: number | null; currency: string; accountId: string };

export const getCampaign = async (id: string): Promise<MetaCampaign> => {
  const c = await get<{ id: string; name?: string; status?: string; daily_budget?: string; account_id?: string }>(id, {
    fields: 'id,name,status,daily_budget,account_id',
  });
  const accountId = `act_${c.account_id}`;
  return {
    id: c.id,
    name: c.name || id,
    status: c.status || 'UNKNOWN',
    dailyUsd: c.daily_budget ? Number(c.daily_budget) / 100 : null,
    currency: await currencyOf(accountId),
    accountId,
  };
};

export type MetaAd = { id: string; name: string; status: string; campaignId: string };

export const getAd = async (id: string): Promise<MetaAd> => {
  const a = await get<{ id: string; name?: string; status?: string; campaign_id?: string }>(id, { fields: 'id,name,status,campaign_id' });
  return { id: a.id, name: a.name || id, status: a.status || 'UNKNOWN', campaignId: a.campaign_id || '' };
};

/** Dollars spent on one day (the ad account's own day; ours is set to Asia/Dhaka) by the given campaigns. */
export const daySpendUsd = async (account: string, day: string, campaignIds: string[]): Promise<number> => {
  const res = await get<{ data?: { spend?: string }[] }>(`${account}/insights`, {
    level: 'campaign',
    fields: 'campaign_id,spend',
    time_range: JSON.stringify({ since: day, until: day }),
    filtering: JSON.stringify([{ field: 'campaign.id', operator: 'IN', value: campaignIds }]),
    limit: '100',
  });
  const cents = (res.data ?? []).reduce((sum, r) => sum + toCents(Number(r.spend) || 0), 0);
  return cents / 100;
};

export const setCampaignDailyBudget = (id: string, dollars: number) => post(id, { daily_budget: String(toCents(dollars)) });

export const setStatus = (id: string, status: 'PAUSED' | 'ACTIVE') => post(id, { status });
