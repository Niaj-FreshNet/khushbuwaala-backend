// Order and sale lists: search, filters, counts, sorting, pages and profit. Pure, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { districtOf, filterRows, matchesSearch, pageOf, sortRows, type ListRow } from '../src/modules/Order/orderList.pure';
import { orderProfitOf } from '../src/modules/Finance/finance.service';

// as the shop saves it: the contact is only in the delivery address
const website: ListRow = {
  invoice: '155001', status: 'PENDING', isPaid: false, method: 'cashOnDelivery', amount: 900, orderTime: '2026-12-02T10:00:00Z',
  name: null, phone: null,
  shipping: { name: 'Md. Rahim Uddin', phone: '01711222333', address: 'House 4, Agrabad', district: 'Chittagong' },
  orderItems: [{ productId: 'p1' }],
};
const account: ListRow = { invoice: '155002', status: 'DELIVERED', isPaid: true, method: 'online', amount: 300, orderTime: '2026-12-05T10:00:00Z', customer: { name: 'Salma Akter', phone: '+880 1811-444555' }, shipping: { address: 'Mirpur 10' } };
const manual: ListRow = { invoice: '155003', status: 'DELIVERED', isPaid: true, method: 'cash', amount: 1500, orderTime: '2026-12-03T10:00:00Z', name: 'করিম', phone: '019 1200 0000', productIds: ['p1'], orderItems: [] };
const rows = [website, account, manual];
const found = (q: string) => rows.filter((r) => matchesSearch(r, q)).map((r) => r.invoice);

test('search finds the name and phone wherever the order keeps them', () => {
  assert.deepEqual(found('rahim'), ['155001']);
  assert.deepEqual(found('uddin rahim'), ['155001']);
  assert.deepEqual(found('SALMA'), ['155002']);
  assert.deepEqual(found('করিম'), ['155003']);
  assert.deepEqual(found('#155002'), ['155002']);
  assert.deepEqual(found('rahim agrabad'), ['155001']);
  assert.deepEqual(found('rahim mirpur'), []);
});

test('search takes a phone in any format', () => {
  for (const q of ['01711222333', '1711222333', '+8801711222333', '+880 1711-222333', '8801711222333', '01711 222 333', '০১৭১১২২২৩৩৩', '222333', 'rahim 01711'])
    assert.deepEqual(found(q), ['155001'], q);
  assert.deepEqual(found('01811444555'), ['155002']);
  assert.deepEqual(found('01912000000'), ['155003']);
  assert.deepEqual(found('01999999999'), []);
});

test('districts use one spelling and fall back to the address', () => {
  assert.equal(districtOf(website), 'Chattogram');
  assert.equal(districtOf(account), 'Dhaka');
  assert.equal(districtOf(manual), null);
  const by = (district: string) => filterRows(rows, { district }).rows.map((r) => r.invoice);
  assert.deepEqual(by('Chattogram'), ['155001']);
  assert.deepEqual(by('Chattogram,Dhaka'), ['155001', '155002']);
  assert.deepEqual(by('OUTSIDE_DHAKA'), ['155001']);
  assert.deepEqual(by('NONE'), ['155003']);
});

test('filters work together, and counts ignore only their own filter', () => {
  const r = filterRows(rows, { status: 'DELIVERED', payment: 'PAID' });
  assert.deepEqual(r.rows.map((x) => x.invoice), ['155002', '155003']);
  assert.deepEqual(filterRows(rows, { status: 'PENDING' }).counts.status, { PENDING: 1, DELIVERED: 2 });
  assert.deepEqual(filterRows(rows, { district: 'Dhaka' }).counts.district.length, 3);
  assert.equal(filterRows(rows, { productId: 'p1' }).rows.length, 2);
  assert.equal(filterRows(rows, { method: 'ALL', status: 'ALL' }).rows.length, 3);
});

test('sorting covers the whole list and unknown fields fall back to newest first', () => {
  const ids = (s?: string) => sortRows(rows, s).map((r) => r.invoice);
  assert.deepEqual(ids(), ['155002', '155003', '155001']);
  assert.deepEqual(ids('amount'), ['155002', '155001', '155003']);
  assert.deepEqual(ids('-amount'), ['155003', '155001', '155002']);
  assert.deepEqual(ids('password'), ['155001', '155003', '155002']);
});

test('a page past the end opens the last page', () => {
  assert.deepEqual(pageOf(45, '9', '20'), { total: 45, totalPage: 3, page: 3, limit: 20, skip: 40 });
  assert.deepEqual(pageOf(0, '2', '20'), { total: 0, totalPage: 0, page: 1, limit: 20, skip: 0 });
  assert.equal(pageOf(5, 'x', 'y').limit, 10);
});

test('profit: a whole-order coupon comes off once', () => {
  const base = { status: 'DELIVERED', orderItems: [{ price: 500, quantity: 2 }], shippingCost: 60, discountAmount: 100, orderItemCosts: [{ profit: 400 }] };
  assert.equal(orderProfitOf({ ...base, amount: 960 }), 300); // coupon outside the lines
  assert.equal(orderProfitOf({ ...base, amount: 1060 }), 400); // already inside the line prices
  assert.equal(orderProfitOf({ ...base, amount: 960, status: 'CANCELED' }), 0);
});
