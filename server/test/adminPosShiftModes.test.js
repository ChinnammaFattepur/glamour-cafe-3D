import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { CashierSession } from '../src/models/CashierSession.js';
import { createAdminPosRouter } from '../src/routes/adminPos.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    const closed = new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    server.closeAllConnections();
    await closed;
  }
}

const chain = (value) => ({
  select() { return this; },
  sort() { return this; },
  limit() { return this; },
  skip() { return this; },
  session() { return this; },
  lean: async () => value,
});

function createSessionStore(initial = []) {
  const sessions = new Map(initial.map((doc) => [String(doc._id), structuredClone(doc)]));
  return {
    sessions,
    model: {
      findOne: (filter) => chain(
        [...sessions.values()].find((doc) => (
          (!filter.cashierId || doc.cashierId === filter.cashierId)
          && (!filter.status || doc.status === filter.status)
          && (!filter._id || doc._id === filter._id)
        )) || null,
      ),
      find: (filter = {}) => chain(
        [...sessions.values()].filter((doc) => !filter.cashierId || doc.cashierId === filter.cashierId),
      ),
      findById: (id) => chain(sessions.get(String(id)) || null),
      create: async (doc) => {
        const stored = {
          cashSalesMinor: 0,
          digitalSalesMinor: 0,
          refundTotalMinor: 0,
          cashRefundsMinor: 0,
          cashPayoutsMinor: 0,
          cashPayouts: [],
          simulatedCashSalesMinor: 0,
          simulatedTransactions: [],
          expectedCashMinor: doc.openingCashMinor || 0,
          actualCashMinor: null,
          cashDifferenceMinor: null,
          closedAt: null,
          ...structuredClone(doc),
        };
        sessions.set(String(stored._id), stored);
        return structuredClone(stored);
      },
      findOneAndUpdate: (filter, update) => ({
        lean: async () => {
          const current = sessions.get(String(filter._id));
          if (!current) return null;
          if (filter.status && current.status !== filter.status) return null;
          if (filter.cashierId && current.cashierId !== filter.cashierId) return null;
          if (filter.mode?.$ne && current.mode === filter.mode.$ne) return null;
          if (typeof filter.mode === 'string' && current.mode !== filter.mode) return null;
          if (filter['cashPayouts.idempotencyKey']?.$ne) {
            const key = filter['cashPayouts.idempotencyKey'].$ne;
            if ((current.cashPayouts || []).some((entry) => entry.idempotencyKey === key)) return null;
          }
          if (filter['simulatedTransactions.idempotencyKey']?.$ne) {
            const key = filter['simulatedTransactions.idempotencyKey'].$ne;
            if ((current.simulatedTransactions || []).some((entry) => entry.idempotencyKey === key)) return null;
          }
          const next = structuredClone(current);
          if (update.$push) {
            for (const [field, value] of Object.entries(update.$push)) {
              next[field] = [...(next[field] || []), structuredClone(value)];
            }
          }
          if (update.$inc) {
            for (const [field, amount] of Object.entries(update.$inc)) {
              next[field] = (next[field] || 0) + amount;
            }
          }
          if (update.$set) {
            Object.assign(next, structuredClone(update.$set));
          }
          sessions.set(String(next._id), next);
          return structuredClone(next);
        },
      }),
    },
  };
}

const adminHeaders = (extra = {}) => ({
  Origin: 'http://localhost:5173',
  'X-Glamour-Admin': '1',
  'Content-Type': 'application/json',
  ...extra,
});

test('CashierSession schema preserves optional mode for legacy records and validates payout & simulation entries', () => {
  const legacy = new CashierSession({
    _id: 'legacy-1',
    cashierId: 'cashier-1',
    cashierName: 'Legacy Cashier',
    status: 'OPEN',
    openingCashMinor: 5000,
  });
  assert.equal(legacy.validateSync(), undefined);
  assert.equal(legacy.mode, undefined);

  const physical = new CashierSession({
    _id: 'phys-1',
    cashierId: 'cashier-1',
    cashierName: 'Physical Cashier',
    status: 'OPEN',
    mode: 'PHYSICAL',
    openingCashMinor: 10000,
    cashPayoutsMinor: 1500,
    cashPayouts: [{
      id: 'PAYOUT-1',
      idempotencyKey: 'payout-key-00000001',
      amountMinor: 1500,
      reason: 'Ice delivery',
      recordedBy: 'cashier-1',
    }],
  });
  assert.equal(physical.validateSync(), undefined);

  const simulation = new CashierSession({
    _id: 'sim-1',
    cashierId: 'cashier-1',
    cashierName: 'Sim Cashier',
    status: 'OPEN',
    mode: 'SIMULATION',
    openingCashMinor: 0,
    simulatedCashSalesMinor: 24690,
    simulatedTransactions: [{
      id: 'SIM-1',
      idempotencyKey: 'sim-key-0000000001',
      requestHash: 'a'.repeat(64),
      amountMinor: 24690,
      itemCount: 2,
      recordedBy: 'cashier-1',
    }],
  });
  assert.equal(simulation.validateSync(), undefined);
});

