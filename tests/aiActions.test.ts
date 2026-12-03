// AI actions: the limits a proposal passes before it can be executed (no network, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  actionKey,
  adSpendPayload,
  adSpendProblems,
  adSpendReference,
  adSpendTaka,
  adsBudgetPayload,
  adsStatusPayload,
  belowCost,
  budgetProblems,
  canExecute,
  cleanSettings,
  discountPayload,
  discountProblems,
  priceAfter,
  proposalInput,
  settingsPatch,
} from '../src/modules/Ai/ai.actions.pure';

const S = { ...DEFAULT_SETTINGS, usdBdtRate: 130, dryRun: false };
const live = (dailyUsd: number | null, currency = 'USD') => ({ name: 'Kathgolap', status: 'ACTIVE', dailyUsd, currency });
const now = new Date('2026-12-10T06:00:00Z');

test('settings stay inside the hard limits whatever is saved', () => {
  const s = cleanSettings({ adsCeilingUsd: 9999, adsMaxStepPercent: 500, discountMaxPercent: 90, usdBdtRate: -5, dryRun: false, actionsEnabled: 'yes', junk: 1 });
  assert.equal(s.adsCeilingUsd, 100);
  assert.equal(s.adsMaxStepPercent, 50);
  assert.equal(s.discountMaxPercent, 50);
  assert.equal(s.usdBdtRate, 0);
  assert.equal(s.dryRun, false);
  assert.equal(s.actionsEnabled, true); // not a boolean: the default stays
  assert.deepEqual(cleanSettings(null), DEFAULT_SETTINGS);
  assert.equal(DEFAULT_SETTINGS.dryRun, true); // a new server starts in dry run
  assert.equal(settingsPatch.safeParse({ dryRun: false, adsCeilingUsd: 20 }).success, true);
  assert.equal(settingsPatch.safeParse({ somethingElse: 1 }).success, false);
});

test('payloads refuse anything outside their shape', () => {
  assert.equal(adSpendPayload.safeParse({ adAccountId: 'act_1', day: '2026-12-02', spendUsd: 5.74, campaignIds: ['120252706203460506'] }).success, true);
  assert.equal(adSpendPayload.safeParse({ adAccountId: '1', day: '2026-12-02', spendUsd: 5.74, campaignIds: ['120252706203460506'] }).success, false);
  assert.equal(adSpendPayload.safeParse({ adAccountId: 'act_1', day: '2026-12-02', spendUsd: 5.745, campaignIds: ['120252706203460506'] }).success, false);
  assert.equal(adsBudgetPayload.safeParse({ campaignId: '120252706203460506', fromDailyUsd: 5, toDailyUsd: 6, extra: true }).success, false);
  assert.equal(adsStatusPayload.safeParse({ level: 'adset', objectId: '120252706203460506', to: 'PAUSED' }).success, false);
  assert.equal(adsStatusPayload.safeParse({ level: 'ad', objectId: '120252706203460506', to: 'DELETED' }).success, false);
  const d = discountPayload.parse({ scope: 'ORDER', code: ' refill-10 ', type: 'percentage', value: 10, endDate: '2026-12-20' });
  assert.equal(d.code, 'REFILL-10');
  assert.equal(discountPayload.safeParse({ scope: 'ORDER', code: 'a b', type: 'percentage', value: 10, endDate: '2026-12-20' }).success, false);
  assert.equal(proposalInput.safeParse({ type: 'DELETE_EVERYTHING', payload: {} }).success, false);
  assert.equal(proposalInput.parse({ type: 'ADS_SET_BUDGET', payload: {} }).source, 'RULE');
});

test('one card per real-world thing', () => {
  assert.equal(actionKey('RECORD_AD_SPEND', { adAccountId: 'act_1', day: '2026-12-02' }, '2026-12-03'), 'AD_SPEND:act_1:2026-12-02');
  assert.equal(actionKey('RECORD_AD_SPEND', { adAccountId: 'act_1', day: '2026-12-02' }, '2026-12-04'), 'AD_SPEND:act_1:2026-12-02');
  assert.notEqual(actionKey('ADS_SET_BUDGET', { campaignId: '123456' }, '2026-12-03'), actionKey('ADS_SET_BUDGET', { campaignId: '123456' }, '2026-12-04'));
  assert.equal(adSpendReference('act_1', '2026-12-02'), 'META-ADS:act_1:2026-12-02');
});

test('ad spend is whole taka: dollars x rate, plus the card tax', () => {
  assert.equal(adSpendTaka(5.74, 130.09, 0), 747);
  assert.equal(adSpendTaka(5.74, 130.09, 15), 859);
  assert.equal(adSpendTaka(0, 130.09, 15), 0);
});

