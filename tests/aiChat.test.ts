// AI chat (stage 4): price, limits, phone masking, history, date ranges, product ranking and the proposal mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chatDailyUsd,
  chatModel,
  costUsd,
  historyMessages,
  isProposeTool,
  maskPhones,
  messageInput,
  proposalFromTool,
  rangeProblem,
  rankProducts,
  replyText,
  titleFrom,
} from '../src/modules/Ai/ai.chat.pure';

test('only priced models are used, the daily cap stays in range, and cost counts cache reads and writes', () => {
  assert.equal(chatModel(undefined), 'claude-sonnet-5-5');
  assert.equal(chatModel(' claude-opus-5-5 '), 'claude-opus-5-5');
  assert.equal(chatModel('gpt-x'), 'claude-sonnet-5-5');
  assert.deepEqual([undefined, 'abc', '0', '100', '5'].map(chatDailyUsd), [3, 3, 3, 3, 5]);
  // 1000 in x $2 + 2000 cache write x $2.5 + 10000 cache read x $0.1 + 500 out x $10, per million
  assert.equal(costUsd('claude-sonnet-5-5', { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 10000, output_tokens: 500 }), 0.013);
  assert.equal(costUsd('claude-opus-5-5', { input_tokens: 0, cache_creation_input_tokens: 10000, cache_creation: { ephemeral_1h_input_tokens: 10000 }, output_tokens: 0 }), 0.08, 'kept for an hour: twice the input price');
  assert.equal(costUsd('unknown', { input_tokens: 1_000_000, output_tokens: 0 }), 2);
});

test('a message needs words, stays short and carries nothing else', () => {
  assert.equal(messageInput.safeParse({ text: '  How were sales?  ' }).success, true);
  assert.equal(messageInput.safeParse({ text: '   ' }).success, false);
  assert.equal(messageInput.safeParse({ text: 'x'.repeat(2001) }).success, false);
  assert.equal(messageInput.safeParse({ text: 'hi', chatId: 'abc' }).success, false);
  assert.equal(messageInput.safeParse({ text: 'hi', model: 'claude-opus-5-5' }).success, false);
});

test('phone numbers are masked before the model sees them; ids and invoices are not', () => {
  for (const raw of ['01712345678', '+8801712345678', '8801712345678', '017-1234-5678', '01712 345678'])
    assert.equal(maskPhones(`call ${raw} now`), 'call [phone number] now', raw);
  assert.equal(maskPhones('campaign 120252706203460506'), 'campaign 120252706203460506');
  assert.equal(maskPhones('order #480101 for ৳1,550'), 'order #480101 for ৳1,550');
  assert.equal(maskPhones('02912345678'), '02912345678');
});

test('history: words only, starts with the owner, alternates, and keeps the last messages', () => {
  const rows = [
    { role: 'ASSISTANT', text: 'stray' },
    { role: 'USER', text: 'one' },
    { role: 'ASSISTANT', text: 'two' },
    { role: 'USER', text: 'three 01712345678' },
    { role: 'USER', text: 'four' },
    { role: 'ASSISTANT', text: ' ' },
  ];
  assert.deepEqual(historyMessages(rows), [
    { role: 'user', content: 'one' },
    { role: 'assistant', content: 'two' },
    { role: 'user', content: 'three [phone number]\n\nfour' },
  ]);
  assert.deepEqual(historyMessages(rows, 3), [{ role: 'user', content: 'three [phone number]\n\nfour' }]);
  assert.equal(titleFrom('\n  How did we   do this week compared with the week before, and what changed most?'), 'How did we do this week compared with the week before, and…');
});

test('date ranges: real dates, in order, not in the future, not too long', () => {
  assert.equal(rangeProblem('2026-11-01', '2026-11-30', '2026-12-03'), null);
  assert.match(rangeProblem('2026-11-30', '2026-11-01', '2026-12-03') ?? '', /before/);
  assert.match(rangeProblem('2026-12-05', '2026-12-06', '2026-12-03') ?? '', /after today/);
  assert.match(rangeProblem('2024-01-01', '2026-12-03', '2026-12-03') ?? '', /At most/);
  assert.match(rangeProblem('2026-02-30x', '2026-03-01', '2026-12-03') ?? '', /real dates/);
});

test('products ranked by sales; profit only when every unit had a cost', () => {
  const items = [
    { productId: 'a', comboId: null, quantity: 2, totalRevenue: 900, profit: 500, costMissing: false },
    { productId: 'a', comboId: null, quantity: 1, totalRevenue: 450, profit: 250, costMissing: false },
    { productId: 'b', comboId: null, quantity: 5, totalRevenue: 1000, profit: 100, costMissing: true },
    { productId: null, comboId: 'c', quantity: 1, totalRevenue: 2000, profit: 800, costMissing: false },
    { productId: null, comboId: null, quantity: 9, totalRevenue: 9, profit: 9, costMissing: false },
  ];
  assert.deepEqual(rankProducts(items, 'revenue', 5).map((r) => r.id), ['c', 'a', 'b']);
  assert.deepEqual(rankProducts(items, 'units', 2).map((r) => r.id), ['b', 'a']);
  assert.deepEqual(rankProducts(items, 'profit', 5).map((r) => [r.id, r.profit]), [['c', 800], ['a', 750], ['b', null]]);
  assert.equal(rankProducts(items, 'revenue', 5)[1].marginPercent, 55.6);
});

test('a chat proposal becomes an action of the matching type, marked as coming from the chat', () => {
  assert.equal(isProposeTool('propose_discount'), true);
  assert.equal(isProposeTool('sales_and_profit'), false);
  assert.deepEqual(proposalFromTool('propose_budget_change', { campaignId: '120252706203460506', fromDailyUsd: 5, toDailyUsd: 6, why: 'cost per order fell' }), {
    type: 'ADS_SET_BUDGET',
    payload: { campaignId: '120252706203460506', fromDailyUsd: 5, toDailyUsd: 6 },
    source: 'CHAT',
    why: 'cost per order fell',
    expect: undefined,
  });
  const d = proposalFromTool('propose_discount', { scope: 'PRODUCT', productId: 'p1', code: '', type: 'percentage', value: 10, endDate: '2026-12-10', why: 'slow stock' });
  assert.equal(d.type, 'CREATE_DISCOUNT');
  assert.deepEqual(d.payload, { scope: 'PRODUCT', productId: 'p1', type: 'percentage', value: 10, endDate: '2026-12-10' });
  assert.throws(() => proposalFromTool('propose_ad_status', { level: 'campaign', objectId: '1', to: 'DELETED', why: 'x' }));
  assert.throws(() => proposalFromTool('propose_budget_change', { campaignId: '1', fromDailyUsd: 5, toDailyUsd: 6 })); // a reason is required
  assert.equal(replyText([{ type: 'thinking' }, { type: 'text', text: ' Hello ' }, { type: 'tool_use' }, { type: 'text', text: 'Bye' }]), 'Hello\n\nBye');
});