test('legacy sessions without mode remain readable as LEGACY and close accurately', async () => {
  const store = createSessionStore([{
    _id: 'legacy-shift-1',
    cashierId: 'cashier-1',
    cashierName: 'Legacy Staff',
    status: 'OPEN',
    openingCashMinor: 10000,
    openedAt: new Date('2026-12-30T08:00:00Z'),
  }]);
  const paymentEntries = {
    aggregate: async () => [
      { _id: { kind: 'CAPTURE', method: 'CASH' }, amountMinor: 4000 },
      { _id: { kind: 'REFUND', method: 'CASH' }, amountMinor: 500 },
    ],
  };

  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'cashier-1', name: 'Legacy Staff', role: 'CASHIER' }; next(); },
    cashierSessions: store.model,
    paymentEntries,
    checkOpenCashierIndex: async () => true,
  }));

  await withServer(app, async (base) => {
    const current = await fetch(`${base}/api/admin/pos/sessions/current`);
    assert.equal(current.status, 200);
    const currentData = await current.json();
    assert.equal(currentData.session.mode, 'LEGACY');
    assert.equal(currentData.session.isLegacy, true);
    assert.equal(currentData.session.cashSalesMinor, 4000);
    assert.equal(currentData.session.cashRefundsMinor, 500);
    assert.equal(currentData.session.expectedCashMinor, 13500);

    const closed = await fetch(`${base}/api/admin/pos/sessions/legacy-shift-1/close`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ actualCashMinor: 13500 }),
    });
    assert.equal(closed.status, 200);
    const closedData = await closed.json();
    assert.equal(closedData.session.mode, 'LEGACY');
    assert.equal(closedData.session.expectedCashMinor, 13500);
    assert.equal(closedData.session.cashDifferenceMinor, 0);
  });
});

