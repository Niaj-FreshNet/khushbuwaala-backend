// AI Product Studio: the rules that keep AI research honest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  capConfidence,
  checkResearch,
  categoryProblems,
  CATEGORY_RULES,
  checkSources,
  claimProblems,
  cleanHtml,
  createInput,
  createProblems,
  defaultSizeIndex,
  findDuplicates,
  nameSimilarity,
  normUrl,
  parseQueueLines,
  priceGuide,
  skuFor,
} from '../src/modules/ProductStudio/productStudio.pure';

test('queue lines: one per line, name | hint | note, bullets and numbering removed, repeats dropped', () => {
  const { items, problems } = parseQueueLines('1. Hawas Ice | Rasasi Hawas Ice\n- Dior Sauvage\n\n• dior sauvage\n212 Men | Carolina Herrera | our oil is sweeter');
  assert.deepEqual(problems, []);
  assert.deepEqual(items.map((i) => i.name), ['Hawas Ice', 'Dior Sauvage', '212 Men']);
  assert.equal(items[0].hint, 'Rasasi Hawas Ice');
  assert.equal(items[2].note, 'our oil is sweeter');
});

test('names: filler words and sizes do not matter, a different flanker is not a duplicate', () => {
  assert.equal(nameSimilarity('Hawas Ice Attar 6ml', 'HAWAS ICE'), 1);
  assert.ok(nameSimilarity('Hawas', 'Hawas Ice') < 0.8);
  assert.ok(nameSimilarity('Dior Sauvage', 'Sauvage by Dior perfume oil') >= 0.8);
  const catalog = [
    { id: 'a', name: 'Hawas Ice', slug: 'hawas-ice', published: true, inspiredBy: 'Rasasi Hawas Ice (2022)', aliases: [] },
    { id: 'b', name: 'Black Oud', slug: 'black-oud', published: true, inspiredBy: null, aliases: ['kalo oud'] },
  ];
  assert.equal(findDuplicates({ name: 'Rasasi Hawas Ice' }, catalog)[0]?.id, 'a');
  assert.equal(findDuplicates({ name: 'Ice Blue', inspiredBy: 'Rasasi Hawas Ice' }, catalog)[0]?.id, 'a');
  assert.equal(findDuplicates({ name: 'Kalo Oud' }, catalog)[0]?.id, 'b');
  assert.equal(findDuplicates({ name: 'Aventus' }, catalog).length, 0);
});

test('sources: only pages the search really returned count; shops and social pages are weak', () => {
  const seen = new Set([normUrl('https://www.fragrantica.com/perfume/Rasasi/Hawas-Ice-89050.html')!, normUrl('https://shop.com.bd/hawas-ice/')!]);
  const { sources, dropped } = checkSources(
    [
      { url: 'https://fragrantica.com/perfume/Rasasi/Hawas-Ice-89050.html#notes', label: 'Fragrantica' },
      { url: 'https://shop.com.bd/hawas-ice', label: 'A BD shop' },
      { url: 'https://made-up.example/hawas', label: 'Invented' },
    ],
    seen,
  );
  assert.equal(dropped, 1);
  assert.deepEqual(sources.map((s) => s.weak), [false, true]);
});

test('confidence is capped by independent sites, never raised', () => {
  const fr = { url: 'https://www.fragrantica.com/x', label: '', what: '', weak: false };
  const brand = { url: 'https://rasasi.com/hawas-ice', label: '', what: '', weak: false };
  const shop = { url: 'https://shop.com.bd/x', label: '', what: '', weak: true };
  assert.equal(capConfidence('HIGH', [fr, brand], true).confidence, 'HIGH');
  assert.equal(capConfidence('HIGH', [fr, shop], true).confidence, 'MEDIUM');
  assert.equal(capConfidence('HIGH', [shop], true).confidence, 'LOW');
  assert.equal(capConfidence('HIGH', [fr, brand], false).confidence, 'LOW');
  assert.equal(capConfidence('LOW', [fr, brand], true).confidence, 'LOW');
  const shopA = { url: 'https://www.perfume.com/x', label: '', what: '', weak: false };
  assert.equal(capConfidence('HIGH', [shopA, brand], true).confidence, 'MEDIUM');
  assert.equal(capConfidence('HIGH', [shopA, brand], true, 'Rasasi').confidence, 'HIGH');
});

