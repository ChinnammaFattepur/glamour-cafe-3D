import test from 'node:test';
import assert from 'node:assert/strict';
import {
  capturePosPayment, createPosSimulatedTransaction, getPosOrder, openPosSession,
  recordPosCashPayout,
} from './adminPos.js';

test('POS cash capture sends amount received and the stable idempotency key', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url, 'http://localhost'), options });
    return { ok: true, status: 201, json: async () => ({ order: { id: 'pos/1', payment: { status: 'PAID' } }, payment: { amountMinor: 12500, amountReceivedMinor: 15000, changeDueMinor: 2500 }, replayed: false }) };
  };
  try {
    const result = await capturePosPayment('pos/1', 15000, 'pos-payment-idempotency-001');
    assert.equal(result.payment.changeDueMinor, 2500);
    assert.equal(calls[0].url.pathname, '/api/admin/pos/orders/pos%2F1/payments');
    assert.equal(calls[0].options.headers['Idempotency-Key'], 'pos-payment-idempotency-001');
    assert.equal(calls[0].options.headers['X-Glamour-Admin'], '1');
    assert.deepEqual(JSON.parse(calls[0].options.body), { amountReceivedMinor: 15000 });

    const failedFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ message: 'Cash received is less than the order total.' }) });
    await assert.rejects(capturePosPayment('pos/1', 10000, 'pos-payment-idempotency-002'), error => error.status === 400);
    globalThis.fetch = failedFetch;

    await getPosOrder('pos/1');
    assert.equal(calls[1].url.pathname, '/api/admin/pos/orders/pos%2F1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('POS shift modes, cash payouts, and simulation transactions send mode and idempotency headers', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url, 'http://localhost'), options });
    return { ok: true, status: 201, json: async () => ({ session: { id: 'shift/1', mode: 'PHYSICAL' } }) };
  };
  try {
    await openPosSession(10000, 'SIMULATION');
    assert.equal(calls[0].url.pathname, '/api/admin/pos/sessions/open');
    assert.deepEqual(JSON.parse(calls[0].options.body), { openingCashMinor: 10000, mode: 'SIMULATION' });

    await recordPosCashPayout('shift/1', { amountMinor: 1500, reason: 'Ice & milk' }, 'pos-payout-idempotency-001');
    assert.equal(calls[1].url.pathname, '/api/admin/pos/sessions/shift%2F1/payouts');
    assert.equal(calls[1].options.headers['Idempotency-Key'], 'pos-payout-idempotency-001');
    assert.deepEqual(JSON.parse(calls[1].options.body), { amountMinor: 1500, reason: 'Ice & milk' });

    await createPosSimulatedTransaction('shift/1', { fulfillment: 'TAKEAWAY', paymentMethod: 'CASH', items: [{ productId: 'latte', quantity: 1 }] }, 'pos-sim-idempotency-001');
    assert.equal(calls[2].url.pathname, '/api/admin/pos/sessions/shift%2F1/simulate-transaction');
    assert.equal(calls[2].options.headers['Idempotency-Key'], 'pos-sim-idempotency-001');
    assert.equal(calls[2].options.headers['X-Glamour-Admin'], '1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
