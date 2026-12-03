// Reading DGePay's answers and the callback. No database, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyDgepayStatus, orderAfterPayment, txnIdFrom } from '../src/modules/Checkout/dgepayStatus';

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
