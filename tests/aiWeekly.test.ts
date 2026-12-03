// Weekly boardroom (stage 6): the business week, product margins, repeat buyers, returns by district, and what the
// worker may send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  districtReturns,
  lastWeek,
  marginRows,
  mergeMoves,
  movePatch,
  normDistrict,
  repeatStats,
  weeklyPayload,
  type CostRow,
} from '../src/modules/Ai/ai.weekly.pure';

test('the business week runs Saturday to Friday and is always a finished one', () => {
  // 2026-12-05 is a Saturday: the week that ended yesterday
  assert.deepEqual(lastWeek('2026-12-05'), { weekStart: '2026-11-28', weekEnd: '2026-12-04' });
  // on the Friday itself the week is not over yet
  assert.deepEqual(lastWeek('2026-12-04'), { weekStart: '2026-11-21', weekEnd: '2026-11-27' });
  assert.deepEqual(lastWeek('2026-12-10'), { weekStart: '2026-11-28', weekEnd: '2026-12-04' });
});

test('margins per product and combo, biggest sales first, with last week\'s units', () => {
  const row = (productId: string | null, comboId: string | null, quantity: number, rev: number, cost: number, missing = false): CostRow => ({
    productId,
    comboId,
    quantity,
    totalRevenue: rev,
    totalCost: cost,
    profit: rev - cost,
    costMissing: missing,
  });
  const names = new Map([
    ['p1', 'Kathgolap'],
    ['p2', 'Oud'],
    ['c1', 'Duo'],
  ]);
  const rows = marginRows(
    [row('p1', null, 2, 1000, 400), row('p1', null, 1, 500, 200), row('p2', null, 1, 800, 700, true), row('p2', 'c1', 1, 550, 300), row(null, null, 9, 9, 9)],
    names,
    [row('p1', null, 4, 2000, 800)],
  );
  assert.deepEqual(
    rows.map((r) => [r.kind, r.name, r.units, r.sales, r.profit, r.marginPercent, r.costMissing, r.unitsWeekBefore]),
    [
      ['PRODUCT', 'Kathgolap', 3, 1500, 900, 60, 0, 4],
      ['PRODUCT', 'Oud', 1, 800, 100, 12.5, 1, 0],
      ['COMBO', 'Duo', 1, 550, 250, 45.5, 0, 0],
    ],
  );
});

test('returning buyers are told apart by mobile number; cancelled orders do not count', () => {
  const at = (d: string) => new Date(`${d}T10:00:00.000Z`);
  const o = (phone: string | null, d: string, status = 'DELIVERED') => ({ phone, shipping: null, billing: null, orderTime: at(d), status });
  const from = new Date('2026-11-27T18:00:00.000Z');
  const to = new Date('2026-12-04T17:59:59.999Z');
  const r = repeatStats(
    [
      o('01712345678', '2026-10-01'), // earlier order: this buyer returns
      o('+8801712345678', '2026-11-30'),
      o('01812345678', '2026-11-29'), // first time
      o('01812345678', '2026-12-01'), // same buyer twice in the week: still new
      o('01912345678', '2026-09-01', 'CANCELED'), // a cancelled earlier order does not make a returning buyer
      o('01912345678', '2026-12-02'),
      o('01612345678', '2026-12-03', 'RETURNED'), // not counted at all
      o(null, '2026-12-03'),
    ],
    from,
    to,
  );
  assert.deepEqual(r, { buyers: 3, returning: 1, new: 2, returningPercent: 33.3, ordersWithoutMobile: 1 });
});

test('district names are tidied and small districts folded together', () => {
  assert.equal(normDistrict(' dhaka  City '), 'Dhaka');
  assert.equal(normDistrict('CHATTOGRAM district'), 'Chattogram');
  assert.equal(normDistrict(''), 'Not given');
  const o = (district: string, status: string) => ({ status, shipping: { district } });
  const r = districtReturns([
    o('Dhaka', 'DELIVERED'),
    o('dhaka city', 'DELIVERED'),
    o('Dhaka', 'RETURNED'),
    o('Dhaka', 'SHIPPED'),
    o('Sylhet', 'RETURNED'),
    o('Khulna', 'DELIVERED'),
  ]);
  assert.deepEqual(r.rows[0], { district: 'Dhaka', shipped: 4, delivered: 2, returned: 1, open: 1, returnPercent: 33.3 });
  assert.deepEqual(r.rows[1], { district: 'Other districts', shipped: 2, delivered: 1, returned: 1, open: 0, returnPercent: 50 });
  assert.deepEqual(r.total, { district: 'All districts', shipped: 6, delivered: 3, returned: 2, open: 1, returnPercent: 40 });
});

test('the worker\'s review is checked: a Friday week end, bounded text, at most five moves', () => {
  const ok = {
    weekStart: '2026-11-28',
    weekEnd: '2026-12-04',
    headline: 'A steady week',
    summary: 'Sales held.',
    sections: [{ key: 'sales', text: 'Sales held.' }],
    scorecard: [{ subject: 'Lower the ad budget', kind: 'ACTION', verdict: 'TOO_EARLY', note: '' }],
    moves: [{ title: 'Restock Kathgolap', area: 'stock' }],
  };
  const p = weeklyPayload.safeParse(ok);
  assert.ok(p.success);
  assert.equal(p.data.moves[0].actionKey, null);
  assert.equal(weeklyPayload.safeParse({ ...ok, weekEnd: '2026-12-05', weekStart: '2026-11-29' }).success, false);
  assert.equal(weeklyPayload.safeParse({ ...ok, weekStart: '2026-11-27' }).success, false);
  assert.equal(weeklyPayload.safeParse({ ...ok, moves: Array(6).fill(ok.moves[0]) }).success, false);
  assert.equal(weeklyPayload.safeParse({ ...ok, sections: [{ key: 'gossip', text: 'x' }] }).success, false);
  assert.equal(movePatch.safeParse({ status: 'DONE', note: 'ordered 2 litres' }).success, true);
  assert.equal(movePatch.safeParse({ status: 'DONE', extra: 1 }).success, false);
});

test('a re-run keeps what someone already did with a move of the same title', () => {
  const fresh = [
    { title: 'Restock Kathgolap!', why: '', metric: '', expect: '', area: 'stock' as const, actionKey: null },
    { title: 'Call the unbooked orders', why: '', metric: '', expect: '', area: 'sales' as const, actionKey: null },
  ];
  const old = [{ title: 'restock kathgolap', status: 'DONE', note: '2 litres', doneAt: '2026-12-05T08:00:00.000Z', doneByName: 'Niaj' }];
  const m = mergeMoves(fresh, old);
  assert.equal(m[0].status, 'DONE');
  assert.equal(m[0].note, '2 litres');
  assert.equal(m[0].title, 'Restock Kathgolap!');
  assert.equal(m[1].status, 'OPEN');
  assert.equal(mergeMoves(fresh, null)[0].status, 'OPEN');
});