test('Physical Cash Mode supports idempotent payouts, drawer balance checks, and accurate closing', async () => {
  const store = createSessionStore();
  let currentActor = { id: 'cashier-1', name: 'Cashier One', role: 'CASHIER' };
  const paymentEntries = {
    aggregate: async () => [
      { _id: { kind: 'CAPTURE', method: 'CASH' }, amountMinor: 5000 },
      { _id: { kind: 'CAPTURE', method: 'UPI' }, amountMinor: 2000 },
      { _id: { kind: 'REFUND', method: 'CASH' }, amountMinor: 500 },
    ],
  };

  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = currentActor; next(); },
    cashierSessions: store.model,
    paymentEntries,
    checkOpenCashierIndex: async () => true,
  }));

  await withServer(app, async (base) => {
    const invalidMode = await fetch(`${base}/api/admin/pos/sessions/open`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ openingCashMinor: 10000, mode: 'TRAINING' }),
    });
    assert.equal(invalidMode.status, 400);

    const opened = await fetch(`${base}/api/admin/pos/sessions/open`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ openingCashMinor: 10000, mode: 'PHYSICAL' }),
    });
    assert.equal(opened.status, 201);
    const openedSession = (await opened.json()).session;
    assert.equal(openedSession.mode, 'PHYSICAL');
    assert.equal(openedSession.isLegacy, false);

    // Live drawer = 10000 + 5000 - 500 = 14500. Reject payout exceeding drawer.
    const excessive = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/payouts`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payout-excessive-0001' }),
      body: JSON.stringify({ amountMinor: 15000, reason: 'Too large' }),
    });
    assert.equal(excessive.status, 409);

    // Ownership check for another cashier.
    currentActor = { id: 'cashier-2', name: 'Other Cashier', role: 'CASHIER' };
    const foreign = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/payouts`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payout-foreign-00001' }),
      body: JSON.stringify({ amountMinor: 1000, reason: 'Milk' }),
    });
    assert.equal(foreign.status, 403);
    currentActor = { id: 'cashier-1', name: 'Cashier One', role: 'CASHIER' };

    const payout = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/payouts`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payout-valid-key-0001' }),
      body: JSON.stringify({ amountMinor: 1500, reason: 'Fresh milk & ice' }),
    });
    assert.equal(payout.status, 201);
    const payoutData = await payout.json();
    assert.equal(payoutData.replayed, false);
    assert.equal(payoutData.session.cashPayoutsMinor, 1500);
    assert.equal(payoutData.session.expectedCashMinor, 13000);
    assert.equal(payoutData.session.cashPayouts.length, 1);

    const replay = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/payouts`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payout-valid-key-0001' }),
      body: JSON.stringify({ amountMinor: 1500, reason: 'Fresh milk & ice' }),
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).replayed, true);

    const conflict = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/payouts`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payout-valid-key-0001' }),
      body: JSON.stringify({ amountMinor: 2000, reason: 'Fresh milk & ice' }),
    });
    assert.equal(conflict.status, 409);

    // Simulated transaction endpoint must reject PHYSICAL shift.
    const simOnPhysical = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/simulate-transaction`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'sim-on-physical-0001' }),
      body: JSON.stringify({ fulfillment: 'TAKEAWAY', paymentMethod: 'CASH', items: [{ productId: 'latte', quantity: 1 }] }),
    });
    assert.equal(simOnPhysical.status, 409);

    const closed = await fetch(`${base}/api/admin/pos/sessions/${openedSession.id}/close`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ actualCashMinor: 12800 }),
    });
    assert.equal(closed.status, 200);
    const closedSession = (await closed.json()).session;
    assert.equal(closedSession.cashSalesMinor, 5000);
    assert.equal(closedSession.digitalSalesMinor, 2000);
    assert.equal(closedSession.refundTotalMinor, 500);
    assert.equal(closedSession.cashRefundsMinor, 500);
    assert.equal(closedSession.cashPayoutsMinor, 1500);
    assert.equal(closedSession.expectedCashMinor, 13000);
    assert.equal(closedSession.cashDifferenceMinor, -200);
  });
});

