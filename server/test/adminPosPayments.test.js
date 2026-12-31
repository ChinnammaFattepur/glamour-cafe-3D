import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createAdminPosRouter } from '../src/routes/adminPos.js';

function fixture({ role = 'STAFF', cashierId = 'cashier-1', failLedger = false } = {}) {
  const order = {
    _id: 'pos-order-1', orderNumber: 'GC-POS-1', channel: 'POS',
    cashierId: 'cashier-1', cashierSessionId: 'shift-1',
    customer: { name: 'Walk-in Customer', phone: '' }, fulfillment: 'TAKEAWAY',
    items: [{ productId: 'latte', name: 'Cafe Latte', unitPrice: 125, quantity: 1, lineTotalMinor: 12500 }],
    total: 125, pricing: { currency: 'INR', subtotalMinor: 12500, discountMinor: 0, taxMinor: 0, grandTotalMinor: 12500 },
    payment: { method: 'CASH', status: 'DUE' }, status: 'RECEIVED', statusHistory: [],
  };
  const entries = new Map();
  const orders = {
    findOne: filter => query(() => filter._id === order._id && filter.channel === 'POS' ? structuredClone(order) : null),
    findOneAndUpdate: (filter, update) => query(() => {
      if (order._id !== filter._id || order.payment.status !== filter['payment.status']) return null;
      order.payment.status = update.$set['payment.status'];
      order.statusHistory.push(update.$push.statusHistory);
      return structuredClone(order);
    }),
  };
  const paymentEntries = {
    findOne: filter => query(() => [...entries.values()].find(entry => entry.idempotencyKey === filter.idempotencyKey) || null),
    async create(docs) {
      if (failLedger) throw new Error('simulated ledger write failure');
      for (const doc of docs) {
        if ([...entries.values()].some(entry => entry.idempotencyKey === doc.idempotencyKey) || entries.has(doc._id)) {
          throw Object.assign(new Error('duplicate key'), { code: 11000 });
        }
        entries.set(doc._id, { ...doc });
      }
      return docs;
    },
  };
  const cashierSessions = {
    findOne: filter => query(() => filter._id === 'shift-1' && filter.cashierId === 'cashier-1' && filter.status === 'OPEN'
      ? { _id: 'shift-1', cashierId: 'cashier-1', status: 'OPEN' } : null),
  };
  let transactionTail = Promise.resolve();
  const session = {
    async withTransaction(work) {
      const previous = transactionTail;
      let release;
      transactionTail = new Promise(resolve => { release = resolve; });
      await previous;
      const previousOrder = structuredClone(order);
      const previousEntries = structuredClone([...entries]);
      try { await work(); }
      catch (error) {
        Object.assign(order, previousOrder);
        entries.clear();
        previousEntries.forEach(([id, entry]) => entries.set(id, entry));
        throw error;
      } finally { release(); }
    },
    async endSession() {},
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    authenticate: (req, _res, next) => { req.admin = { id: cashierId, name: 'Cashier', email: 'cashier@test.local', role }; next(); },
    allowedOrigins: ['http://localhost:5173'],
    orders,
    cashierSessions,
    paymentEntries,
    startSession: async () => session,
    notifyPaymentCaptured: async () => {},
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ message: 'Payment recording failed.' }));
  const server = app.listen(0, '127.0.0.1');
  const url = new Promise(resolve => server.once('listening', () => resolve(`http://127.0.0.1:${server.address().port}/api/admin/pos/orders/${order._id}/payments`)));
  const submit = async (key, amountReceivedMinor) => fetch(await url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Glamour-Admin': '1', 'Idempotency-Key': key },
    body: JSON.stringify({ amountReceivedMinor }),
  });
  return { order, entries, submit, close: () => new Promise(resolve => server.close(resolve)) };
}

function query(read) {
  const value = { session() { return this; }, select() { return this; }, lean: async () => read() };
  return value;
}

test('cash capture records the trusted due, received amount and change, then replays safely', async t => {
  const api = fixture();
  t.after(api.close);
  const key = 'cash-capture-idempotency-0001';
  const first = await api.submit(key, 15000);
  const firstBody = await first.json();
  assert.equal(first.status, 201);
  assert.equal(firstBody.order.payment.status, 'PAID');
  assert.equal(firstBody.payment.amountMinor, 12500);
  assert.equal(firstBody.payment.amountReceivedMinor, 15000);
  assert.equal(firstBody.payment.changeDueMinor, 2500);
  assert.equal(api.entries.size, 1);
  assert.equal(api.order.statusHistory.at(-1).newStatus, 'PAID');

  const retry = await api.submit(key, 15000);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).replayed, true);
  assert.equal(api.entries.size, 1);
});

test('simultaneous duplicate cash capture requests create one ledger entry', async t => {
  const api = fixture();
  t.after(api.close);
  const key = 'cash-concurrent-payment-key-01';
  const responses = await Promise.all([api.submit(key, 13000), api.submit(key, 13000)]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
  assert.equal(api.entries.size, 1);
  assert.equal(api.order.payment.status, 'PAID');
});

test('exact cash payment records zero change and insufficient or invalid amounts do not settle', async t => {
  const exact = fixture();
  t.after(exact.close);
  const response = await exact.submit('cash-exact-payment-key-0001', 12500);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).payment.changeDueMinor, 0);

  const short = fixture();
  t.after(short.close);
  assert.equal((await short.submit('cash-insufficient-key-001', 12499)).status, 400);
  assert.equal(short.order.payment.status, 'DUE');
  assert.equal(short.entries.size, 0);

  const invalid = await short.submit('cash-invalid-amount-key-001', 12500.5);
  assert.equal(invalid.status, 400);
  assert.equal(short.order.payment.status, 'DUE');
  assert.equal(short.entries.size, 0);
});

test('a different key cannot capture an already-paid order and staff cannot capture another cashier order', async t => {
  const paid = fixture({ role: 'MANAGER' });
  t.after(paid.close);
  assert.equal((await paid.submit('cash-first-payment-key-001', 12500)).status, 201);
  assert.equal((await paid.submit('cash-second-payment-key-01', 12500)).status, 409);
  assert.equal(paid.entries.size, 1);

  const denied = fixture({ role: 'STAFF', cashierId: 'other-cashier' });
  t.after(denied.close);
  assert.equal((await denied.submit('cash-unauthorized-key-001', 12500)).status, 403);
  assert.equal(denied.entries.size, 0);
  assert.equal(denied.order.payment.status, 'DUE');
});

test('ledger failure leaves the order due and creates no successful payment record', async t => {
  const api = fixture({ failLedger: true });
  t.after(api.close);
  const response = await api.submit('cash-ledger-failure-key-001', 12500);
  assert.equal(response.status, 500);
  assert.equal(api.order.payment.status, 'DUE');
  assert.equal(api.entries.size, 0);
});

test('STAFF may record only own cashier orders; UPI is not settled by cash capture', async t => {
  const ownerOrder = fixture({ role: 'OWNER' });
  t.after(ownerOrder.close);
  ownerOrder.order.payment.method = 'UPI';
  const digital = await ownerOrder.submit('upi-without-provider-ref-001', 12500);
  assert.equal(digital.status, 409);
  assert.equal(ownerOrder.order.payment.status, 'DUE');
  assert.equal(ownerOrder.entries.size, 0);
});
