import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blogInput,
  blogUpdateInput,
  cleanAiHtml,
  cleanBanglaPost,
  cleanProductSlugs,
  excerptOf,
  hasBangla,
  mergeKeywords,
  nextSlugBase,
  parseBlogDraft,
  parseFaqs,
  previewOk,
  previewToken,
  readMinutes,
  safeHtml,
  slugOf,
} from '../src/modules/Blog/blog.pure';

test('slugs are plain latin words with dashes', () => {
  assert.equal(slugOf("Attar for Jumu'ah: A Simple Friday Routine"), 'attar-for-jumuah-a-simple-friday-routine');
  assert.equal(slugOf('  Ruh Khus — 3 ml vs 12 ml?! '), 'ruh-khus-3-ml-vs-12-ml');
  assert.equal(slugOf('আতর'), '');
});

test('a published post keeps its address when the title changes; a typed slug wins', () => {
  assert.equal(nextSlugBase({ newTitle: 'New title', currentSlug: 'old-title', everPublished: true }), null);
  assert.equal(nextSlugBase({ newTitle: 'New title', currentSlug: 'old-title', everPublished: false }), 'new-title');
  assert.equal(nextSlugBase({ newTitle: 'Old title', currentSlug: 'old-title-1', everPublished: false }), null);
  assert.equal(nextSlugBase({ typedSlug: 'Better Address', currentSlug: 'old-title', everPublished: true }), 'better-address');
  assert.equal(nextSlugBase({ typedSlug: 'old-title', currentSlug: 'old-title', everPublished: true }), null);
});

test('unknown fields are dropped and the publish switch accepts text', () => {
  const r = blogInput.safeParse({ title: 'T', content: '<p>x</p>', isPublish: 'true', userId: 'hack', slugX: 1 });
  assert.ok(r.success);
  assert.equal(r.success && r.data.isPublish, true);
  assert.ok(r.success && !('userId' in r.data));
  assert.ok(blogUpdateInput.safeParse({ category: 'OCCASION' }).success);
  assert.ok(!blogUpdateInput.safeParse({ category: 'NEWS' }).success);
});

test('FAQs are read from the old JSON text and from a list', () => {
  const pairs = [{ question: 'Q1', answer: 'A1' }, { question: ' ', answer: 'x' }];
  assert.deepEqual(parseFaqs(JSON.stringify(pairs)), [{ question: 'Q1', answer: 'A1' }]);
  assert.deepEqual(parseFaqs(JSON.stringify({ faqs: pairs })), [{ question: 'Q1', answer: 'A1' }]);
  assert.deepEqual(parseFaqs(pairs), [{ question: 'Q1', answer: 'A1' }]);
  assert.deepEqual(parseFaqs('not json'), []);
});

test('keywords and old tags merge without repeats', () => {
  assert.equal(mergeKeywords('attar, Oud ', 'oud, Musk'), 'attar, Oud, Musk');
});

test('staff HTML loses scripts and event handlers but keeps tables and links', () => {
  const html = '<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><table><tr><td>1</td></tr></table><a href="/product/a">a</a>';
  const out = safeHtml(html);
  assert.ok(!/script|onclick|javascript/i.test(out));
  assert.ok(out.includes('<table>') && out.includes('href="/product/a"'));
});

test('AI HTML keeps only simple tags and shop links', () => {
  const out = cleanAiHtml('<h2 style="x">শিরোনাম</h2><p>দেখুন <a href="/product/musk-al-tahara" target="_blank">মাস্ক</a> ও <a href="https://evil.example">এখানে</a></p><img src=x>');
  assert.equal(out, '<h2>শিরোনাম</h2><p>দেখুন <a href="/product/musk-al-tahara">মাস্ক</a> ও এখানে</p>');
});

test('a Bangla version needs a title and a body; empty means none', () => {
  assert.equal(cleanBanglaPost({ title: '', content: '<p><br></p>' }), null);
  const bn = cleanBanglaPost({ title: 'জুমার আতর', content: '<p>লেখা</p>', faqs: [{ question: 'প্রশ্ন', answer: 'উত্তর' }] });
  assert.ok(bn && hasBangla(bn));
  assert.equal(bn?.faqs, JSON.stringify([{ question: 'প্রশ্ন', answer: 'উত্তর' }]));
  assert.equal(hasBangla({ title: 'শুধু শিরোনাম', content: null }), false);
});

test('product slugs: cleaned, unique, at most 8', () => {
  assert.deepEqual(cleanProductSlugs(['Musk-Al-Tahara', 'musk-al-tahara', 'bad slug', ...'abcdefghij'.split('')]), ['musk-al-tahara', 'a', 'b', 'c', 'd', 'e', 'f', 'g']);
});

test('preview token is tied to the post id', () => {
  const t = previewToken('6b05e9647f7e322b05bc9276', 's');
  assert.equal(t.length, 32);
  assert.ok(previewOk('6b05e9647f7e322b05bc9276', t, 's'));
  assert.ok(!previewOk('6b05e9647f7e322b05bc9277', t, 's'));
  assert.ok(!previewOk('6b05e9647f7e322b05bc9276', t, 'other'));
  assert.ok(!previewOk('6b05e9647f7e322b05bc9276', undefined, 's'));
});

test('excerpt and reading time', () => {
  const body = `<p>${'word '.repeat(450)}</p>`;
  assert.equal(readMinutes(body), 3);
  assert.equal(excerptOf('Short description.', body), 'Short description.');
  assert.ok(excerptOf(null, body, 40).endsWith('…'));
});

test('the AI draft must have a title and a body', () => {
  assert.equal(parseBlogDraft({ title: '', content: '<p>x</p>', metaTitle: '', metaDescription: '', faqs: [] }), null);
  const d = parseBlogDraft({ title: 'শিরোনাম', content: '<p>লেখা</p>', metaTitle: 'm', metaDescription: 'd', faqs: [{ question: 'q', answer: 'a' }], note: '' });
  assert.equal(d?.title, 'শিরোনাম');
  assert.equal(d?.faqs.length, 1);
  assert.equal(d?.note, null);
});