test('description: only plain tags survive, risky claims are flagged', () => {
  const html = cleanHtml('<p class="x" onclick="evil()">Hi <a href="https://x">there</a></p><script>alert(1)</script><ul><li>One</li></ul><img src=x>');
  assert.equal(html, '<p>Hi there</p><ul><li>One</li></ul>');
  const p = claimProblems('<p>Long lasting 12 hours, 100% original Rasasi scent at only ৳500.</p>', 'INSPIRED');
  assert.ok(p.some((x) => x.includes('hours')));
  assert.ok(p.some((x) => x.includes('100%')));
  assert.ok(p.some((x) => x.includes('price')));
  assert.ok(p.some((x) => x.includes('inspired')));
  assert.deepEqual(claimProblems('<p>A fresh, fruity oil inspired by Rasasi Hawas Ice. It is our own oil, not the original. The original opens with apple.</p>', 'INSPIRED'), []);
  assert.equal(claimProblems('<p>Authentic Rasasi Hawas Ice, inspired version.</p>', 'INSPIRED').length, 1);
  assert.equal(claimProblems('<p>Rasasi Hawas Ice with apple and plum.</p>', 'INSPIRED').length, 1);
});

const aiAnswer = () => ({
  productType: 'FRAGRANCE',
  found: true,
  name: 'Hawas Ice',
  gender: 'MALE',
  category: 'inspired perfume oil',
  identity: { kind: 'INSPIRED', inspiredBy: 'Rasasi Hawas Ice (2022)', maker: 'Rasasi' },
  scent: {
    family: 'fresh',
    accords: [{ key: 'fruity', strength: 100 }, { key: 'citrus', strength: 90 }],
    notes: { top: ['Apple', 'Lemon'], middle: ['Plum'], base: ['Musk', 'Amber'] },
    character: { sweetness: 3, freshness: 4, intensity: 3 },
    seasons: ['summer'],
    time: 'day',
    occasions: ['everyday'],
    longevity: 'ETERNAL',
  },
  description: '<p>A bright, fruity and fresh oil inspired by Rasasi Hawas Ice, with apple and lemon over a soft musky base.</p>',
  summary: 'Found on Fragrantica.',
  sources: [{ url: 'https://www.fragrantica.com/perfume/Rasasi/Hawas-Ice-89050.html', label: 'Fragrantica' }],
  confidence: 'HIGH',
});

test('research: scent facts checked by the scent word list, performance never taken, category matched', () => {
  const seen = new Set([normUrl('https://www.fragrantica.com/perfume/Rasasi/Hawas-Ice-89050.html')!]);
  const r = checkResearch(aiAnswer(), { seenUrls: seen, categories: [{ id: 'c1', name: 'INSPIRED PERFUME OIL' }], typedName: 'hawas ice' });
  assert.equal(r.decisionOk, true);
  assert.equal((r.decision as { performance: unknown }).performance, null);
  assert.equal(r.categoryId, 'c1');
  assert.equal(r.confidence, 'MEDIUM'); // one site only
  const bad = aiAnswer();
  bad.scent.accords = [{ key: 'unicorn', strength: 50 }];
  const r2 = checkResearch(bad, { seenUrls: seen, categories: [], typedName: 'x' });
  assert.equal(r2.decisionOk, false);
  assert.ok(r2.decisionProblems.some((x) => x.includes('unicorn')));
  assert.ok(r2.flags.some((f) => f.text.includes('category')));
});

test('prices: middle price per size; owner default-size rule', () => {
  const g = priceGuide([
    { size: 6, unit: 'ML', price: 400 }, { size: 6, unit: 'ml', price: 500 }, { size: 6, unit: 'ML', price: 900 },
    { size: 12, unit: 'ML', price: 800 },
  ]);
  assert.deepEqual(g.map((x) => [x.size, x.median, x.count]), [[6, 500, 3], [12, 800, 1]]);
  assert.equal(defaultSizeIndex([{ size: 3, price: 300 }, { size: 6, price: 550 }, { size: 12, price: 950 }]), 2);
  assert.equal(defaultSizeIndex([{ size: 3, price: 500 }, { size: 6, price: 900 }, { size: 12, price: 1700 }]), 1);
  assert.equal(defaultSizeIndex([{ size: 3, price: 800 }, { size: 6, price: 1500 }, { size: 12, price: 2900 }]), 0);
  assert.equal(defaultSizeIndex([{ size: 100, price: 9000 }, { size: 10, price: 1500 }]), 1);
  assert.equal(skuFor('Hawas Ice!', 6, 'ml'), 'KWP-HAWASICE-6-ML');
});

