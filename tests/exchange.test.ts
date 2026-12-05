// Exchange rules: pure, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asExchangeItems,
  daysSince,
  exchangeCostRows,
  exchangeCreditOf,
  exchangedQty,
  policyWarnings,
  saleTotalWithExchange,
  unitCreditOf,
  type ExchangeItem,
} from '../src/modules/Sales/exchange.pure';

test('credit is what the customer paid for the item, without delivery', () => {
  // Kathgolap 12 ml at 990, no order discount
  assert.equal(unitCreditOf(990, 990, 0), 990);
  // order discount shared by the lines: 100 off a 2000 bill = 5% off each line
  assert.equal(unitCreditOf(1000, 2000, 100), 950);
  assert.equal(unitCreditOf(500, 0, 0), 500);
  assert.equal(unitCreditOf(500, 500, 900), 0); // discount larger than the bill
  assert.equal(unitCreditOf(-5, 100, 0), 0);
});

test('days since delivery', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  assert.equal(daysSince('2026-12-01T10:00:00Z', now), 4);
  assert.equal(daysSince('2026-12-05T11:00:00Z', now), 0); // never below zero
  assert.equal(daysSince(null, now), null);
  assert.equal(daysSince('not a date', now), null);
});

test('policy gives warnings only', () => {
  assert.deepEqual(policyWarnings({ days: 7, daysFrom: 'delivered', discounted: false }), []);
  assert.match(policyWarnings({ days: 8, daysFrom: 'delivered', discounted: false })[0], /Delivered 8 days ago/);
  assert.match(policyWarnings({ days: 20, daysFrom: 'ordered', discounted: false })[0], /Ordered 20 days ago/);
  const both = policyWarnings({ days: 30, daysFrom: 'delivered', discounted: true });
  assert.equal(both.length, 2);
  assert.match(both[1], /discount/);
  assert.deepEqual(policyWarnings({ days: null, daysFrom: 'ordered', discounted: false }), []);
});

test('sale total takes the credit off; it can go below zero', () => {
  // new item 1500, credit 990, delivery 60: customer pays 570
  assert.equal(saleTotalWithExchange({ subtotal: 1500, discount: 0, credit: 990, shipping: 60 }), 570);
  // new item cheaper than the credit: the shop gives 200 back (delivery still paid)
  assert.equal(saleTotalWithExchange({ subtotal: 850, discount: 0, credit: 990, shipping: 60 }), -80);
  assert.equal(exchangeCreditOf([{ unitCredit: 990, quantity: 1 }, { unitCredit: 300, quantity: 2 }]), 1590);
});

test('each old line can be exchanged once per unit', () => {
  const out = [
    { lineId: 'a', quantity: 1, toOrderId: 'x', toInvoice: '1', at: '' },
    { lineId: 'b', quantity: 2, toOrderId: 'y', toInvoice: '2', at: '' },
    { lineId: 'a', quantity: 1, toOrderId: 'z', toInvoice: '3', at: '' },
  ];
  assert.equal(exchangedQty(out, 'a'), 2);
  assert.equal(exchangedQty(out, 'c'), 0);
});

test('negative cost rows reverse the returned item profit', () => {
  const item: ExchangeItem = {
    fromOrderId: 'o1', fromInvoice: '155000', fromLineId: 'l1', productId: 'p1', variantId: 'v1', name: 'Kathgolap',
    size: 12, unit: 'ML', quantity: 1, unitCredit: 990, unitCost: 400, costMissing: false, days: 10, daysFrom: 'delivered', outsidePolicy: [],
  };
  const [row] = exchangeCostRows('new', [item]);
  assert.equal(row.quantity, -1);
  assert.equal(row.totalRevenue, -990);
  assert.equal(row.totalCost, -400);
  assert.equal(row.profit, -590);
  assert.equal(row.cartItemId, null);
  assert.deepEqual(asExchangeItems({ items: [item] }), [item]);
  assert.deepEqual(asExchangeItems(null), []);
});
