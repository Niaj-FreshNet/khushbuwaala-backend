// Bangla mode: Bangla search, Bangla spelling rules, and cleaning of Bangla product text. No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProductRow } from '../src/types/records';
import { toDiscoveryDoc, tokenize } from '../src/modules/Discovery/normalize';
import { parseDiscoveryQuery, runDiscovery, suggestFilters } from '../src/modules/Discovery/engine';
import { asciiDigits, banglaToLatin, foldBangla } from '../src/modules/Discovery/bangla';
import { FAMILIES, NOTES, OCCASIONS, LONGEVITY, PROJECTION, SEASONS, TIMES, GENDERS } from '../src/modules/Discovery/taxonomy';
import { FAMILIES_BN, NOTES_BN, OCCASIONS_BN, LONGEVITY_BN, PROJECTION_BN, SEASONS_BN, TIMES_BN, GENDERS_BN } from '../src/modules/Discovery/taxonomy.bn';
import { banglaInput, cleanBangla, cleanHtml, draftPrompt, parseDraft } from '../src/modules/Product/product.bangla.pure';
import catalog from './fixtures/catalog.json';

const rows = catalog as unknown as ProductRow[];
const NOW = new Date('2026-11-23T00:00:00Z').getTime();
const withBn = (name: string, bn: ProductRow['bn']): ProductRow[] => rows.map((r) => (r.name === name ? { ...r, bn } : r));
const search = (list: ProductRow[], q: string, limit = 24) =>
  runDiscovery(list.map((r) => toDiscoveryDoc(r, NOW)), parseDiscoveryQuery({ q, limit }));
const names = (list: ProductRow[], q: string, limit = 24) => search(list, q, limit).docs.map((d) => d.name);

test('Bangla spellings fold to one search form; digits become 0-9', () => {
  assert.equal(foldBangla('কস্তুরী'), foldBangla('কস্তুরি'));
  assert.equal(foldBangla('শীত'), foldBangla('সিত'));
  assert.deepEqual(tokenize('ঈদ'), tokenize('ইদ'));
  assert.equal(asciiDigits('৳১,২৫০'), '৳1,250');
  assert.deepEqual(tokenize('১২ মিলি'), ['12', 'মিলি']);
  // a zero-width joiner (র‍্যা) does not split a word in two
  assert.equal(tokenize('র‍্যাপ').length, 1);
  assert.equal(foldBangla('Dior'), 'Dior');
});

test('Bangla words written in English letters', () => {
  assert.equal(banglaToLatin('ডিওর'), 'dior');
  assert.equal(banglaToLatin('উদ'), 'ud');
  assert.equal(banglaToLatin('কস্তুরি'), 'kosturi');
  assert.equal(banglaToLatin('ভার্সাচে'), 'varsache');
  assert.equal(banglaToLatin('ক্রিড'), 'krid');
  assert.equal(banglaToLatin('Dior'), '');
});

test('every taxonomy id has a Bangla label, and no stray ids', () => {
  const pairs: [{ id: string }[], Record<string, unknown>][] = [
    [FAMILIES, FAMILIES_BN], [NOTES, NOTES_BN], [OCCASIONS, OCCASIONS_BN], [LONGEVITY, LONGEVITY_BN],
    [PROJECTION, PROJECTION_BN], [SEASONS, SEASONS_BN], [TIMES, TIMES_BN], [GENDERS, GENDERS_BN],
  ];
  for (const [list, bn] of pairs) {
    assert.deepEqual(Object.keys(bn).sort(), list.map((e) => e.id).sort());
  }
});

test('Bangla search: উদ, আতর, রোজ, কস্তুরি find the same products as the English words', () => {
  const ids = (q: string) => new Set(search(rows, q, 100).docs.map((d) => d.id));
  assert.deepEqual(ids('উদ'), ids('oud'));
  assert.deepEqual(ids('কস্তুরি'), ids('musk'));
  assert.deepEqual(ids('কস্তুরী'), ids('musk'));
  assert.deepEqual(ids('রোজ'), ids('rose'));
  assert.ok(search(rows, 'আতর').meta.total > 0);
  assert.ok(names(rows, 'গোলাপ').some((n) => n.includes('Rose')));
  assert.ok(names(rows, 'gulab').some((n) => n.includes('Rose')));
  // Bangla note words that were not in the old synonym list
  assert.ok(search(rows, 'চন্দন').meta.total > 0);
  assert.ok(search(rows, 'ভ্যানিলা').meta.total > 0);
  // two Bangla words together narrow like two English words
  assert.deepEqual(ids('মিষ্টি উদ'), ids('sweet oud'));
});

