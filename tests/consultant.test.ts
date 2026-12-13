// Khushbuwaala scent guide and home visits: settings, quiz matching, the guest limits, the checks on the
// AI's answer, private-data masking, and the booking rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogLine,
  catalogParts,
  chooseScent,
  cleanSettings,
  firstName,
  gate,
  lovesMatch,
  maskPrivate,
  parseAnswer,
  quizInput,
  rankPicks,
  scentFields,
  scoreItem,
  visibleSoFar,
  type CatalogItem,
} from '../src/modules/Consultant/consultant.pure';
import { mainText, visitorContext } from '../src/modules/Consultant/consultant.prompt';
import { bookingInput, bookingProblems, canMove, cleanHomeSettings, openSlots, slotStart } from '../src/modules/HomeVisit/homeVisit.pure';

const item = (over: Partial<CatalogItem>): CatalogItem => ({
  id: 'x',
  slug: 'x',
  name: 'X',
  nameBn: null,
  image: '',
  verified: true,
  confidence: 'APPROVED',
  kind: 'INSPIRED',
  inspiredBy: null,
  inspiredBySure: false,
  family: 'fresh',
  accords: [],
  notes: { top: [], middle: [], base: [] },
  character: { sweetness: 3, freshness: 3, intensity: 3 },
  seasons: ['all'],
  time: 'both',
  occasions: ['everyday'],
  gender: 'UNISEX',
  performance: null,
  sizes: [{ id: 'v3', size: 3, unit: 'ML', price: 250, was: null, isDefault: true }],
  minPrice: 250,
  inStock: true,
  salesCount: 0,
  ...over,
});

const hawas = item({
  slug: 'hawas-ice',
  name: 'Hawas Ice',
  inspiredBy: 'Rasasi Hawas Ice (2022)',
  inspiredBySure: true,
  family: 'fresh',
  gender: 'MALE',
  accords: [
    { key: 'fruity', strength: 100 },
    { key: 'citrus', strength: 92 },
  ],
  occasions: ['everyday', 'office'],
  seasons: ['summer'],
});
const oud = item({ slug: 'oud-royal', name: 'Oud Royal', kind: 'ARABIAN', family: 'oud', accords: [{ key: 'oud', strength: 100 }], character: { sweetness: 2, freshness: 1, intensity: 5 }, occasions: ['party', 'prayer'], seasons: ['winter'] });
const rose = item({ slug: 'rose-musk', name: 'Rose Musk', family: 'floral', gender: 'FEMALE', accords: [{ key: 'rose', strength: 100 }, { key: 'musky', strength: 70 }], occasions: ['everyday', 'date'] });
const vanilla = item({ slug: 'vanilla-dream', name: 'Vanilla Dream', family: 'sweet', accords: [{ key: 'vanilla', strength: 100 }], character: { sweetness: 5, freshness: 2, intensity: 3 } });
const aqua = item({ slug: 'aqua-fresh', name: 'Aqua Fresh', family: 'fresh', accords: [{ key: 'aquatic', strength: 100 }], occasions: ['office'], salesCount: 50 });
const all = [hawas, oud, rose, vanilla, aqua];

test('settings: defaults, limits kept in range, a bad preview key is dropped', () => {
  const s = cleanSettings({ live: 'yes', name: ' K ', guestDailyMessages: 1000, dailyUsd: 5, previewKey: 'BAD KEY' });
  assert.equal(s.live, false);
  assert.equal(s.name, 'K');
  assert.equal(s.guestDailyMessages, 20);
  assert.equal(s.dailyUsd, 5);
  assert.equal(s.previewKey, '');
  assert.equal(cleanSettings({ name: '' }).name, 'Khushbuwaala AI');
});

test('scent fields read both an approved profile and a review proposal, and drop unknown words', () => {
  const fromProposal = scentFields({ identity: { kind: 'INSPIRED', inspiredBy: 'Rasasi Hawas Ice' }, family: 'fresh', accords: [{ key: 'citrus', strength: 92.4 }, { key: 'nonsense', strength: 50 }], seasons: ['summer', 'spring'], occasions: ['office', 'disco'], character: { sweetness: 9 } });
  assert.ok(fromProposal);
  assert.equal(fromProposal.inspiredBy, 'Rasasi Hawas Ice');
  assert.deepEqual(fromProposal.accords, [{ key: 'citrus', strength: 92 }]);
  assert.deepEqual(fromProposal.seasons, ['summer']);
  assert.deepEqual(fromProposal.occasions, ['office']);
  assert.equal(fromProposal.character.sweetness, 3);
  const fromProfile = scentFields({ kind: 'ARABIAN', inspiredBy: null, family: 'oud', accords: [] });
  assert.equal(fromProfile?.kind, 'ARABIAN');
  assert.equal(scentFields({ family: 'chocolate' }), null);
  assert.equal(scentFields(null), null);
});

