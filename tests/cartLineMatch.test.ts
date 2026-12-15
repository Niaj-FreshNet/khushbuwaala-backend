// Which cart row belongs to each checkout line (order 200636: two sizes of one perfume shared a row). No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCartRows } from '../src/utils/cartLineMatch';

const P = 'prod-jadore';
const row25 = { id: 'row-25', productId: P, variantId: 'v25' };
const row12 = { id: 'row-12', productId: P, variantId: 'v12' };

test('two sizes of one product each get their own row (order 200636)', () => {
  const lines = [
    { cartItemId: 'row-25', productId: P, variantId: 'v25' },
    { cartItemId: 'row-12', productId: P, variantId: 'v12' },
  ];
  // the 25 ml row comes first in the list, as it did in the live order
  assert.deepEqual(matchCartRows(lines, [row25, row12]).map((r) => r?.id), ['row-25', 'row-12']);
  assert.deepEqual(matchCartRows(lines, [row12, row25]).map((r) => r?.id), ['row-25', 'row-12']);
});

test('a line without its row id takes a free row of the same size, never one already taken', () => {
  const lines = [
    { cartItemId: 'row-25', productId: P, variantId: 'v25' },
    { productId: P, variantId: 'v12' },
  ];
  assert.deepEqual(matchCartRows(lines, [row25, row12]).map((r) => r?.id), ['row-25', 'row-12']);
});

test('a line with no row left gets none, so a new row is saved for it', () => {
  const lines = [
    { cartItemId: 'row-25', productId: P, variantId: 'v25' },
    { cartItemId: 'gone', productId: P, variantId: 'v12' },
  ];
  assert.deepEqual(matchCartRows(lines, [row25]).map((r) => r?.id), ['row-25', undefined]);
});

test('a row of another size is not taken for a line that names its size', () => {
  assert.deepEqual(matchCartRows([{ productId: P, variantId: 'v12' }], [row25]).map((r) => r?.id), [undefined]);
});

test('a line that names no size takes any free row of its product', () => {
  assert.deepEqual(matchCartRows([{ productId: P }], [row25]).map((r) => r?.id), ['row-25']);
});

test('the same row id twice is used once', () => {
  const lines = [
    { cartItemId: 'row-25', productId: P, variantId: 'v25' },
    { cartItemId: 'row-25', productId: P, variantId: 'v25' },
  ];
  assert.deepEqual(matchCartRows(lines, [row25]).map((r) => r?.id), ['row-25', undefined]);
});
