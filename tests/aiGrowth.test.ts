// Growth lists (stage 3): phone numbers, messages, the restock plan, refill reminders and bundle ideas (no network, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bdMobile,
  bundleOffer,
  bundlePairs,
  bundleSize,
  callGroup,
  cleanGrowth,
  DEFAULT_GROWTH,
  fillMessage,
  followUpInput,
  growthPatch,
  hideUntil,
  localMobile,
  pairCounts,
  pairKey,
  refillsDue,
  restockPlan,
  supplierText,
  waLink,
} from '../src/modules/Ai/ai.growth.pure';

const NOW = new Date('2026-12-03T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

test('Bangladeshi mobile numbers are read in every common form, and nothing else is', () => {
  for (const raw of ['01712345678', '+8801712345678', '8801712345678', '008801712345678', '017-1234-5678', ' 01712 345678 ', 1712345678])
    assert.equal(bdMobile(raw), '8801712345678', String(raw));
  for (const raw of ['0171234567', '02912345678', '01212345678', '', null, undefined, 'abc', '+447700900123']) assert.equal(bdMobile(raw), null, String(raw));
  assert.equal(localMobile('8801712345678'), '01712345678');
  assert.equal(waLink('8801712345678', 'হ্যাঁ, ঠিক আছে & ok?'), `https://wa.me/8801712345678?text=${encodeURIComponent('হ্যাঁ, ঠিক আছে & ok?')}`);
});

test('messages fill their fields, drop the code line without a code, and leave no stray space for a missing name', () => {
  const t = 'Hi {name}, order #{invoice} ({product}).\nCode: {code}\nAfter {days} days. {unknown}';
  assert.equal(fillMessage(t, { name: 'Rahim', invoice: '123', product: 'Kathgolap', code: 'R10', days: '30' }), 'Hi Rahim, order #123 (Kathgolap).\nCode: R10\nAfter 30 days. {unknown}');
  assert.equal(fillMessage(t, { invoice: '123', product: 'Kathgolap', days: '30' }), 'Hi, order #123 (Kathgolap).\nAfter 30 days. {unknown}');
  assert.equal(fillMessage(DEFAULT_GROWTH.refillMessage, { product: 'Kathgolap', days: '30' }).includes('রিফিল কোড'), false);
  assert.equal(fillMessage(DEFAULT_GROWTH.confirmMessage, { invoice: '5', product: 'X' }).startsWith('আসসালামু আলাইকুম,'), true);
  assert.match(fillMessage(DEFAULT_GROWTH.refillMessage, { product: 'X', days: '9', code: 'REFILL10' }), /রিফিল কোড: REFILL10$/);
});

test('growth settings: only the known fields, in range; anything broken falls back to the defaults', () => {
  assert.deepEqual(cleanGrowth(undefined), DEFAULT_GROWTH);
  assert.deepEqual(cleanGrowth({ coverDays: 'many' }), DEFAULT_GROWTH);
  assert.equal(cleanGrowth({ coverDays: 45 }).coverDays, 45);
  assert.equal(cleanGrowth({ refillMinDays: 60, refillMaxDays: 30 }).refillMaxDays > 60, true); // min stays below max
  assert.equal(growthPatch.safeParse({ leadDays: 5 }).success, true);
  assert.equal(growthPatch.safeParse({ leadDays: 0 }).success, false);
  assert.equal(growthPatch.safeParse({ bundlePercent: 50 }).success, false);
  assert.equal(growthPatch.safeParse({ refillCode: 'NO SPACES' }).success, false);
  assert.equal(growthPatch.safeParse({ sendAutomatically: true }).success, false);
});

test('follow-ups: an outcome must belong to its list; some outcomes hide the row for a while', () => {
  assert.equal(followUpInput.safeParse({ kind: 'CALL', ref: '6650aa', outcome: 'NO_ANSWER' }).success, true);
  assert.equal(followUpInput.safeParse({ kind: 'CALL', ref: '6650aa', outcome: 'SENT' }).success, false);
  assert.equal(followUpInput.safeParse({ kind: 'REFILL', ref: '8801712345678', outcome: 'SENT', note: 'replied later' }).success, true);
  assert.equal(followUpInput.safeParse({ kind: 'BUNDLE', ref: 'a|b', outcome: 'KEEP' }).success, true);
  assert.equal(followUpInput.safeParse({ kind: 'BUNDLE', ref: 'a b', outcome: 'KEEP' }).success, false);
  assert.equal(followUpInput.safeParse({ kind: 'CALL', ref: 'x', outcome: 'NO_ANSWER', send: true }).success, false);
  assert.equal(hideUntil('REFILL', 'SENT', NOW)?.toISOString(), new Date(NOW.getTime() + 30 * 86_400_000).toISOString());
  assert.equal(hideUntil('CALL', 'NO_ANSWER', NOW), null);
  assert.deepEqual([0, 7, 8, 60, 61].map(callGroup), ['FRESH', 'FRESH', 'OLDER', 'OLDER', 'STALE']);
});

test('restock: wrong records first, then what runs out before a new order arrives; amounts cover the chosen days', () => {
  const rows = [
    { id: 'a', name: 'Kathgolap', supplier: 'Ali', stock: -112, used30: 600 },
    { id: 'b', name: 'Hawas Ice', supplier: 'Ali', stock: 40, used30: 600 }, // 20 a day: 2 days left
    { id: 'c', name: 'Ruh Khus', supplier: null, stock: 300, used30: 600 }, // 15 days left
    { id: 'd', name: 'Musk', supplier: 'Bari', stock: 900, used30: 600 }, // 45 days: not yet
    { id: 'e', name: 'Oud', supplier: 'Bari', stock: 0, used30: 0 }, // nothing sold: not listed
  ];
  const plan = restockPlan(rows, { coverDays: 30, leadDays: 7 });
  assert.deepEqual(plan.map((r) => [r.id, r.level]), [['a', 'FIX'], ['b', 'NOW'], ['c', 'SOON']]);
  assert.equal(plan[0].suggest, null); // count the shelf first
  assert.equal(plan[1].suggest, 700); // 20 a day x (30 + 7) days - 40 in stock
  assert.equal(plan[1].daysLeft, 2);
  assert.equal(plan[2].suggest, 440); // 740 - 300
  assert.equal(restockPlan([{ id: 'f', name: 'Sabaya', supplier: null, stock: 0, used30: 3 }], { coverDays: 30, leadDays: 7 })[0].suggest, 10); // at least 10
  const text = supplierText(plan);
  assert.match(text, /^Ali\n- Hawas Ice: 700 ml/);
  assert.match(text, /No supplier on file\n- Ruh Khus: 440 ml/);
  assert.equal(text.includes('Kathgolap'), false);
});

test('refill reminders: last delivery inside the window, nothing ordered since, best customers first', () => {
  const o = (phone: string, days: number, status: string, amount = 500, name: string | null = 'Karim', products = ['Kathgolap']) => ({ phone, name, at: daysAgo(days), status, amount, products });
  const due = refillsDue(
    [
      o('8801700000001', 30, 'DELIVERED'), // due
      o('8801700000001', 90, 'DELIVERED', 700), // an earlier order counts towards loyalty
      o('8801700000002', 10, 'DELIVERED'), // too soon
      o('8801700000003', 100, 'DELIVERED'), // too late
      o('8801700000004', 40, 'DELIVERED'), // ordered again since:
      o('8801700000004', 5, 'PENDING'),
      o('8801700000005', 40, 'COMPLETED', 300, null, ['Musk']), // a cancelled order since does not count
      o('8801700000005', 20, 'CANCELED', 300, 'Rina'),
      o('8801700000006', 30, 'CANCELED'), // never delivered
    ],
    NOW,
    { minDays: 25, maxDays: 75 },
  );
  assert.deepEqual(due.map((d) => d.phone), ['8801700000001', '8801700000005']);
  assert.deepEqual(due[0], { phone: '8801700000001', name: 'Karim', lastAt: daysAgo(30), days: 30, orders: 2, spent: 1200, products: ['Kathgolap'] });
  assert.equal(due[1].name, 'Rina'); // the latest name given
  assert.deepEqual(due[1].products, ['Musk']);
});

test('bundle ideas: bought together first, then the same buyers, then best sellers with slow stock; no product more than twice', () => {
  assert.equal(pairKey('b', 'a'), 'a|b');
  assert.equal(pairCounts([['a', 'b', 'a'], ['b', 'a'], ['a', 'c']]).get('a|b'), 2);
  const allowed = new Set(['a', 'b', 'c', 'd', 's1', 's2']);
  const pairs = bundlePairs({
    orders: [['a', 'b'], ['a', 'b'], ['c', 'd']],
    customers: [['a', 'c'], ['a', 'c'], ['b', 'c'], ['b', 'c'], ['x', 'a'], ['x', 'a']],
    bestSellers: ['a', 'c', 'd'],
    slow: ['s1', 's2'],
    allowed,
    hidden: new Set(),
  });
  // a and c are already in two bundles, so both slow products go with the next best seller, d;
  // x is not on sale, and c|d was bought together only once
  assert.deepEqual(pairs.map((p) => `${p.a}|${p.b}:${p.reason}`), ['a|b:TOGETHER', 'a|c:SAME_BUYER', 'b|c:SAME_BUYER', 'd|s1:MOVE_SLOW', 'd|s2:MOVE_SLOW']);
  const hidden = bundlePairs({ orders: [['a', 'b'], ['a', 'b']], customers: [], bestSellers: [], slow: [], allowed, hidden: new Set(['a|b']) });
  assert.equal(hidden.length, 0);
});

test('bundle price: retail sizes only, less the percent, rounded down to ten; margin only with every cost known', () => {
  const sizes = [
    { id: '1', size: 3, unit: 'ML', price: 250, isDefault: false, unitCost: 90 },
    { id: '2', size: 6, unit: 'ML', price: 450, isDefault: true, unitCost: 160 },
    { id: '3', size: 100, unit: 'ML', price: 5000, isDefault: false, unitCost: 2000 },
  ];
  assert.equal(bundleSize(sizes)?.id, '2');
  assert.equal(bundleSize(sizes.map((s) => ({ ...s, isDefault: false })))?.id, '1');
  assert.equal(bundleSize([sizes[2]]), null);
  assert.equal(bundleSize([{ ...sizes[0], unit: 'package', size: 1 }]), null); // sets and combos are not bundled again
  assert.deepEqual(bundleOffer([{ price: 450, unitCost: 160 }, { price: 250, unitCost: 90 }], 10), { full: 700, price: 630, saving: 70, cost: 250, margin: 380 });
  assert.deepEqual(bundleOffer([{ price: 455, unitCost: null }, { price: 250, unitCost: 90 }], 10), { full: 705, price: 630, saving: 75, cost: null, margin: null });
});