test('Bangla search: a brand typed in Bangla finds the English product name', () => {
  assert.equal(names(rows, 'ডিওর')[0].startsWith('Dior') || names(rows, 'ডিওর')[0] === 'Miss Dior', true);
  assert.ok(names(rows, 'ভার্সাচে').includes('Versace Eros'));
  assert.ok(names(rows, 'অ্যাভেন্টাস').includes('Creed Aventus'));
  assert.equal(banglaToLatin('অ্যাম্বার'), 'ambar');
});

test('Bangla search: a saved Bangla name and aliases find the product', () => {
  const list = withBn('Dior Sauvage', { name: 'ডিওর সভাজ', aliases: ['সোভাজ', 'sovaj'], description: null, metaTitle: null, metaDescription: null, updatedAt: null, updatedBy: null });
  assert.equal(names(list, 'সভাজ')[0], 'Dior Sauvage');
  assert.equal(names(list, 'সোভাজ')[0], 'Dior Sauvage');
  assert.equal(names(list, 'sovaj')[0], 'Dior Sauvage');
  assert.equal(names(list, 'ডিওর সভাজ')[0], 'Dior Sauvage');
  // without the saved name this spelling is too far from "sauvage"
  assert.notEqual(names(rows, 'সভাজ')[0], 'Dior Sauvage');
});

test('Bangla suggestions carry Bangla labels', () => {
  const docs = rows.map((r) => toDiscoveryDoc(r, NOW));
  const s = suggestFilters(docs, 'উদ');
  const oud = s.find((x) => x.type === 'note' && x.id === 'oud');
  assert.ok(oud);
  assert.equal(oud?.labelBn, 'উদ');
  const facets = runDiscovery(docs, parseDiscoveryQuery({})).facets;
  assert.ok(facets.families.every((f) => typeof f.labelBn === 'string'));
});

test('saving Bangla text: trimmed, empty becomes null, aliases unique, simple HTML only', () => {
  const parsed = banglaInput.parse({
    name: '  ডিওর সভাজ ',
    description: '<p class="x" onclick="evil()">ঘ্রাণ <a href="https://bad">লিংক</a></p><script>alert(1)</script><ul><li><strong>সতেজ</strong></li></ul>',
    metaTitle: '',
    aliases: ['সোভাজ', 'সোভাজ', ' sovaj ', '', '<b>x</b>'],
  });
  const c = cleanBangla(parsed);
  assert.equal(c.name, 'ডিওর সভাজ');
  assert.equal(c.description, '<p>ঘ্রাণ লিংক</p><ul><li><strong>সতেজ</strong></li></ul>');
  assert.equal(c.metaTitle, null);
  assert.equal(c.metaDescription, null);
  assert.deepEqual(c.aliases, ['সোভাজ', 'sovaj', 'bx/b']);
  assert.equal(cleanBangla(banglaInput.parse({ description: '<p> </p>' })).description, null);
  assert.equal(banglaInput.safeParse({ name: 'x', price: 5 }).success, false);
  assert.equal(cleanHtml('<h3 style="color:red">শিরোনাম</h3><br/>'), '<h3>শিরোনাম</h3><br>');
});

test('AI draft: the prompt carries only the product facts; the answer is cleaned', () => {
  const p = draftPrompt(
    {
      name: 'Dior Sauvage', brand: 'Dior', category: 'INSPIRED PERFUME OIL', gender: 'MALE', origin: null,
      description: '<p>Fresh &amp; spicy.</p>', accords: ['Fresh Spicy'], notes: { top: ['Bergamot'], middle: [], base: ['Ambroxan'] },
      bestFor: ['Office'], longevity: 'LONG_LASTING', projection: null, existing: null,
    },
    'mention Eid',
  );
  assert.match(p, /Product name \(English\): Dior Sauvage/);
  assert.match(p, /Fresh & spicy\./);
  assert.match(p, /Staff note for this draft: mention Eid/);
  assert.doesNotMatch(p, /Middle notes/);
  assert.equal(parseDraft({ nope: true }), null);
  const d = parseDraft({ name: 'ডিওর সভাজ', aliases: ['সোভাজ'], description: '<p>সতেজ <img src=x></p>', metaTitle: 'Dior Sauvage | খুশবুওয়ালা', metaDescription: 'সতেজ ঘ্রাণ', note: '' });
  assert.equal(d?.description, '<p>সতেজ </p>');
  assert.equal(d?.note, null);
});