test('Simulation Mode prices server-side, replays idempotently, isolates live orders/payments/ledger, and closes cleanly', async () => {
  const store = createSessionStore();
  let orderCreateCalls = 0;
  let paymentCreateCalls = 0;
  let notificationCalls = 0;
  const products = [{ _id: 'latte', name: 'Cafe Latte', price: 123.45, isActive: true }];
  const orders = {
    findById: () => chain(null),
    findOne: () => chain({
      _id: 'existing-order-1',
      channel: 'POS',
      cashierId: 'cashier-1',
      cashierSessionId: 'sim-session-placeholder',
      payment: { method: 'CASH', status: 'DUE' },
      total: 123.45,
      pricing: { grandTotalMinor: 12345 },
    }),
    create: async () => { orderCreateCalls += 1; return {}; },
  };
  const paymentEntries = {
    aggregate: async () => { throw new Error('Simulation Mode must not query PaymentLedgerEntry.'); },
    findOne: () => chain(null),
    create: async () => { paymentCreateCalls += 1; },
  };
  const sessionTx = {
    async withTransaction(work) { await work(); },
    async endSession() {},
  };

  const app = express();
  app.use(express.json());
  app.use('/api/admin/pos', createAdminPosRouter({
    allowedOrigins: ['http://localhost:5173'],
    authenticate: (req, _res, next) => { req.admin = { id: 'cashier-1', name: 'Sim Cashier', role: 'CASHIER' }; next(); },
    menuItems: { find: () => chain(products) },
    orders,
    cashierSessions: store.model,
    paymentEntries,
    startSession: async () => sessionTx,
    checkOpenCashierIndex: async () => true,
    notifyPaymentCaptured: async () => { notificationCalls += 1; },
  }));

  await withServer(app, async (base) => {
    const opened = await fetch(`${base}/api/admin/pos/sessions/open`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ mode: 'SIMULATION', openingCashMinor: 5000 }),
    });
    assert.equal(opened.status, 201);
    const simSession = (await opened.json()).session;
    assert.equal(simSession.mode, 'SIMULATION');
    assert.equal(simSession.expectedCashMinor, 5000);

    // Live order creation must be blocked in Simulation Mode.
    const liveOrder = await fetch(`${base}/api/admin/pos/orders`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'live-order-blocked-001' }),
      body: JSON.stringify({ fulfillment: 'TAKEAWAY', paymentMethod: 'CASH', items: [{ productId: 'latte', quantity: 1 }] }),
    });
    assert.equal(liveOrder.status, 409);
    assert.equal(orderCreateCalls, 0);

    // Physical cash payouts must be blocked in Simulation Mode.
    const payoutBlocked = await fetch(`${base}/api/admin/pos/sessions/${simSession.id}/payouts`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payout-blocked-sim-001' }),
      body: JSON.stringify({ amountMinor: 500, reason: 'Blocked' }),
    });
    assert.equal(payoutBlocked.status, 409);

    // Live payment capture on a session that is in Simulation Mode must be blocked.
    const storedSim = store.sessions.get(simSession.id);
    orders.findOne = () => chain({
      _id: 'existing-order-1',
      channel: 'POS',
      cashierId: 'cashier-1',
      cashierSessionId: storedSim._id,
      payment: { method: 'CASH', status: 'DUE' },
      total: 123.45,
      pricing: { grandTotalMinor: 12345 },
    });
    const paymentBlocked = await fetch(`${base}/api/admin/pos/orders/existing-order-1/payments`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'payment-blocked-sim-01' }),
      body: JSON.stringify({ amountReceivedMinor: 15000 }),
    });
    assert.equal(paymentBlocked.status, 409);
    assert.equal(paymentCreateCalls, 0);

    const simBody = {
      fulfillment: 'TAKEAWAY',
      paymentMethod: 'CASH',
      items: [{ productId: 'latte', quantity: 2 }],
      cashReceivedMinor: 30000,
      total: 1,
    };
    const simulated = await fetch(`${base}/api/admin/pos/sessions/${simSession.id}/simulate-transaction`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'sim-tx-key-00000001' }),
      body: JSON.stringify(simBody),
    });
    assert.equal(simulated.status, 201);
    const simData = await simulated.json();
    assert.equal(simData.replayed, false);
    assert.equal(simData.simulatedOrder.total, 246.9);
    assert.equal(simData.simulatedOrder.payment.status, 'SIMULATED');
    assert.equal(simData.simulatedOrder.payment.changeDueMinor, 5310);
    assert.equal(simData.session.simulatedCashSalesMinor, 24690);
    assert.equal(simData.session.simulatedTransactionCount, 1);
    assert.equal(simData.session.expectedCashMinor, 29690);
    assert.equal(orderCreateCalls, 0);
    assert.equal(paymentCreateCalls, 0);
    assert.equal(notificationCalls, 0);

    const replay = await fetch(`${base}/api/admin/pos/sessions/${simSession.id}/simulate-transaction`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'sim-tx-key-00000001' }),
      body: JSON.stringify(simBody),
    });
    assert.equal(replay.status, 200);
    const replayData = await replay.json();
    assert.equal(replayData.replayed, true);
    assert.equal(replayData.session.simulatedCashSalesMinor, 24690);
    assert.equal(replayData.session.simulatedTransactionCount, 1);

    const conflict = await fetch(`${base}/api/admin/pos/sessions/${simSession.id}/simulate-transaction`, {
      method: 'POST',
      headers: adminHeaders({ 'Idempotency-Key': 'sim-tx-key-00000001' }),
      body: JSON.stringify({ ...simBody, items: [{ productId: 'latte', quantity: 1 }] }),
    });
    assert.equal(conflict.status, 409);

    const closed = await fetch(`${base}/api/admin/pos/sessions/${simSession.id}/close`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ actualCashMinor: 29690 }),
    });
    assert.equal(closed.status, 200);
    const closedData = await closed.json();
    assert.equal(closedData.session.status, 'CLOSED');
    assert.equal(closedData.session.cashSalesMinor, 0);
    assert.equal(closedData.session.simulatedCashSalesMinor, 24690);
    assert.equal(closedData.session.expectedCashMinor, 29690);
    assert.equal(closedData.session.cashDifferenceMinor, 0);
  });
});