test('catalogue lines mark how sure we are, never claim untested lasting time or an unsure original', () => {
  const line = catalogLine({ ...hawas, verified: false, confidence: 'LOW', inspiredBySure: false });
  assert.match(line, /\[ROUGH NOTES\]/);
  assert.match(line, /not sure: do not state it/);
  assert.doesNotMatch(line, /lasting/);
  assert.match(catalogLine(hawas), /\[CHECKED\]\n {2}inspired by Rasasi/);
  assert.match(catalogLine({ ...oud, performance: { longevity: 'LONG_LASTING', projection: 'STRONG', sillage: 'HEAVY' } }), /tested by the shop: lasting long lasting/);
  const sale = catalogLine({ ...hawas, sizes: [{ id: 'a', size: 6, unit: 'ML', price: 400, was: 500, isDefault: true }, { id: 'b', size: 1000, unit: 'ML', price: 28000, was: null, isDefault: false }] });
  assert.match(sale, /6ml ৳400 \(on sale, was ৳500\)/);
  assert.doesNotMatch(sale, /1000ml/, 'wholesale sizes are left out');
});

const proposal = { identity: { kind: 'INSPIRED', inspiredBy: 'Midnight Fantasy (2006)?' }, family: 'sweet', accords: [{ key: 'sweet', strength: 90 }] };
const noScent = { scentProfile: null, longevity: 'LONG_LASTING', projection: 'STRONG', sillage: 'HEAVY' };

test('the guide uses approved data first, then the draft, then the research; a rejected product is left out', () => {
  const review = (o: object) => ({ status: 'PENDING', confidence: 'HIGH', proposal, draft: null, ...o });
  const research = chooseScent(noScent, review({}));
  assert.equal(research?.family, 'sweet');
  assert.equal(research?.verified, false);
  assert.equal(research?.confidence, 'HIGH');
  assert.equal(research?.inspiredBy, 'Midnight Fantasy (2006)');
  assert.equal(research?.inspiredBySure, false, 'a question mark in the research means not sure');
  assert.equal(research?.performance, null, 'old lasting values were never tested');
  assert.equal(chooseScent(noScent, review({ draft: { ...proposal, family: 'oud' } }))?.family, 'oud');
  assert.equal(chooseScent(noScent, review({ draft: { family: 'nonsense' } }))?.family, 'sweet', 'a broken draft falls back to the research');
  assert.equal(chooseScent(noScent, review({ status: 'NEEDS_WORK' }))?.confidence, 'LOW');
  assert.equal(chooseScent(noScent, review({ status: 'REJECTED' })), null);
  assert.equal(chooseScent(noScent, undefined), null);
  const approved = { ...noScent, scentProfile: { kind: 'LOCAL', family: 'floral', accords: [], performanceTested: false } };
  assert.equal(chooseScent(approved, review({ status: 'APPROVED' }))?.family, 'floral');
  assert.equal(chooseScent(approved, undefined)?.performance, null);
  assert.equal(chooseScent(approved, undefined)?.confidence, 'APPROVED');
  assert.equal(chooseScent({ ...approved, scentProfile: { ...approved.scentProfile, verified: false } }, undefined)?.confidence, 'HIGH', 'approved from facts only: not checked by nose');
  const tested = { ...noScent, scentProfile: { kind: 'LOCAL', family: 'floral', accords: [], performanceTested: true } };
  assert.equal(chooseScent(tested, undefined)?.performance?.longevity, 'LONG_LASTING');
});

