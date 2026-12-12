// "Show stock to customers": what customers see for a product, and the pre-order wording and dates. No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '@prisma/client';
import type { ProductRow } from '../src/types/records';
import { availabilityOf, preOrderProductIds, preOrderShipDate } from '../src/utils/availability';
import { feedAvailability, formatProductListingResponse } from '../src/modules/Product/product.service';
import { toDiscoveryDoc } from '../src/modules/Discovery/normalize';
import { parseDiscoveryQuery, runDiscovery, similarDocs } from '../src/modules/Discovery/engine';
import { cleanSettings, DEFAULT_SETTINGS, withDefaults } from '../src/modules/Storefront/storefront.settings';
import { itemsTableHtml } from '../src/modules/Messaging/messaging.render';
import catalog from './fixtures/catalog.json';

const IN = { availability: 'in_stock', inStock: true, isPreOrder: false };
const PRE = { availability: 'preorder', inStock: false, isPreOrder: true };
const rows = catalog as unknown as ProductRow[];

test('switch off: available whatever the stock is (also on old products without the field)', () => {
  for (const stock of [100, 0, -40, null, undefined]) {
    assert.deepEqual(availabilityOf({ showStockPublicly: false, stock }), IN);
    assert.deepEqual(availabilityOf({ stock }), IN);
    assert.deepEqual(availabilityOf({ showStockPublicly: null, stock }), IN);
  }
});

test('switch on: available above 0, pre-order at 0 or below', () => {
  assert.deepEqual(availabilityOf({ showStockPublicly: true, stock: 0.5 }), IN);
  for (const stock of [0, -3, null, undefined]) assert.deepEqual(availabilityOf({ showStockPublicly: true, stock }), PRE);
});

test('order lines: the mark comes from the switch and stock in the database', async () => {
  const asked: unknown[] = [];
  const tx = {
    product: {
      findMany: async (q: unknown) => {
        asked.push(q);
        return [
          { id: 'a', stock: 0, showStockPublicly: true },
          { id: 'b', stock: -5, showStockPublicly: false },
          { id: 'c', stock: 9, showStockPublicly: true },
        ];
      },
    },
  } as unknown as Prisma.TransactionClient;
  assert.deepEqual([...(await preOrderProductIds(tx, ['a', 'b', 'c', 'a', null, '']))], ['a']);
  assert.equal(asked.length, 1);
  assert.equal((await preOrderProductIds(tx, [null])).size, 0);
  assert.equal(asked.length, 1);
});

test('Google feed: never out_of_stock; a pre-order carries the day it ships (Bangladesh day)', () => {
  const now = new Date('2026-12-13T19:30:00Z'); // already 14 December in Dhaka
  assert.equal(preOrderShipDate(7, now), '2026-12-21T00:00+0600');
  assert.deepEqual(feedAvailability({ showStockPublicly: false, stock: -10 }, 7, now), { availability: 'in_stock', availabilityDate: null });
  assert.deepEqual(feedAvailability({ showStockPublicly: true, stock: 3 }, 7, now), { availability: 'in_stock', availabilityDate: null });
  assert.deepEqual(feedAvailability({ showStockPublicly: true, stock: 0 }, 7, now), { availability: 'preorder', availabilityDate: '2026-12-21T00:00+0600' });
});

test('shop lists: switch off shows everything as available; a pre-order stays listed, after the rest', () => {
  const off = rows.map((r) => toDiscoveryDoc({ ...r, showStockPublicly: false, stock: 0 }));
  assert.ok(off.every((d) => d.inStock));

  // the best seller goes on pre-order
  const best = runDiscovery(off, parseDiscoveryQuery({ sort: 'popular', limit: 100 })).docs[0];
  const docs = rows.map((r) => toDiscoveryDoc({ ...r, showStockPublicly: r.id === best.id, stock: 0 }));
  const all = runDiscovery(docs, parseDiscoveryQuery({ sort: 'popular', limit: 100, page: 99 }));
  assert.equal(all.meta.total, rows.length);
  assert.equal(all.docs[all.docs.length - 1].id, best.id);
  // a shopper who ticks "In stock only" does not get it
  assert.equal(runDiscovery(docs, parseDiscoveryQuery({ inStock: '1' })).meta.total, rows.length - 1);

  const similarTo = docs.find((d) => d.id !== best.id && similarDocs(docs, d, 200).some((s) => s.id === best.id));
  assert.ok(similarTo);
  const similar = similarDocs(docs, similarTo, 200);
  assert.equal(similar[similar.length - 1].id, best.id);
});

test('a product in a public list: wording for customers, the switch itself stays internal', () => {
  const p = formatProductListingResponse({ ...rows[0], showStockPublicly: true, stock: 0 });
  assert.deepEqual([p.inStock, p.availability, p.isPreOrder], [false, 'preorder', true]);
  assert.ok(!('showStockPublicly' in p));
});

test('pre-order wording: defaults, owner text, and limits', () => {
  assert.deepEqual(withDefaults({ notices: [] }).preOrder, DEFAULT_SETTINGS.preOrder);
  const ok = cleanSettings({ preOrder: { leadText: { en: ' Ships in 10 days ', bn: '' }, leadDays: '10' } });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.settings.preOrder, { leadText: { en: 'Ships in 10 days', bn: DEFAULT_SETTINGS.preOrder.leadText.bn }, leadDays: 10 });
  for (const leadDays of [0, -1, 2.5, 400, 'soon']) assert.equal(cleanSettings({ preOrder: { leadDays } }).problems.length, 1, String(leadDays));
});

test('order emails mark the pre-order line only', () => {
  const html = itemsTableHtml([{ name: 'Oud', qty: 1, price: 500, preOrder: true }, { name: 'Musk', qty: 1, price: 300 }]);
  assert.equal(html.split('Pre-order').length - 1, 1);
});
