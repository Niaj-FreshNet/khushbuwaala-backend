// Reading DGePay's answers and the callback. No database, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import CryptoJS from 'crypto-js';
import { bankTxnIdFrom, classifyDgepayStatus, orderAfterPayment, readStatusReply, sealedDataFrom, txnIdFrom } from '../src/modules/Checkout/dgepayStatus';
import type { DgepayReply } from '../src/modules/Checkout/checkout.service';

// The gateway reads these when it is loaded and when it decrypts. Test values only.
const SECRET = 'test-secret-0123456789';
process.env.DGEPAY_BASE_URL = 'http://127.0.0.1:1';
process.env.DGEPAY_SECRET_KEY = SECRET;
// loaded with require: it must come after the lines above
const { dgepayGateway } = require('../src/modules/Checkout/checkout.service') as typeof import('../src/modules/Checkout/checkout.service');
const decrypt = (sealed: string) => dgepayGateway.decryptPayload(sealed);
const seal = (value: unknown) =>
  CryptoJS.AES.encrypt(JSON.stringify(value), CryptoJS.enc.Utf8.parse(SECRET.substring(0, 16)), {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  }).toString();

// The shape DGePay really answered with on a live payment (2026-12-05); ids made up.
const livePaid: DgepayReply = {
  status_code: 200,
  data: {
    message: 'TRANSACTION SUCCESS',
    status_code: '3',
    amount: 10,
    unique_txn_id: '1770000000000',
    txn_id: 'T1',
    txn_number: 'N1',
    payment_method: 'bKash',
    third_party_txn_number: 'B1',
  },
};
const liveUnpaid: DgepayReply = { success: 0, error: ['Payment gateway transaction data not found for given id'] };
const withData = (patch: DgepayReply): DgepayReply => ({ ...livePaid, data: { ...(livePaid.data as DgepayReply), ...patch } });

test("DGePay's real success answer is paid, with the amount check kept", () => {
  assert.equal(classifyDgepayStatus(livePaid, 10).outcome, 'paid');
  assert.equal(classifyDgepayStatus(livePaid, 1020).outcome, 'unclear');
  assert.equal(bankTxnIdFrom(livePaid), 'B1');
});

test("DGePay's real failure answer is failed, only with both its message and code", () => {
  assert.equal(classifyDgepayStatus(withData({ message: 'TRANSACTION FAILED', status_code: '4' }), 10).outcome, 'failed');
  assert.equal(classifyDgepayStatus(withData({ message: 'TRANSACTION FAILED', status_code: '3' }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ status_code: '4' }), 10).outcome, 'unclear');
});

test('anything short of that stays unclear', () => {
  assert.equal(classifyDgepayStatus(liveUnpaid, 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ status_code: '1' }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ status_code: undefined }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ message: 'TRANSACTION PENDING' }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ message: 'TRANSACTION NOT SUCCESS' }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ message: undefined }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(withData({ transaction_status: 'FAILED' }), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus({ status_code: 200, message: 'TRANSACTION SUCCESS' }, 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(readStatusReply('<html>502 Bad Gateway</html>', decrypt), 10).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(readStatusReply('', decrypt), 10).outcome, 'unclear');
});

test('a status answer is read whether it is plain, sealed, or sealed inside data', () => {
  const bodies = [JSON.stringify(livePaid), seal(livePaid), JSON.stringify({ status_code: 200, data: seal(livePaid.data) }), livePaid];
  for (const body of bodies) assert.deepEqual(readStatusReply(body, decrypt), livePaid);
  assert.deepEqual(readStatusReply(JSON.stringify(liveUnpaid), decrypt), liveUnpaid);
});

test('the sealed data in the return address decrypts although "+" arrives as a space', () => {
  let sealed = '';
  let n = 0;
  while (!sealed.includes('+')) sealed = seal({ unique_txn_id: String(++n) });
  const arrived = new URLSearchParams(`data=${sealed}`).get('data') as string;
  assert.ok(arrived.includes(' '));
  for (const found of [sealedDataFrom({ data: arrived }, {}), sealedDataFrom({}, { data: arrived }), sealedDataFrom({}, arrived)]) {
    assert.equal(txnIdFrom(decrypt(found)), String(n));
  }
  assert.equal(sealedDataFrom({ data: 'short' }, undefined), '');
});

test('paid only on an explicit success with the full amount', () => {
  assert.equal(classifyDgepayStatus({ data: { transaction_status: 'SUCCESS', amount: 1020 } }, 1020).outcome, 'paid');
  assert.equal(classifyDgepayStatus({ data: { status: 'Completed' } }, 500).outcome, 'paid');
  // less money than the order: a person must look
  assert.equal(classifyDgepayStatus({ data: { transaction_status: 'SUCCESS', amount: 500 } }, 1020).outcome, 'unclear');
});

test('failed and unclear answers', () => {
  assert.equal(classifyDgepayStatus({ data: { transaction_status: 'FAILED' } }, 100).outcome, 'failed');
  assert.equal(classifyDgepayStatus({ transaction_status: 'cancelled' }, 100).outcome, 'failed');
  assert.equal(classifyDgepayStatus({ data: { transaction_status: 'PENDING' } }, 100).outcome, 'unclear');
  assert.equal(classifyDgepayStatus({ status_code: 200 }, 100).outcome, 'unclear');
  assert.equal(classifyDgepayStatus(undefined, 100).outcome, 'unclear');
});

test('the transaction id is found under any of the names, also inside decrypted data', () => {
  assert.equal(txnIdFrom({ unique_txn_id: '177' }), '177');
  assert.equal(txnIdFrom({}, { transaction_id: '178' }), '178');
  assert.equal(txnIdFrom(undefined, 'text', { data: { txn_id: 179 } }), '179');
  assert.equal(txnIdFrom({ status: 'ok' }, {}), null);
});

test('a confirmed payment never moves an order backwards or pays it twice', () => {
  assert.deepEqual(orderAfterPayment({ isPaid: false, status: 'PENDING' }), { isPaid: true, method: 'DGEPAY', status: 'PROCESSING' });
  assert.deepEqual(orderAfterPayment({ isPaid: false, status: 'SHIPPED' }), { isPaid: true, method: 'DGEPAY' });
  assert.equal(orderAfterPayment({ isPaid: true, status: 'DELIVERED' }), null);
});