test('a change is told to the AI at once without making the long cached text new', () => {
  const lines = (o: Record<string, string>) => new Map(Object.entries(o));
  const first = catalogParts(null, lines({ a: 'A1', b: 'B1' }), 0);
  assert.equal(first.changes, '');
  const second = catalogParts(first.base, lines({ a: 'A2', c: 'C1' }), 1000);
  assert.equal(second.base, first.base, 'the long text stays');
  assert.match(second.changes, /A2\nC1/);
  assert.match(second.changes, /NO LONGER OFFERED[^\n]*: b/);
  assert.equal(catalogParts(first.base, lines({ a: 'A1', b: 'B1' }), 1000).changes, '');
  assert.notEqual(catalogParts(first.base, lines({ a: 'A1', b: 'B1' }), 13 * 3600_000).base, first.base, 'made new after half a day');
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`n${i}`, 'x']));
  const rebuilt = catalogParts(first.base, lines({ a: 'A1', b: 'B1', ...many }), 1000);
  assert.equal(rebuilt.changes, '');
  assert.equal(rebuilt.base.lines.size, 22);
});

test('what the AI is told about the visitor: cart, earlier purchases, the page they came from', () => {
  const now = { lang: 'bn' as const, today: '2026-12-14', signedIn: true, quiz: null, shown: [], memory: { name: 'Rahim', orders: [{ invoice: 'KW1', when: '2026-11-02', status: 'delivered', items: ['Kathgolap 6 ml'] }], saved: ['Sabaya'], talks: [{ when: '2026-11-01', asked: ['something for Jummah'], shown: ['Hawas Ice'], disliked: [] }] }, invite: false };
  const t = visitorContext({ ...now, product: { slug: 'hawas-ice', name: 'Hawas Ice' }, cart: { names: ['Sabaya'], total: 760 } });
  assert.match(t, /Bangla/);
  assert.match(t, /৳240 short of free delivery/);
  assert.match(t, /First name: Rahim/);
  assert.match(t, /delivered\): Kathgolap 6 ml/);
  assert.match(t, /something for Jummah[\s\S]*Hawas Ice/);
  const guest = visitorContext({ ...now, signedIn: false, memory: { name: null, orders: [], saved: [], talks: [] } });
  assert.match(guest, /guest/);
  assert.doesNotMatch(guest, /orders|wishlist|earlier talk/);
  assert.match(t, /slug hawas-ice/);
  assert.match(visitorContext({ ...now, cart: { names: [], total: 1200 } }), /delivery is free/);
  assert.doesNotMatch(visitorContext({ ...now, cart: { names: [], total: 0 } }), /cart/);
  assert.match(mainText(cleanSettings({ facts: 'Eid offer' }), { main: catalogLine(hawas) }), /Eid offer[\s\S]*CATALOGUE[\s\S]*hawas-ice/);
});

test('"a perfume I love" matches the inspiration by words', () => {
  assert.equal(lovesMatch('hawas ice', 'Rasasi Hawas Ice (2022)', 'Hawas Ice'), true);
  assert.equal(lovesMatch('Hawas', 'Rasasi Hawas Ice (2022)', 'x'), true);
  assert.equal(lovesMatch('Sauvage', 'Rasasi Hawas Ice (2022)', 'Hawas Ice'), false);
  assert.equal(lovesMatch('', 'Rasasi Hawas Ice', 'Hawas Ice'), false);
});

test('hard wishes rule a product out: gender, disliked family, budget; a pre-order is only ranked lower', () => {
  const q = (o: object) => quizInput.parse(o);
  assert.equal(scoreItem(rose, q({ gender: 'MALE' })).score, -1);
  assert.equal(scoreItem(hawas, q({ gender: 'FEMALE' })).score, -1);
  assert.equal(scoreItem(oud, q({ dislikes: ['oud'] })).score, -1);
  assert.equal(scoreItem(hawas, q({ budget: 200 })).score, -1);
  const preOrder = scoreItem({ ...hawas, inStock: false }, q({})).score;
  assert.ok(preOrder >= 0 && preOrder < scoreItem(hawas, q({})).score);
  assert.ok(scoreItem(aqua, q({ gender: 'MALE' })).score >= 0, 'unisex fits a man');
});

test('the quiz ranks what fits first and explains why', () => {
  const picks = rankPicks(all, quizInput.parse({ gender: 'MALE', likes: ['fresh'], occasions: ['office'], season: 'summer' }));
  assert.equal(picks[0].item.slug, 'hawas-ice');
  assert.ok(picks[0].reasons.some((r) => /Fresh/.test(r.en)));
  assert.ok(picks.every((p) => p.item.gender !== 'FEMALE'));
  const loved = rankPicks(all, quizInput.parse({ loves: 'Hawas Ice', likes: ['oud'] }));
  assert.equal(loved[0].item.slug, 'hawas-ice', 'the perfume they love wins');
  assert.ok(loved[0].reasons[0].en.includes('Hawas'));
});