test('create: staff cannot publish or approve; duplicate sizes and bad "was" prices refused', () => {
  const input = createInput.parse({
    name: 'Hawas Ice', categoryId: 'a'.repeat(24), gender: 'MALE',
    description: '<p>A bright, fruity and fresh oil inspired by Rasasi Hawas Ice for everyday wear.</p>',
    primaryImage: 'https://res.cloudinary.com/x/image/upload/a.jpg',
    variants: [{ size: 6, unit: 'ML', price: 500, compareAtPrice: 400 }, { size: 6, unit: 'ML', price: 600 }],
    decision: { ...aiAnswer().scent, identity: aiAnswer().identity, performance: null, ownOilMatches: false },
    published: true, approveScent: true,
  });
  const staff = createProblems(input, { isSuperAdmin: false, productType: 'FRAGRANCE' });
  assert.ok(staff.problems.some((p) => p.includes('publish')));
  assert.ok(staff.problems.some((p) => p.includes('approve')));
  assert.ok(staff.problems.some((p) => p.includes('twice')));
  assert.ok(staff.problems.some((p) => p.includes('"Was"')));
  const owner = createProblems({ ...input, variants: [{ size: 6, unit: 'ML', price: 500 }] }, { isSuperAdmin: true, productType: 'FRAGRANCE' });
  assert.deepEqual(owner.problems, []);
  assert.ok(owner.decision);
});

test('category: owner rule (2026-12-19) checks the chosen category', () => {
  assert.ok(categoryProblems('ORIENTAL ATTAR', 'INSPIRED', 'FRAGRANCE', '<p>x</p>').some((t) => t.includes('INSPIRED PERFUME OIL')));
  assert.deepEqual(categoryProblems('INSPIRED PERFUME OIL', 'INSPIRED', 'FRAGRANCE', '<p>Inspired by Hawas Ice.</p>'), []);
  assert.ok(categoryProblems('INSPIRED PERFUME OIL', 'ARABIAN', 'FRAGRANCE', '').length === 1);
  assert.ok(categoryProblems('NATURAL ATTAR', 'NATURAL', 'FRAGRANCE', '').some((t) => t.includes('100% natural')));
  assert.ok(categoryProblems('BRAND ATTAR', 'ARABIAN', 'FRAGRANCE', '').some((t) => t.includes('sealed bottle')));
  assert.ok(categoryProblems('FLORAL ATTAR', 'GIFT', 'FRAGRANCE', '').some((t) => t.includes('GIFTS AND PACKAGES')));
  assert.ok(categoryProblems('MUSK ATTAR', 'OTHER', 'ACCESSORY', '').some((t) => t.includes('ACCESSORIES')));
  assert.ok(categoryProblems('ACCESSORIES', 'OTHER', 'FRAGRANCE', '').length === 1);
  assert.deepEqual(categoryProblems('ACCESSORIES', 'OTHER', 'ACCESSORY', ''), []);
  assert.ok(categoryProblems('FLORAL ATTAR', 'LOCAL', 'FRAGRANCE', '<p>Pure organic kathgolap.</p>').some((t) => t.includes('organic')));
  assert.deepEqual(categoryProblems(null, 'INSPIRED', 'FRAGRANCE', ''), []);
  for (const name of ['FLORAL ATTAR', 'MUSK ATTAR', 'OUD ATTAR', 'NATURAL ATTAR', 'BRAND ATTAR', 'ARABIAN PERFUMES', 'GIFTS AND PACKAGES']) assert.ok(CATEGORY_RULES.includes(name));
  // home fragrance and body care categories (2026-12-19)
  for (const name of ['BAKHOOR AND OUD WOOD', 'BURNERS', 'BODY CARE']) assert.ok(CATEGORY_RULES.includes(name));
  assert.ok(categoryProblems('ARABIAN PERFUMES', 'BRAND', 'FRAGRANCE', '<p>A 200 ml body spray by Lattafa.</p>').some((t) => t.includes('BODY CARE')));
  assert.deepEqual(categoryProblems('BODY CARE', 'BRAND', 'FRAGRANCE', '<p>A 200 ml body spray by Lattafa.</p>'), []);
  assert.ok(categoryProblems('ACCESSORIES', 'OTHER', 'FRAGRANCE', '<p>Bakhoor tablets.</p>').some((t) => t.includes('BAKHOOR AND OUD WOOD')));
  assert.deepEqual(categoryProblems('BAKHOOR AND OUD WOOD', 'BRAND', 'FRAGRANCE', '<p>Bakhoor tablets.</p>'), []);
  assert.ok(categoryProblems('ACCESSORIES', 'OTHER', 'ACCESSORY', '<p>Electric bakhoor burner.</p>').some((t) => t.includes('BURNERS')));
  assert.deepEqual(categoryProblems('BURNERS', 'OTHER', 'ACCESSORY', '<p>Electric bakhoor burner.</p>'), []);
  // the flag reaches the research
  const seen = new Set([normUrl('https://www.fragrantica.com/perfume/Rasasi/Hawas-Ice-89050.html')!]);
  const r = checkResearch(aiAnswer(), { seenUrls: seen, categories: [{ id: 'c2', name: 'OUD ATTAR' }], typedName: 'hawas ice', chosenCategoryId: 'c2' });
  assert.ok(r.flags.some((fl) => fl.text.startsWith('Category:') && fl.text.includes('INSPIRED PERFUME OIL')));
});
