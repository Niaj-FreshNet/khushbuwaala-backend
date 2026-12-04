// Policy pages edited in the admin panel: the page text format, what a save may contain,
// the version history and the warnings that keep the pages in step with checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPolicyText, parseInline, parsePolicyText, safeHref } from '../src/modules/Storefront/policyText';
import { POLICY_DEFAULTS, POLICY_SLUGS, isPolicySlug } from '../src/modules/Storefront/policyPages.defaults';
import {
  cleanPolicyContent,
  factWarnings,
  HISTORY_LIMIT,
  publicPolicy,
  readPolicyDoc,
  sameContent,
  withVersion,
  type PolicyVersion,
} from '../src/modules/Storefront/policyPages.pure';

const version = (body: string, savedAt: string, extra: Partial<PolicyVersion> = {}): PolicyVersion => ({
  title: 'T',
  seoTitle: 'T',
  seoDescription: 'D',
  badge: '',
  lastUpdated: '',
  body,
  savedAt,
  savedById: 'u1',
  savedByName: 'Owner',
  ...extra,
});

test('links: shop pages, https, tel and mailto only', () => {
  for (const ok of ['/track-order', '/shop?notes=oud', 'https://khushbuwaala.com/blog', 'tel:+8801777152588', 'mailto:khushbuwaala@gmail.com'])
    assert.equal(safeHref(ok), ok, ok);
  for (const bad of ['javascript:alert(1)', 'http://x.com', '//evil.example', 'data:text/html,x', 'tel:abc', 'mailto:x', '/a b', 'JAVASCRIPT:alert(1)', '/x"onclick='])
    assert.equal(safeHref(bad), null, bad);
});

test('HTML and scripts are refused', () => {
  for (const bad of [
    '<script>alert(1)</script>',
    'Hello <img src=x onerror=alert(1)>',
    '<p>text</p>',
    '</div>',
    '<!-- x -->',
    '[click](javascript:alert(1))',
    'see javascript:alert(1)',
    '[x](data:text/html;base64,AAA)',
  ]) {
    const { problems } = checkPolicyText(bad);
    assert.ok(problems.length > 0, bad);
  }
  // a plain "<" in a sentence that is not a tag is fine
  assert.deepEqual(checkPolicyText('Orders < ৳1,000 pay delivery.').problems, []);
  assert.ok(checkPolicyText('').problems.length > 0);
  assert.ok(checkPolicyText('x'.repeat(30001)).problems.some((p) => p.includes('too long')));
  assert.ok(checkPolicyText('a\u0007b').problems.length > 0);
});

test('page text becomes headings, lists, boxes and cards', () => {
  const blocks = parsePolicyText(
    '## Title\n\nLine one\nLine two\n\n- a\n- **b**\n\n1. one\n2. two\n\n> note\n!> warn\n!! red\n~ small\n---\n| Inside Dhaka | ৳60 | Within 1 day |\n| Outside | ৳120 | 1–2 days |'
  );
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['h2', 'p', 'ul', 'ol', 'note', 'warn', 'important', 'small', 'hr', 'cards']
  );
  const p = blocks[1];
  assert.ok(p.type === 'p' && p.text.some((x) => x.t === 'br'));
  const cards = blocks[9];
  assert.ok(cards.type === 'cards' && cards.rows.length === 2 && cards.rows[0].length === 3);
  assert.deepEqual(parseInline('Use [Track Order](/track-order) now **please**'), [
    { t: 'text', v: 'Use ' },
    { t: 'a', v: 'Track Order', href: '/track-order' },
    { t: 'text', v: ' now ' },
    { t: 'b', v: 'please' },
  ]);
});

test('the built-in pages pass their own checks and keep the facts', () => {
  for (const slug of POLICY_SLUGS) {
    const { problems } = cleanPolicyContent(POLICY_DEFAULTS[slug]);
    assert.deepEqual(problems, [], slug);
    assert.deepEqual(factWarnings(slug, POLICY_DEFAULTS[slug].body), [], slug);
  }
  assert.ok(isPolicySlug('shipping-policy'));
  assert.ok(!isPolicySlug('about'));
  assert.ok(!isPolicySlug('__proto__'));
});

