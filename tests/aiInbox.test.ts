// AI inbox (stage 5): the waiting queue, Meta's 24-hour window, what the drafting model sees, and the checks before a send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INBOX_LIMITS,
  catalogText,
  cleanInbox,
  conversationIdOk,
  draftState,
  inboxDailyUsd,
  maskNames,
  parseDraft,
  queueCounts,
  queueItem,
  replyInput,
  replyProblems,
  sortQueue,
  tagsFor,
  transcriptFor,
  type GraphConversation,
} from '../src/modules/Ai/ai.inbox.pure';

const PAGE = '111';
const IG = '222';
const own = new Set([PAGE, IG]);
const now = new Date('2026-12-04T10:00:00Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString().replace('.000Z', '+0000');

const conv = (id: string, msgs: [string, number, string?][], extra: Partial<GraphConversation> = {}): GraphConversation => ({
  id,
  participants: { data: [{ id: 'c-' + id, name: 'Rahim' }, { id: PAGE, name: 'Khushbuwaala' }] },
  messages: { data: msgs.map(([from, minutes, text], i) => ({ id: `${id}-m${i}`, created_time: ago(minutes), from: { id: from }, message: text ?? '' })) },
  ...extra,
});

test('a chat waits when the customer wrote last, is missed after 24 hours, and is answered when the shop wrote last', () => {
  const waiting = queueItem(conv('t_1', [['c-t_1', 90, 'Kathgolap er dam koto?'], ['c-t_1', 95, 'hi'], [PAGE, 300, 'Hello']]), 'messenger', own, now);
  assert.equal(waiting?.state, 'WAITING');
  assert.equal(waiting?.customer, 'Rahim');
  assert.equal(waiting?.waitingMinutes, 90);
  assert.equal(waiting?.windowLeftMinutes, 24 * 60 - 90);
  assert.deepEqual(waiting?.tags, ['PRICE']);

  const missed = queueItem(conv('t_2', [['c-t_2', 25 * 60, 'অর্ডার করতে চাই']]), 'messenger', own, now);
  assert.equal(missed?.state, 'MISSED');
  assert.equal(missed?.windowLeftMinutes, 0);
  assert.deepEqual(missed?.tags, ['ORDER']);

  // the shop wrote last: answered; the window still counts from the customer's message
  const answered = queueItem(conv('t_3', [[PAGE, 10, 'Thanks!'], ['c-t_3', 30, 'price?']]), 'messenger', own, now);
  assert.equal(answered?.state, 'ANSWERED');
  assert.equal(answered?.waitingMinutes, null);
  assert.equal(answered?.windowLeftMinutes, 24 * 60 - 30);
  assert.deepEqual(answered?.tags, []); // only messages the shop has not answered are tagged

  // an Instagram message from the shop's own Instagram account counts as the shop
  const ig = queueItem(conv('aWd1', [[IG, 5, 'Sure']], { participants: { data: [{ id: 'x', username: 'buyer' }, { id: IG }] } }), 'instagram', own, now);
  assert.equal(ig?.state, 'ANSWERED');
  assert.equal(ig?.customer, '@buyer');

  // a photo with no words is still a message
  const photo = queueItem({ id: 't_4', messages: { data: [{ id: 'm', created_time: ago(3), from: { id: 'c' }, attachments: { data: [{ mime_type: 'image/jpeg' }] } }] } }, 'messenger', own, now);
  assert.equal(photo?.preview, '[photo]');
  assert.equal(queueItem({ id: 't_5', messages: { data: [] } }, 'messenger', own, now), null);
});

test('the queue puts the chat whose window closes soonest first, then missed, then answered', () => {
  const items = [
    queueItem(conv('a', [[PAGE, 1, 'ok']]), 'messenger', own, now),
    queueItem(conv('b', [['c-b', 30, 'hello']]), 'messenger', own, now),
    queueItem(conv('c', [['c-c', 26 * 60, 'hello']]), 'messenger', own, now),
    queueItem(conv('d', [['c-d', 22 * 60, 'stock ache?']]), 'instagram', own, now),
  ].filter((x) => x !== null);
  assert.deepEqual(sortQueue(items).map((i) => i.id), ['d', 'b', 'c', 'a']);
  assert.deepEqual(queueCounts(items), { waiting: 2, waitingOverAnHour: 1, closingSoon: 1, missed: 1 });
});

test('tags read English, Bangla and Banglish', () => {
  assert.deepEqual(tagsFor(['paikari rate koto?']), ['PRICE', 'WHOLESALE']);
  assert.deepEqual(tagsFor(['পণ্যটা ভাঙা এসেছে, ফেরত দিতে চাই']), ['COMPLAINT']);
  assert.deepEqual(tagsFor(['kobe pabo?']), ['DELIVERY']);
  assert.deepEqual(tagsFor(['Hello']), []);
});

test('the model sees "Customer" and "Shop", oldest first, with phone numbers and emails masked and long messages cut', () => {
  const thread = [
    { id: '3', at: ago(1), fromCustomer: true, text: 'my number 01712345678, mail me at a.b@gmail.com', attachments: [] },
    { id: '2', at: ago(2), fromCustomer: false, text: 'Call us on 01800000000', attachments: [] },
    { id: '1', at: ago(3), fromCustomer: true, text: 'x'.repeat(700), attachments: ['photo'] },
  ];
  const t = transcriptFor(thread);
  const lines = t.split('\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[0].startsWith('Customer: xxx'));
  assert.ok(lines[0].endsWith('… [sent a photo]'));
  assert.equal(lines[0].length, 'Customer: '.length + INBOX_LIMITS.messageChars + 1 + ' [sent a photo]'.length);
  assert.equal(lines[1], 'Shop: Call us on 01800000000'); // the shop's own words are not masked
  assert.equal(lines[2], 'Customer: my number [phone number], mail me at [email]');
  assert.ok(!t.includes('Rahim'));
  assert.equal(transcriptFor(thread, [], 1), 'Customer: my number [phone number], mail me at [email]');
});

test("the customer's name is masked in everyone's words, whole words only", () => {
  const thread = [
    { id: '2', at: ago(1), fromCustomer: true, text: 'ami yasin, 2 ta nibo', attachments: [] },
    { id: '1', at: ago(2), fromCustomer: false, text: 'Hi Yasin Arafat bhai! Yasinbhai, welcome', attachments: [] },
  ];
  assert.equal(transcriptFor(thread, ['Yasin Arafat']), 'Shop: Hi [name] bhai! Yasinbhai, welcome\nCustomer: ami [name], 2 ta nibo');
  assert.equal(maskNames('thanks @rumi_88 and Rumi', ['@rumi_88']), 'thanks @[name] and [name]');
  assert.equal(maskNames('Al Oud', ['Al']), 'Al Oud'); // parts shorter than 3 letters stay
});

test('a draft splits into the reply and a note for the shop', () => {
  assert.deepEqual(parseDraft('জি, ৬ মিলি ৳২৮০।'), { reply: 'জি, ৬ মিলি ৳২৮০।', note: null });
  assert.deepEqual(parseDraft('Sorry to hear that. Could you share the order number?\n\nNOTE: complaint about a broken bottle'), {
    reply: 'Sorry to hear that. Could you share the order number?',
    note: 'complaint about a broken bottle',
  });
  assert.deepEqual(parseDraft('Hi!\nnote: '), { reply: 'Hi!', note: null });
});

test('the price list has one line per product with sizes in order, then the combos', () => {
  const text = catalogText(
    [
      { name: 'Oud', variants: [{ size: 6, unit: 'ML', price: 499.6 }, { size: 3, unit: 'ML', price: 260 }] },
      { name: 'Box', variants: [{ size: 1, unit: 'PACKAGE', price: 900 }] },
      { name: 'Empty', variants: [] },
    ],
    [{ name: 'Duo', price: 550, items: [{ product: 'Oud', size: 3, unit: 'ML', quantity: 2 }, { product: 'Musk', size: 3, unit: 'ML', quantity: 1 }] }],
  );
  assert.equal(text, '- Box: 1 pack ৳900\n- Oud: 3 ml ৳260, 6 ml ৳500\n- Duo (combo): ৳550, has 2 x Oud 3 ml + Musk 3 ml');
});

test('Instagram photos, shared posts and messages Meta cannot show are named, not left blank', () => {
  const msg = (extra: object) => ({ id: 'm', created_time: ago(1), from: { id: 'c' }, ...extra });
  const one = (extra: object) => queueItem({ id: 'aWd2', messages: { data: [msg(extra)] } }, 'instagram', own, now)?.preview;
  assert.equal(one({ attachments: { data: [{ image_data: { url: 'x' } }] } }), '[photo]');
  assert.equal(one({ shares: { data: [{}] } }), '[shared post]');
  assert.equal(one({ is_unsupported: true }), '[message Meta cannot show here]');
  assert.equal(one({ message: 'hi', attachments: { data: [{ mime_type: 'audio/mpeg' }] } }), 'hi');
});

test('settings: sending is off unless switched on; facts stay short', () => {
  assert.equal(cleanInbox(null).sendEnabled, false);
  assert.equal(cleanInbox({ sendEnabled: 'yes' }).sendEnabled, false);
  assert.equal(cleanInbox({ sendEnabled: true, facts: 'x'.repeat(5000) }).facts.length, INBOX_LIMITS.factsMax);
  assert.deepEqual([undefined, '0', '50', '2'].map(inboxDailyUsd), [1, 1, 1, 2]);
});

test('a reply is sent only inside the 24-hour window, within the length limit and with no links to other sites', () => {
  const ctx = { windowLeftMinutes: 120, shopHosts: ['khushbuwaala.com'] };
  assert.deepEqual(replyProblems('See https://www.khushbuwaala.com/products/oud.', ctx), []);
  assert.deepEqual(replyProblems('See https://shop.khushbuwaala.com/x', ctx), []);
  assert.match(replyProblems('Try www.other-shop.com', ctx)[0], /another website \(other-shop\.com\)/);
  assert.match(replyProblems('Hello', { ...ctx, windowLeftMinutes: 0 })[0], /24 hours/);
  assert.match(replyProblems('Hello', { ...ctx, windowLeftMinutes: null })[0], /24 hours/);
  assert.equal(replyInput.safeParse({ platform: 'messenger', text: 'Hi' }).success, true);
  assert.equal(replyInput.safeParse({ platform: 'whatsapp', text: 'Hi' }).success, false);
  assert.equal(replyInput.safeParse({ platform: 'messenger', text: 'x'.repeat(1001) }).success, false);
  assert.equal(replyInput.safeParse({ platform: 'messenger', text: 'Hi', to: '123' }).success, false);
  assert.equal(conversationIdOk('t_2829291'), true);
  assert.equal(conversationIdOk('aWdfZAG06MTpJR01lc3NhZA=='), true);
  assert.equal(conversationIdOk('../me/messages'), false);
});

test('a draft is current until the customer writes again, and hidden once the shop has answered', () => {
  const draftAt = new Date(now.getTime() - 10 * 60_000);
  const m = (id: string, minutes: number, fromCustomer: boolean) => ({ id, at: ago(minutes), fromCustomer, text: 'x', attachments: [] });
  assert.equal(draftState(draftAt, [m('1', 20, true)]), 'CURRENT');
  assert.equal(draftState(draftAt, [m('2', 5, true), m('1', 20, true)]), 'STALE');
  assert.equal(draftState(draftAt, [m('2', 5, false), m('1', 20, true)]), 'ANSWERED');
  assert.equal(draftState(draftAt, [m('3', 2, true), m('2', 5, false), m('1', 20, true)]), 'ANSWERED');
});
