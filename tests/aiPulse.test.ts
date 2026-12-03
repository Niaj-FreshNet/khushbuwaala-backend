// AI watchdog: which alerts are accepted, and how one condition stays one row (no network, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertOrder, familyOf, median, nextStatus, pulseInput, severityRank, toClear } from '../src/modules/Ai/ai.pulse.pure';

const alert = (key: string, code: string, severity = 'WARN') => ({ key, code, severity, title: 'Something to look at' });
const body = (alerts: unknown[], extra: Record<string, unknown> = {}) => ({ day: '2026-12-03', checked: ['ADS', 'STOCK'], figures: { 'Website orders today': 4 }, alerts, ...extra });

test('a pulse is accepted only in its exact shape', () => {
  assert.equal(pulseInput.safeParse(body([alert('STOCK_NONE:6650aa', 'STOCK_NONE'), alert('SITE_DOWN:/products/kathgolap', 'SITE_DOWN', 'CRITICAL')])).success, true);
  assert.equal(pulseInput.safeParse(body([alert('ORDERS_SLOW:2026-12-03', 'ORDERS_SLOW')], { note: null, costUsd: 0.0007, model: 'claude-haiku-5-5' })).success, true);
  assert.equal(pulseInput.safeParse(body([alert('STOCK_NONE:1', 'STOCK_NONE'), alert('STOCK_NONE:1', 'STOCK_NONE')])).success, false); // same key twice
  assert.equal(pulseInput.safeParse(body([alert('ADS_AD:1', 'STOCK_NONE')])).success, false); // key does not start with its code
  assert.equal(pulseInput.safeParse(body([alert('STOCK', 'STOCK')])).success, false); // codes are WORD_WORD
  assert.equal(pulseInput.safeParse(body([alert('STOCK_NONE:a b', 'STOCK_NONE')])).success, false);
  assert.equal(pulseInput.safeParse(body([{ ...alert('STOCK_NONE', 'STOCK_NONE'), severity: 'PANIC' }])).success, false);
  assert.equal(pulseInput.safeParse(body([], { send: 'everyone' })).success, false); // nothing outside the shape
  assert.equal(pulseInput.safeParse(body([], { checked: ['ads'] })).success, false);
  assert.equal(pulseInput.parse(body([])).problems.length, 0);
});

test('one condition stays one alert: seen stays quiet unless it gets worse, cleared opens again', () => {
  assert.equal(nextStatus(null, 'INFO'), 'OPEN');
  assert.equal(nextStatus({ status: 'OPEN', severity: 'WARN' }, 'WARN'), 'OPEN');
  assert.equal(nextStatus({ status: 'ACKED', severity: 'WARN' }, 'WARN'), 'ACKED');
  assert.equal(nextStatus({ status: 'ACKED', severity: 'WARN' }, 'INFO'), 'ACKED');
  assert.equal(nextStatus({ status: 'ACKED', severity: 'WARN' }, 'CRITICAL'), 'OPEN');
  assert.equal(nextStatus({ status: 'CLEARED', severity: 'CRITICAL' }, 'INFO'), 'OPEN');
});

test('an alert clears only when its own check ran and did not find it', () => {
  const current = [
    { key: 'ADS_AD:1:DISAPPROVED', code: 'ADS_AD' },
    { key: 'STOCK_NONE:9', code: 'STOCK_NONE' },
    { key: 'MESSENGER_WAITING:2026-12-03', code: 'MESSENGER_WAITING' },
  ];
  const gone = toClear(current, new Set(['STOCK_NONE:9']), ['ADS', 'STOCK']);
  assert.deepEqual(gone.map((a) => a.key), ['ADS_AD:1:DISAPPROVED']); // the Messenger check did not run: its alert stays
  assert.equal(familyOf('ORDERS_UNBOOKED'), 'ORDERS');
});

test('open and serious first; a typical day is the median', () => {
  const t = (h: number) => new Date(Date.UTC(2026, 11, 3, h));
  const rows = [
    { key: 'a', status: 'ACKED', severity: 'CRITICAL', lastSeenAt: t(9) },
    { key: 'b', status: 'OPEN', severity: 'INFO', lastSeenAt: t(9) },
    { key: 'c', status: 'OPEN', severity: 'CRITICAL', lastSeenAt: t(5) },
    { key: 'd', status: 'OPEN', severity: 'CRITICAL', lastSeenAt: t(7) },
  ];
  assert.deepEqual([...rows].sort(alertOrder).map((r) => r.key), ['d', 'c', 'b', 'a']);
  assert.ok(severityRank('CRITICAL') > severityRank('WARN') && severityRank('WARN') > severityRank('INFO'));
  assert.equal(median([3, 0, 5, 2, 4, 1, 6]), 3);
  assert.equal(median([2, 4]), 3);
  assert.equal(median([]), null);
});
