import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY, accountKeyOf, ageGroupOf, cleanTags, isVip, orderKey, parseBirthday, stageOf, statsOf, type OrderForProfile,
} from '../src/modules/Customer/customer.pure';

const NOW = new Date('2026-12-19T06:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const s = (orders: number, lastDays: number | null, spent12m = 0, openOrders = 0) => ({ orders, openOrders, spent12m, lastOrderAt: lastDays === null ? null : ago(lastDays) });

test('stages follow the owner\'s rules (2026-12-19)', () => {
  assert.equal(stageOf(s(0, null), false, NOW), 'NO_ORDER');
  assert.equal(stageOf(s(0, null, 0, 1), false, NOW), 'FIRST_ORDER_ON_WAY');
  assert.equal(stageOf(s(1, 10), false, NOW), 'FIRST_TIME');
  assert.equal(stageOf(s(1, 120), false, NOW), 'FIRST_TIME'); // 120 days of first-order care
  assert.equal(stageOf(s(1, 121), false, NOW), 'LAPSED'); // straight to lapsed, never cooling
  assert.equal(stageOf(s(2, 30), false, NOW), 'RETURNING');
  assert.equal(stageOf(s(3, 60), false, NOW), 'RETURNING');
  assert.equal(stageOf(s(3, 61), false, NOW), 'COOLING');
  assert.equal(stageOf(s(3, 120), false, NOW), 'COOLING');
  assert.equal(stageOf(s(3, 121), false, NOW), 'LAPSED');
  assert.equal(stageOf(s(4, 5), false, NOW), 'REGULAR');
  assert.equal(stageOf(s(2, 5, 5000), false, NOW), 'REGULAR');
  assert.equal(stageOf(s(2, 5, 15000), false, NOW), 'VIP');
  assert.equal(stageOf(s(1, 5, 15000), false, NOW), 'VIP'); // one big order
  assert.equal(stageOf(s(2, 5), true, NOW), 'VIP'); // marked by staff
  assert.equal(stageOf(s(5, 90, 20000), false, NOW), 'COOLING'); // a quiet VIP cools like anyone...
  assert.equal(isVip({ spent12m: 20000 }, false), true); // ...but keeps the VIP badge
});

test('an order belongs to the number typed on it, else its account', () => {
  const owner = new Map([['8801711111111', '8801722222222']]); // 0171… was merged into 0172…
  const acct = new Map([['u1', '8801733333333'], ['u2', 'u:u2']]);
  assert.equal(orderKey({ shipping: { phone: '01811-111111' }, phone: null, customerId: 'u1' }, owner, acct), '8801811111111');
  assert.equal(orderKey({ shipping: null, phone: '+8801711111111', customerId: null }, owner, acct), '8801722222222');
  assert.equal(orderKey({ shipping: { phone: '123' }, phone: '', customerId: 'u1' }, owner, acct), '8801733333333');
  assert.equal(orderKey({ shipping: {}, phone: null, customerId: 'u2' }, owner, acct), 'u:u2');
  assert.equal(orderKey({ shipping: {}, phone: null, customerId: null }, owner, acct), null);
  assert.equal(accountKeyOf({ id: 'u9', phone: '01911111111' }, new Map()), '8801911111111');
  assert.equal(accountKeyOf({ id: 'u9', phone: null }, new Map(), new Map([['u9', '8801911111111']])), '8801911111111');
  assert.equal(accountKeyOf({ id: 'u9', phone: null }, new Map()), 'u:u9');
});

test('stats: only delivered/completed orders count as bought; favourites and sizes', () => {
  const o = (id: string, status: string, d: number, amount: number, lines: unknown[], extra: Partial<OrderForProfile> = {}): OrderForProfile =>
    ({ id, status, amount, orderTime: ago(d), orderSource: 'WEBSITE', cartItems: lines, shipping: { name: `Name ${id}`, district: 'Dhaka' }, ...extra });
  const st = statsOf(
    [
      o('a', 'DELIVERED', 400, 1000, [{ productId: 'p1', size: 6, unit: 'ml', quantity: 2 }]),
      o('b', 'COMPLETED', 10, 900.4, [{ productId: 'p2', size: 3, quantity: 1 }, { productId: 'p1', size: 6, unit: 'ml', quantity: 1 }], { orderSource: 'SHOWROOM' }),
      o('c', 'CANCELED', 5, 700, [{ productId: 'p3', quantity: 1 }]),
      o('d', 'PENDING', 1, 500, []),
    ],
    [{ id: 'u1', name: '  Rahim  ', email: 'R@Mail.com', createdAt: ago(500) }],
    (id) => ({ p1: 'Oud', p2: 'Rose' } as Record<string, string>)[id],
    NOW,
  );
  assert.equal(st.orders, 2);
  assert.equal(st.spent, 1900);
  assert.equal(st.orders12m, 1);
  assert.equal(st.spent12m, 900);
  assert.equal(st.openOrders, 1);
  assert.equal(st.canceled, 1);
  assert.equal(st.name, 'Rahim'); // the account's name wins
  assert.equal(st.email, 'r@mail.com');
  assert.equal(st.lastOrderAt?.getTime(), ago(10).getTime());
  assert.equal(st.firstOrderAt?.getTime(), ago(400).getTime());
  assert.equal(st.lastActivityAt?.getTime(), ago(1).getTime());
  assert.deepEqual(st.channels, ['SHOWROOM', 'WEBSITE']);
  assert.deepEqual(st.favourites[0], { productId: 'p1', name: 'Oud', count: 3 });
  assert.deepEqual(st.sizes[0], { size: '6 ml', count: 3 });
  assert.deepEqual(st.orderIds, ['d', 'c', 'b', 'a']);
  assert.deepEqual(st.productIds, ['p1', 'p2']); // the cancelled order's product is not "bought"
});

test('birthday, age group and tags', () => {
  assert.equal(parseBirthday('1995-02-30', NOW), 'invalid');
  assert.equal(parseBirthday('2030-01-01', NOW), 'invalid');
  assert.equal(parseBirthday('', NOW), null);
  const b = parseBirthday('1996-12-20', NOW);
  assert.ok(b instanceof Date);
  assert.equal(ageGroupOf(b, NOW), '20–29'); // 29, turns 30 tomorrow
  assert.equal(ageGroupOf(new Date('1986-12-19T00:00:00Z'), NOW), '40–49');
  assert.equal(ageGroupOf(null, NOW), null);
  assert.deepEqual(cleanTags([' Gift buyer ', 'gift BUYER', '', 'Prefers   oud']), ['Gift buyer', 'Prefers oud']);
});
