// AI worker: its key, and the checks every Page post passes before it can be published (no network, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiKeyMatches,
  briefingPayload,
  dhakaYmd,
  hashAiKey,
  imageProblem,
  linkProblem,
  postProblems,
  priceProblem,
  ymdMinus,
} from '../src/modules/Ai/ai.pure';

test('the worker key is checked against its stored hash only', () => {
  const key = 'test-key-not-real';
  const stored = hashAiKey(key);
  assert.equal(aiKeyMatches(key, stored), true);
  assert.equal(aiKeyMatches(key, stored.toUpperCase()), true);
  assert.equal(aiKeyMatches('wrong', stored), false);
  assert.equal(aiKeyMatches(undefined, stored), false);
  assert.equal(aiKeyMatches(key, undefined), false); // not configured: always refused
  assert.equal(aiKeyMatches(key, 'not-a-hash'), false);
});

test('no Page post states a price', () => {
  for (const text of ['6 ml ৳480', '480 tk', 'BDT 480', '৪৮০ টাকা', 'Price: 480', 'মাত্র ৪৮০', '20% off today', 'Eid discount', '$5']) {
    assert.ok(priceProblem(text), text);
  }
  for (const text of ['6 ml and 12 ml', 'Order Now: https://khushbuwaala.com/products/ruh-khus-4000', '100% natural', 'Ruh Khus 4000']) {
    assert.equal(priceProblem(text), null, text);
  }
});

test('links point only to the shop', () => {
  assert.equal(linkProblem('Order: https://khushbuwaala.com/products/x'), null);
  assert.equal(linkProblem('https://www.khushbuwaala.com/'), null);
  assert.ok(linkProblem('https://wa.me/8801700000000'));
  assert.ok(linkProblem('see https://khushbuwaala.com.evil.io/x'));
});

test('the picture must be on the shop\'s own Cloudinary', () => {
  const ok = 'https://res.cloudinary.com/shop/image/upload/f_jpg/v1/a.webp';
  assert.equal(imageProblem(ok, 'shop'), null);
  assert.ok(imageProblem(ok, 'other'));
  assert.ok(imageProblem('http://res.cloudinary.com/shop/a.jpg', 'shop'));
  assert.ok(imageProblem('https://example.com/a.jpg', 'shop'));
  assert.ok(imageProblem(null, 'shop'));
  assert.deepEqual(postProblems('Meet RUH KHUS.\nhttps://khushbuwaala.com/products/ruh-khus', ok, 'shop'), []);
  assert.equal(postProblems('', null, 'shop').length, 2);
});

test('a briefing from the worker is checked and bounded', () => {
  const good = {
    day: '2026-12-04',
    dataDay: '2026-12-03',
    headline: 'Sales up',
    summary: 'Short summary.',
    decisions: [{ title: 'Keep the campaign running' }],
    tasks: [{ title: 'Restock Kathgolap', area: 'stock', priority: 1 }],
    pagePost: { product: 'Ruh Khus', caption: 'Meet RUH KHUS', imageUrl: 'https://res.cloudinary.com/shop/a.jpg' },
  };
  const p = briefingPayload.parse(good);
  assert.equal(p.tasks[0].detail, '');
  assert.equal(p.pagePost?.heldReason, null);
  assert.equal(briefingPayload.safeParse({ ...good, day: '4 Dec' }).success, false);
  assert.equal(briefingPayload.safeParse({ ...good, tasks: Array(11).fill(good.tasks[0]) }).success, false);
  assert.equal(briefingPayload.safeParse({ ...good, tasks: [{ title: 'x', area: 'hacking' }] }).success, false);
  assert.equal(briefingPayload.parse({ ...good, pagePost: null }).pagePost, null);
});

test('Dhaka days', () => {
  assert.equal(dhakaYmd(new Date('2026-12-03T18:30:00Z')), '2026-12-04'); // 00:30 in Dhaka
  assert.equal(ymdMinus('2026-12-01', 1), '2026-11-30');
  assert.equal(ymdMinus('2026-03-01', 29), '2026-01-31');
});
