// Scent review: what an approval may write to a product.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canMove, checkDecision, cleanNote, productFields, scentProfile } from '../src/modules/ScentReview/scentReview.pure';
import { ACCORDS, FAMILIES } from '../src/modules/ScentReview/scentReview.vocab';
import { FAMILIES as SHOP_FAMILIES } from '../src/modules/Discovery/taxonomy';

const good = () => ({
  identity: { kind: 'INSPIRED', inspiredBy: 'Dior Sauvage EDT (2015)', maker: null },
  family: 'fresh',
  accords: [{ key: 'amber', strength: 71 }, { key: 'fresh_spicy', strength: 100 }, { key: 'citrus', strength: 69 }],
  notes: { top: ['Bergamot', ' Pepper ', 'bergamot'], middle: ['Lavender'], base: ['Ambroxan'] },
  character: { sweetness: 2, freshness: 4, intensity: 4 },
  seasons: ['summer', 'winter'],
  time: 'both',
  occasions: ['everyday', 'office'],
  gender: 'MALE',
  performance: null,
  ownOilMatches: false,
});

test('a clean decision passes; accords are sorted strongest first and notes cleaned', () => {
  const { decision, problems } = checkDecision(good());
  assert.deepEqual(problems, []);
  assert.ok(decision);
  assert.deepEqual(decision.accords.map((a) => a.key), ['fresh_spicy', 'amber', 'citrus']);
  assert.deepEqual(decision.notes.top, ['Bergamot', 'Pepper']);
});

test('unknown words, missing parts and bad strengths are refused, never dropped silently', () => {
  const d = { ...good(), accords: [{ key: 'fresh woody', strength: 50 }, { key: 'citrus', strength: 0 }], seasons: ['all', 'summer'], gender: 'BOTH' };
  const { decision, problems } = checkDecision(d);
  assert.equal(decision, null);
  assert.ok(problems.some((p) => p.includes('"fresh woody" is not in the scent word list')));
  assert.ok(problems.some((p) => p.includes('Strength of Citrus')));
  assert.ok(problems.some((p) => p.includes('All year')));
  assert.ok(problems.some((p) => p.includes('who it is for')));
  assert.ok(checkDecision({ ...good(), identity: { kind: 'INSPIRED', inspiredBy: '' } }).problems.some((p) => p.includes('original perfume')));
});

test('performance is only accepted after the owner smelled our oil', () => {
  const perf = { longevity: 'LONG_LASTING', projection: 'MODERATE', sillage: 'MODERATE' };
  assert.ok(checkDecision({ ...good(), performance: perf }).problems.some((p) => p.includes('tested our own oil')));
  const ok = checkDecision({ ...good(), performance: perf, ownOilMatches: true });
  assert.deepEqual(ok.problems, []);
  assert.equal(productFields(ok.decision!).longevity, 'LONG_LASTING');
  assert.ok(checkDecision({ ...good(), performance: { longevity: '8 hours' }, ownOilMatches: true }).problems.length > 0);
});

test('product fields use words the shop search already understands', () => {
  const f = productFields(checkDecision(good()).decision!);
  assert.deepEqual(f.accords, ['Fresh spicy', 'Amber', 'Citrus']);
  assert.deepEqual(f.bestFor, ['Everyday', 'Office & work', 'Summer', 'Winter', 'Daytime', 'Night']);
  assert.equal('longevity' in f, false, 'untested oils keep their stored performance');
  // every accord label must land in at least one shop family, so filters and search find it
  const aliases = SHOP_FAMILIES.flatMap((fam) => fam.aliases);
  const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const unmatched = Object.values(ACCORDS)
    .map((a) => a.en)
    .filter((label) => !aliases.some((al) => label.toLowerCase() === al || words(label).includes(al)));
  assert.deepEqual(unmatched, [], `accord labels the shop search does not know: ${unmatched.join(', ')}`);
});

test('the profile records families, verification and sources', () => {
  const d = checkDecision({ ...good(), ownOilMatches: true }).decision!;
  const p = scentProfile(d, { reviewId: 'r1', by: 'Niaj', at: new Date('2026-12-05T00:00:00Z'), sources: [{ label: 'Fragrantica', url: 'https://www.fragrantica.com/x' }] });
  assert.equal(p.verified, true);
  assert.deepEqual(p.families, ['fresh', 'amber']);
  assert.ok(Object.keys(FAMILIES).includes(p.family));
});

test('notes and status moves', () => {
  assert.equal(cleanNote('  Rose, '), 'Rose');
  assert.equal(cleanNote('<b>x</b>'), null);
  assert.equal(cleanNote('x'.repeat(41)), null);
  assert.equal(canMove('PENDING', 'NEEDS_WORK'), true);
  assert.equal(canMove('PENDING', 'APPROVED'), false);
  assert.equal(canMove('APPROVED', 'PENDING'), false);
});
