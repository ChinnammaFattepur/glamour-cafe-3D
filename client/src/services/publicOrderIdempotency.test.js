import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPublicOrderIdempotencyKey,
  getOrCreatePublicOrderIdempotencyKey,
  isPublicOrderIdempotencyKey,
} from './publicOrderIdempotency.js';
import { createOrder } from './orders.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test('a checkout reuses its stored key until successful completion clears it', () => {
  const storage = memoryStorage();
  const keys = [
    'b4d63e61-3ee7-401e-b954-8ee926ae5c13',
    '6f595912-f12b-4ee4-bfca-a0e6dd82fe83',
  ];
  let created = 0;
  const createKey = () => keys[created++];

  const firstAttempt = getOrCreatePublicOrderIdempotencyKey({ storage, createKey });
  const retry = getOrCreatePublicOrderIdempotencyKey({ storage, createKey });
  assert.equal(firstAttempt, keys[0]);
  assert.equal(retry, firstAttempt);
  assert.equal(created, 1);

  clearPublicOrderIdempotencyKey({ storage });
  assert.equal(getOrCreatePublicOrderIdempotencyKey({ storage, createKey }), keys[1]);
});

test('invalid stored keys are replaced and unavailable storage still produces a valid key', () => {
  clearPublicOrderIdempotencyKey({ storage: null });
  const storage = memoryStorage();
  storage.setItem('glamour-cafe-pending-online-order-key-v1', 'invalid');
  const key = '1bc80a2e-d956-4eba-94c4-4340f51acac5';
  assert.equal(getOrCreatePublicOrderIdempotencyKey({ storage, createKey: () => key }), key);
  assert.equal(isPublicOrderIdempotencyKey(key), true);
  assert.equal(isPublicOrderIdempotencyKey('invalid'), false);
  clearPublicOrderIdempotencyKey({ storage: null });
  let fallbackCreates = 0;
  const fallbackKey = 'c13f5bcb-6e49-487b-a73a-90f44f3ea341';
  const inMemoryFirst = getOrCreatePublicOrderIdempotencyKey({ storage: null, createKey: () => { fallbackCreates += 1; return fallbackKey; } });
  const inMemoryRetry = getOrCreatePublicOrderIdempotencyKey({ storage: null, createKey: () => { fallbackCreates += 1; return key; } });
  assert.equal(inMemoryFirst, fallbackKey);
  assert.equal(inMemoryRetry, fallbackKey);
  assert.equal(fallbackCreates, 1);
});

test('createOrder sends the same checkout key with each retry and rejects missing keys', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 201, json: async () => ({ order: { id: 'ONLINE-test' } }) };
  };
  try {
    const key = '5ef7ce78-c58e-4eb2-a979-5e052ce16bb3';
    const order = { customer: { name: 'Test Customer' }, items: [{ productId: 'latte', quantity: 1 }] };
    await createOrder(order, key);
    await createOrder(order, key);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.headers['Idempotency-Key'], key);
    assert.equal(calls[1].options.headers['Idempotency-Key'], key);
    await assert.rejects(createOrder(order), error => error.status === 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
