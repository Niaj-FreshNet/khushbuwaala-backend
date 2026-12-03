import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bdPhone, cleanEmail, fill, firstName, outsideQuietHours, pickChannels, smsInfo, textToHtml, toPlain, toWhatsApp, unknownPlaceholders,
} from '../src/modules/Messaging/messaging.render';
import { DEFAULT_SETTINGS, DEFAULT_TEMPLATES, VARIABLES } from '../src/modules/Messaging/messaging.defaults';

test('fill: values in, unknown placeholders out, blocks kept, escaping', () => {
  assert.equal(fill('Hi {first_name}, order #{invoice}{nope}', { first_name: 'Rahim', invoice: '123' }), 'Hi Rahim, order #123');
  assert.equal(fill('{items_table}', {}, undefined, ['items_table']), '{items_table}');
  assert.equal(fill('{n}', { n: '<b>' }, (v) => v.replace(/</g, '&lt;')), '&lt;b>');
  assert.equal(fill('{a}', { a: '$1 & $2' }), '$1 & $2');
});

test('every default template uses only its own variables', () => {
  for (const t of DEFAULT_TEMPLATES) {
    const bad = unknownPlaceholders([t.subject, t.preheader, t.heading, t.body, t.buttonText, t.buttonUrl, t.footer], VARIABLES[t.event] || []);
    assert.deepEqual(bad, [], `${t.key} uses ${bad.join(', ')}`);
  }
  const keys = DEFAULT_TEMPLATES.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, 'template keys are unique');
});

test('phones and emails', () => {
  assert.equal(bdPhone('01712-345678'), '8801712345678');
  assert.equal(bdPhone('+8801712345678'), '8801712345678');
  assert.equal(bdPhone('1712345678'), '8801712345678');
  assert.equal(bdPhone('01212345678'), null);
  assert.equal(bdPhone('12345'), null);
  assert.equal(cleanEmail(' Rahim@Gmail.com '), 'rahim@gmail.com');
  assert.equal(cleanEmail('017@khushbuwaala.local'), null);
  assert.equal(cleanEmail('x@example.com'), null);
  assert.equal(firstName('Md. Rahim Uddin'), 'Rahim');
  assert.equal(firstName(''), 'there');
});

test('email body formatting: paragraphs, bold, lists without empty values, blocks, links', () => {
  const html = textToHtml('Hello **you**\n\n- Code: **X1**\n- Facebook: \n\n{items_table}\n\nSee https://khushbuwaala.com/a.', { items_table: '<table>T</table>' }, '#123456');
  assert.match(html, /<strong>you<\/strong>/);
  assert.match(html, /<li[^>]*>Code: <strong>X1<\/strong><\/li>/);
  assert.doesNotMatch(html, /Facebook/);
  assert.match(html, /<table>T<\/table>/);
  assert.match(html, /href="https:\/\/khushbuwaala.com\/a"/);
  assert.doesNotMatch(textToHtml('<script>x</script>', {}, '#000'), /<script>/);
});

test('plain and WhatsApp text', () => {
  assert.equal(toPlain('Hi **Rahim**\n{items_table}\n\n\n\nBye'), 'Hi Rahim\n\nBye');
  assert.equal(toWhatsApp('Code **EID15**'), 'Code *EID15*');
});

test('sms parts: plain 160/153, Bangla 70/67', () => {
  assert.deepEqual(smsInfo('a'.repeat(160)), { length: 160, unicode: false, segments: 1 });
  assert.equal(smsInfo('a'.repeat(161)).segments, 2);
  assert.equal(smsInfo('আ'.repeat(70)).segments, 1);
  assert.equal(smsInfo('আ'.repeat(71)).segments, 2);
});

test('channel choice: email first, else automatic, else one click', () => {
  const a = { ...DEFAULT_SETTINGS.automations.order_shipped };
  const ready = { EMAIL: 'AUTO', SMS: 'MANUAL', WHATSAPP: 'MANUAL' } as const;
  assert.deepEqual(pickChannels(a, { email: 'a@b.co', phone: '8801712345678' }, ready), ['EMAIL']);
  assert.deepEqual(pickChannels(a, { email: null, phone: '8801712345678' }, ready), ['WHATSAPP']);
  assert.deepEqual(pickChannels(a, { email: null, phone: '8801712345678' }, { ...ready, SMS: 'AUTO' }), ['SMS']);
  assert.deepEqual(pickChannels(a, { email: null, phone: null }, ready), []);
  assert.deepEqual(pickChannels({ ...a, mode: 'all' }, { email: 'a@b.co', phone: '8801712345678' }, ready), ['EMAIL', 'WHATSAPP', 'SMS']);
  assert.deepEqual(pickChannels({ ...a, channels: { EMAIL: false, SMS: false, WHATSAPP: true } }, { email: 'a@b.co', phone: '8801712345678' }, ready), ['WHATSAPP']);
});

test('quiet hours (Dhaka time)', () => {
  const q = { enabled: true, start: '22:00', end: '09:00' };
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 4, h - 6, m)); // Dhaka h:m
  assert.equal(outsideQuietHours(at(12), q).getTime(), at(12).getTime());
  assert.equal(outsideQuietHours(at(23, 30), q).getTime(), at(33).getTime()); // 09:00 next day
  assert.equal(outsideQuietHours(at(3), q).getTime(), at(9).getTime());
  assert.equal(outsideQuietHours(at(23), { ...q, enabled: false }).getTime(), at(23).getTime());
});