test('a save is cleaned and checked', () => {
  const { content, problems } = cleanPolicyContent({ title: '  Shipping <b>Policy</b> ', seoDescription: 'x', body: '## Hi', lastUpdated: '2026-02-30x' });
  assert.equal(content.title, 'Shipping b Policy /b');
  assert.ok(problems.some((p) => p.includes('date')));
  assert.equal(cleanPolicyContent({ title: 'T', seoDescription: 'D', body: 'ok', lastUpdated: '2026-12-05' }).problems.length, 0);
  assert.ok(cleanPolicyContent({ title: '', seoDescription: '', body: '' }).problems.length >= 3);
  // the Google title falls back to the heading
  assert.equal(cleanPolicyContent({ title: 'Heading', seoDescription: 'D', body: 'x' }).content.seoTitle, 'Heading');
});

test('history keeps the earlier versions, newest first, at most the limit', () => {
  let doc = readPolicyDoc(undefined);
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) doc = withVersion(doc, 'en', version(`v${i}`, `2026-12-05T00:00:${String(i).padStart(2, '0')}Z`));
  assert.equal(doc.en?.body, `v${HISTORY_LIMIT + 4}`);
  assert.equal(doc.history.en.length, HISTORY_LIMIT);
  assert.equal(doc.history.en[0].body, `v${HISTORY_LIMIT + 3}`);
  assert.equal(doc.history.bn.length, 0);
  // removing Bangla keeps it in the history
  doc = withVersion(doc, 'bn', version('bn1', 'x'));
  doc = withVersion(doc, 'bn', null);
  assert.equal(doc.bn, null);
  assert.equal(doc.history.bn[0].body, 'bn1');
  // garbage in storage is ignored, not a crash
  const odd = readPolicyDoc({ en: { body: 5 }, history: { en: ['x', null, { title: 'a', body: 'b' }] } });
  assert.equal(odd.en, null);
  assert.equal(odd.history.en.length, 1);
  assert.ok(sameContent(version('a', '1'), version('a', '2')));
  assert.ok(!sameContent(version('a', '1'), version('b', '1')));
});

test('the shop gets the saved page, English for a missing Bangla, or the built-in text', () => {
  const builtIn = publicPolicy('shipping-policy', 'en', null);
  assert.equal(builtIn.source, 'built-in');
  assert.equal(builtIn.content.body, POLICY_DEFAULTS['shipping-policy'].body);
  const doc = withVersion(readPolicyDoc(undefined), 'en', version('english', 's1'));
  const bn = publicPolicy('shipping-policy', 'bn', doc);
  assert.equal(bn.lang, 'en');
  assert.equal(bn.translated, false);
  assert.equal(bn.content.body, 'english');
  const both = withVersion(doc, 'bn', version('বাংলা', 's2'));
  const bn2 = publicPolicy('shipping-policy', 'bn', both);
  assert.equal(bn2.lang, 'bn');
  assert.equal(bn2.translated, true);
  assert.equal(bn2.content.body, 'বাংলা');
  // staff details never go to the shop
  assert.ok(!('savedById' in bn2.content) && !('savedByName' in bn2.content));
});

test('warnings when a page stops matching checkout or the 7-day rule', () => {
  assert.equal(factWarnings('shipping-policy', 'Inside Dhaka ৳70, outside ৳100, free from ৳1,000').length, 1);
  assert.equal(factWarnings('shipping-policy', 'ঢাকার ভেতরে ৳৬০, বাইরে ৳১২০, ৳১০০০ থেকে ফ্রি').length, 0);
  assert.equal(factWarnings('shipping-policy', 'Dhaka ৳600 and ৳1200 and ৳10000').length, 1);
  assert.equal(factWarnings('exchange-policy', 'within 10 days').length, 1);
  assert.equal(factWarnings('refund-policy', '৭ দিনের মধ্যে').length, 0);
  assert.deepEqual(factWarnings('privacy-policy', 'anything'), []);
});