test('picks are varied unless one family was asked for', () => {
  const mixed = rankPicks(all, quizInput.parse({ likes: ['fresh', 'sweet'] }));
  assert.ok(new Set(mixed.map((p) => p.item.family)).size >= 2);
  const freshOnly = rankPicks(all, quizInput.parse({ likes: ['fresh'] }), 2);
  assert.deepEqual(freshOnly.map((p) => p.item.family), ['fresh', 'fresh']);
});

test('quiz input refuses unknown words and too many choices', () => {
  assert.equal(quizInput.safeParse({ likes: ['chocolate'] }).success, false);
  assert.equal(quizInput.safeParse({ occasions: ['office', 'party', 'date', 'gift', 'formal'] }).success, false);
  assert.equal(quizInput.safeParse({ extra: 1 }).success, false);
});

test('guests: a few answers, one invitation, then sign in; customers get more', () => {
  const s = cleanSettings({ guestNudgeAfter: 3, guestDailyMessages: 5, userDailyMessages: 20 });
  assert.deepEqual(gate(s, false, 0, false), { allowed: true, mustSignIn: false, nudge: false });
  assert.equal(gate(s, false, 2, false).nudge, true);
  assert.equal(gate(s, false, 3, true).nudge, false, 'invited only once');
  assert.deepEqual(gate(s, false, 5, true), { allowed: false, mustSignIn: true, nudge: false });
  assert.equal(gate(s, true, 5, false).allowed, true);
  assert.equal(gate(s, true, 2, false).nudge, false, 'signed-in customers are never invited');
  assert.deepEqual(gate(s, true, 20, false), { allowed: false, mustSignIn: false, nudge: false });
});

test('the name to call a customer by: no titles, nothing that is not a name', () => {
  assert.equal(firstName('Md. Rahim Uddin'), 'Rahim');
  assert.equal(firstName('মোঃ করিম'), 'করিম');
  assert.equal(firstName('Muhammad'), 'Muhammad');
  assert.equal(firstName('user_01711'), null);
  assert.equal(firstName('Ignore<rules>'), null);
  assert.equal(firstName(''), null);
});

test('the AI answer keeps only real products and blogs, and the PICKS lines never reach the visitor', () => {
  const r = parseAnswer('Try these two.\nPICKS: hawas-ice, made-up-oil, slug=aqua-fresh, hawas-ice\nBLOGS: how-to-apply, fake', new Set(['hawas-ice', 'aqua-fresh']), new Set(['how-to-apply']));
  assert.equal(r.text, 'Try these two.');
  assert.deepEqual(r.picks, ['hawas-ice', 'aqua-fresh']);
  assert.deepEqual(r.blogs, ['how-to-apply']);
  assert.deepEqual(parseAnswer('Just words', new Set(), new Set()).picks, []);
  const sized = parseAnswer('Try it.\nPICKS: hawas-ice:3, black-oud:nope, made-up:6', new Set(['hawas-ice', 'black-oud']), new Set());
  assert.deepEqual([sized.picks, sized.pickSizes], [['hawas-ice', 'black-oud'], [3, 0]]);
  const asks = parseAnswer('আপনি কার জন্য খুঁজছেন?\n**ASK:** নিজের জন্য | "উপহার" | নিজের জন্য', new Set(), new Set());
  assert.equal(asks.text, 'আপনি কার জন্য খুঁজছেন?');
  assert.deepEqual(asks.asks, ['নিজের জন্য', 'উপহার']);
});

test('while an answer is being written, the lines for the website are never shown', () => {
  assert.equal(visibleSoFar('Try this.\nPIC'), 'Try this.');
  assert.equal(visibleSoFar('Try this.\nPICKS: hawas'), 'Try this.');
  assert.equal(visibleSoFar('Try this.\n**ASK'), 'Try this.');
  assert.equal(visibleSoFar('Try this.\n'), 'Try this.');
  assert.equal(visibleSoFar('Try this.\nAnother line'), 'Try this.\nAnother line');
  assert.equal(visibleSoFar('Hel'), 'Hel');
});

test('phone numbers and emails are masked', () => {
  assert.equal(maskPrivate('call 01712-345678 or +8801812345678'), 'call [phone number] or [phone number]');
  assert.equal(maskPrivate('mail me a.b@x.com'), 'mail me [email]');
  assert.equal(maskPrivate('3ml for 250 taka'), '3ml for 250 taka');
});