test('ad spend is only recorded for a finished day, the shop\'s own account and campaigns, with a rate and Meta\'s confirmation', () => {
  const p = { adAccountId: 'act_1', day: '2026-12-02', spendUsd: 5.74, campaignIds: ['111111'] };
  const ctx = { settings: S, today: '2026-12-03', account: 'act_1', allow: ['111111'], liveSpendUsd: 5.74 };
  assert.deepEqual(adSpendProblems(p, ctx), []);
  assert.equal(adSpendProblems(p, { ...ctx, today: '2026-12-02' }).length, 1); // the day is not over
  assert.equal(adSpendProblems(p, { ...ctx, account: 'act_2' }).length, 1);
  assert.equal(adSpendProblems(p, { ...ctx, allow: ['222222'] }).length, 1);
  assert.equal(adSpendProblems(p, { ...ctx, settings: { ...S, usdBdtRate: 0 } }).length, 1);
  assert.equal(adSpendProblems(p, { ...ctx, liveSpendUsd: null }).length, 1); // Meta not reachable: not verified, not recorded
  assert.equal(adSpendProblems(p, { ...ctx, liveSpendUsd: 0 }).length, 1);
  assert.equal(adSpendProblems({ ...p, day: '2026-09-01' }, ctx).length, 1); // too old
});

test('a budget change must match the live budget and stay inside the step, the ceiling and the waiting time', () => {
  const p = { campaignId: '111111', fromDailyUsd: 5, toDailyUsd: 6 };
  assert.deepEqual(budgetProblems(p, live(5), S, null, now), []);
  assert.match(budgetProblems(p, live(7), S, null, now)[0], /now \$7\.00, not \$5\.00/); // someone changed it since
  assert.match(budgetProblems(p, live(null), S, null, now)[0], /ad sets/);
  assert.match(budgetProblems(p, live(5, 'BDT'), S, null, now)[0], /US dollars/);
  assert.match(budgetProblems({ ...p, toDailyUsd: 7 }, live(5), S, null, now)[0], /40%/); // over the 30% step
  assert.match(budgetProblems({ campaignId: '1', fromDailyUsd: 14, toDailyUsd: 16 }, live(14), S, null, now)[0], /ceiling of \$15\.00/);
  assert.match(budgetProblems({ ...p, toDailyUsd: 5 }, live(5), S, null, now)[0], /same/);
  assert.match(budgetProblems({ campaignId: '1', fromDailyUsd: 1.2, toDailyUsd: 0.9 }, live(1.2), S, null, now)[0], /under \$1\.00/);
  // raised yesterday: wait; a decrease is always allowed
  const yesterday = new Date(now.getTime() - 86_400_000);
  assert.match(budgetProblems(p, live(5), S, yesterday, now)[0], /wait 3 days/);
  assert.deepEqual(budgetProblems({ ...p, toDailyUsd: 4 }, live(5), S, yesterday, now), []);
  assert.deepEqual(budgetProblems(p, live(5), S, new Date(now.getTime() - 4 * 86_400_000), now), []);
});

test('a discount has an end, a size limit and the right target', () => {
  const ok = { scope: 'PRODUCT' as const, productId: 'a'.repeat(24), type: 'percentage' as const, value: 15, endDate: '2026-12-17' };
  assert.deepEqual(discountProblems(ok, S, '2026-12-10'), []);
  assert.match(discountProblems({ ...ok, value: 40 }, S, '2026-12-10')[0], /above your limit of 25%/);
  assert.match(discountProblems({ ...ok, type: 'fixed', value: 500 }, S, '2026-12-10')[0], /above your limit/);
  assert.match(discountProblems({ ...ok, endDate: '2026-12-01' }, S, '2026-12-10')[0], /past/);
  assert.match(discountProblems({ ...ok, endDate: '2027-03-01' }, S, '2026-12-10')[0], /longer than your limit of 30 days/);
  assert.match(discountProblems({ ...ok, startDate: '2026-12-20', endDate: '2026-12-15' }, S, '2026-12-10')[0], /before it starts/);
  assert.equal(discountProblems({ scope: 'ORDER', type: 'percentage', value: 10, endDate: '2026-12-17' }, S, '2026-12-10').length, 1); // needs a code
  assert.equal(discountProblems({ ...ok, variantId: 'b'.repeat(24) }, S, '2026-12-10').length, 1);
  assert.equal(discountProblems({ ...ok, scope: 'VARIANT' }, S, '2026-12-10').length, 1);
});

test('no discount sells a size below its cost, and the cost never appears in the text', () => {
  const sizes = [
    { label: '3 ml', price: 300, unitCost: 260 },
    { label: '6 ml', price: 480, unitCost: 300 },
    { label: '12 ml', price: 900, unitCost: null },
  ];
  assert.equal(priceAfter(480, { type: 'percentage', value: 15 }), 408);
  assert.equal(priceAfter(100, { type: 'fixed', value: 150 }), 0);
  const r = belowCost({ type: 'percentage', value: 15 }, sizes);
  assert.deepEqual(r.below, ['3 ml']); // 255 < 260
  assert.equal(r.unknown, 1);
  assert.deepEqual(belowCost({ type: 'percentage', value: 10 }, sizes).below, []);
});

test('only an open, unexpired proposal can be executed', () => {
  const at = new Date('2026-12-10T06:00:00Z');
  const later = new Date('2026-12-11T06:00:00Z');
  assert.equal(canExecute({ status: 'PROPOSED', expiresAt: later }, at), null);
  assert.equal(canExecute({ status: 'FAILED', expiresAt: later }, at), null); // a failed one may be tried again
  assert.match(canExecute({ status: 'PROPOSED', expiresAt: at }, at) ?? '', /expired/);
  for (const status of ['EXECUTING', 'EXECUTED', 'REJECTED', 'EXPIRED', 'REVERTED']) assert.ok(canExecute({ status, expiresAt: later }, at), status);
});
