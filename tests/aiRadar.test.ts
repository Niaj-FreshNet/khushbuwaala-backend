// Competitor radar (stage 7): what the Super Admin may put on the list, and what the worker may send back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adLibraryUrl,
  competitorCreate,
  competitorUpdate,
  mergeRadarMoves,
  normFacebookUrl,
  normInstagram,
  normPageId,
  normWebsite,
  radarPayload,
  radarWindow,
} from '../src/modules/Ai/ai.radar.pure';

test('websites are kept as the home page address; inside-network and own-shop addresses are refused', () => {
  assert.equal(normWebsite('shop.com.bd'), 'https://shop.com.bd');
  assert.equal(normWebsite('https://www.Shop.com/collections/attar?x=1'), 'https://www.shop.com');
  assert.equal(normWebsite('http://shop.com'), 'http://shop.com');
  for (const bad of [
    'localhost',
    'http://localhost:7302',
    'http://127.0.0.1',
    'http://169.254.169.254/latest',
    'http://[::1]/',
    'https://intranet',
    'https://printer.local',
    'ftp://shop.com',
    'https://user:pw@shop.com',
    'https://shop.com:8080',
    'https://khushbuwaala.com',
    'https://www.khushbuwaala.com/product/x',
    'not a url at all',
  ]) {
    assert.equal(normWebsite(bad), null, bad);
  }
});

test('Instagram usernames from @names and profile links', () => {
  assert.equal(normInstagram('@Attar.House_BD'), 'attar.house_bd');
  assert.equal(normInstagram('https://www.instagram.com/attarhouse/?hl=en'), 'attarhouse');
  assert.equal(normInstagram('instagram.com/attarhouse'), 'attarhouse');
  assert.equal(normInstagram('attar house'), null);
  assert.equal(normInstagram('.attar'), null);
  assert.equal(normInstagram('a'.repeat(31)), null);
});

test('Facebook Page ids and links; the Ad Library link uses the id when there is one', () => {
  assert.equal(normPageId(' 102345678901234 '), '102345678901234');
  assert.equal(normPageId('attarhouse'), null);
  assert.equal(normFacebookUrl('facebook.com/attarhouse/'), 'https://www.facebook.com/attarhouse');
  assert.equal(normFacebookUrl('https://evil.com/facebook.com/x'), null);
  assert.match(adLibraryUrl({ name: 'Attar House', facebookPageId: '1023' }), /country=BD.*view_all_page_id=1023$/);
  assert.match(adLibraryUrl({ name: 'Attar House', facebookPageId: null }), /q=Attar%20House&search_type=keyword_unordered$/);
});

test('a competitor needs a name and a kind; bad fields say what is wrong; empty fields clear', () => {
  const ok = competitorCreate.safeParse({ name: ' Attar House ', kind: 'BOTH', website: 'attarhouse.com', instagram: '@attarhouse', facebookPageId: '' });
  assert.ok(ok.success);
  assert.equal(ok.data.name, 'Attar House');
  assert.equal(ok.data.website, 'https://attarhouse.com');
  assert.equal(ok.data.instagram, 'attarhouse');
  assert.equal(ok.data.facebookPageId, null);
  assert.equal(ok.data.facebookUrl, undefined);

  const bad = competitorCreate.safeParse({ name: 'X', kind: 'RETAIL', website: 'http://10.0.0.5' });
  assert.ok(!bad.success);
  assert.match(bad.error.issues[0].message, /Website/);
  assert.ok(!competitorCreate.safeParse({ name: 'X', kind: 'SHOP' }).success);
  assert.ok(!competitorCreate.safeParse({ name: 'X', kind: 'RETAIL', extra: 1 }).success);

  const patch = competitorUpdate.safeParse({ website: null, notes: 'They run 3 video ads on Kathgolap' });
  assert.ok(patch.success);
  assert.equal(patch.data.website, null);
  assert.equal(patch.data.name, undefined);
  assert.ok(!competitorUpdate.safeParse({}).success);
});

test('the worker\'s report: limits, and moves keep their marks when the night is re-run', () => {
  const p = radarPayload.parse({
    day: '2026-12-05',
    headline: 'Attar House cut Kathgolap 6 ml',
    summary: 'One price cut, one launch.',
    moves: [
      { title: 'Show the 6 ml gift box in a Reel', kind: 'CONTENT', competitor: 'Attar House' },
      { title: 'Stock Oud Al Layl' },
    ],
    facts: { counts: { competitors: 2 } },
    costUsd: 0.04,
  });
  assert.equal(p.moves[1].kind, 'OTHER');
  assert.equal(p.moves[1].competitor, null);
  assert.ok(!radarPayload.safeParse({ ...p, moves: Array(5).fill(p.moves[0]) }).success);
  assert.ok(!radarPayload.safeParse({ ...p, moves: [{ ...p.moves[0], kind: 'EXECUTE' }] }).success);

  const old = [{ ...p.moves[0], title: 'show the 6 ML gift box in a reel!', status: 'DONE', note: null, doneAt: '2026-12-05T08:00:00Z', doneByName: 'Niaj' }];
  const merged = mergeRadarMoves(p.moves, old);
  assert.equal(merged[0].status, 'DONE');
  assert.equal(merged[0].doneByName, 'Niaj');
  assert.equal(merged[1].status, 'OPEN');
});

test('the radar night for a business week runs from its Saturday to the Saturday after', () => {
  assert.deepEqual(radarWindow('2026-12-04'), { from: '2026-11-28', to: '2026-12-05' });
  assert.throws(() => radarWindow('2026-12-03'));
});