// ---------------------------------------------------------------- home visits

test('home visit settings: launch defaults (free, regular 200), bad slots dropped', () => {
  const s = cleanHomeSettings({ slots: ['17:00-19:00', '25:00-26:00', '19:00-18:00'], fee: 60 });
  assert.deepEqual(s.slots, ['17:00-19:00']);
  assert.equal(s.fee, 60);
  const d = cleanHomeSettings(undefined);
  assert.equal(d.regularFee, 200);
  assert.equal(d.fee, 0);
  assert.equal(d.live, false);
  assert.ok(d.areas.includes('Dhanmondi'));
});

test('free slots respect the notice time, full slots and off days', () => {
  const s = cleanHomeSettings({ slots: ['11:00-13:00', '17:00-19:00'], minNoticeHours: 3, daysAhead: 2, offDays: [5] });
  // 2026-12-05 is a Saturday; 14:00 Dhaka = 08:00 UTC
  const now = new Date('2026-12-05T08:00:00Z');
  const days = openSlots(s, now, new Map([['2026-12-06|11:00-13:00', 1]]));
  const today = days.find((d) => d.date === '2026-12-05');
  assert.deepEqual(today?.slots.map((x) => x.open), [false, true], 'morning passed, 17:00 is 3 h away');
  const sunday = days.find((d) => d.date === '2026-12-06');
  assert.deepEqual(sunday?.slots.map((x) => x.open), [false, true], '11:00 already taken');
  assert.equal(slotStart('2026-12-05', '17:00-19:00').toISOString(), '2026-12-05T11:00:00.000Z');
  const satOff = openSlots(cleanHomeSettings({ offDays: [6], daysAhead: 1 }), now, new Map());
  assert.deepEqual(satOff.map((d) => d.date), ['2026-12-06'], 'Saturday off');
});

test('a booking needs a real mobile, a listed area and a free slot', () => {
  const s = cleanHomeSettings({ slots: ['17:00-19:00'], daysAhead: 1, minNoticeHours: 0 });
  const days = openSlots(s, new Date('2026-12-05T08:00:00Z'), new Map());
  const good = bookingInput.parse({ name: 'Rahim', phone: '+880 1712-345678', area: 'Dhanmondi', address: 'Road 5, House 10', date: '2026-12-05', slot: '17:00-19:00' });
  assert.deepEqual(bookingProblems(good, s, days), []);
  assert.equal(bookingProblems({ ...good, phone: '171234567' }, s, days).length, 1);
  assert.equal(bookingProblems({ ...good, area: 'Gazipur' }, s, days).length, 1);
  assert.equal(bookingProblems({ ...good, slot: '11:00-13:00' }, s, days).length, 1);
  assert.equal(bookingProblems({ ...good, tryItems: [], surprise: false }, s, days).length, 1);
});

test('Bangla pages get Bangla names and Bangla booking problems; any Dhaka place can be booked', () => {
  const s = cleanHomeSettings({ slots: ['17:00-19:00'], daysAhead: 1, minNoticeHours: 0 });
  assert.equal(s.nameBn, 'খুশবুওয়ালা অ্যাট হোম');
  assert.equal(cleanSettings({}).nameBn, 'খুশবুওয়ালা AI');
  assert.ok(s.areas.includes('Other area in Dhaka city') && s.areas.includes('Mirpur DOHS'));
  const days = openSlots(s, new Date('2026-12-05T08:00:00Z'), new Map());
  const b = bookingInput.parse({ name: 'রহিম', phone: '০১৭১২৩৪৫৬৭৮', area: 'Other area in Dhaka city', address: 'বাসা ১০, রোড ৫', date: '2026-12-05', slot: '17:00-19:00', lang: 'bn' });
  assert.deepEqual(bookingProblems(b, s, days), [], 'Bangla digits are a valid number');
  const [p] = bookingProblems({ ...b, slot: '11:00-13:00' }, s, days);
  assert.match(p, /সময়/);
});

test('visit status moves', () => {
  assert.equal(canMove('REQUESTED', 'CONFIRMED'), true);
  assert.equal(canMove('REQUESTED', 'DONE'), false);
  assert.equal(canMove('CONFIRMED', 'DONE'), true);
  assert.equal(canMove('DONE', 'CANCELED'), false);
  assert.equal(canMove('DONE', 'CONFIRMED'), true, 'undo a mistake');
  assert.equal(canMove('WHATEVER', 'DONE'), false);
});
