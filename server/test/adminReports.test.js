import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAdminReportsRouter, reportDateRange } from '../src/routes/adminReports.js';

async function withServer(app, run) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

function chainQuery(result) {
  const promise = Promise.resolve(result);
  promise.sort = () => promise;
  promise.skip = () => promise;
  promise.limit = () => promise;
  promise.select = () => promise;
  promise.lean = async () => result;
  return promise;
}

function reportApp({ inventoryError = null, records = [] } = {}) {
  const inventoryItems = {
    async countDocuments(filter = {}) {
      if (inventoryError) throw inventoryError;
      if (!Object.keys(filter).length) return records.length;
      if (filter.quantityOnHand === 0) return records.filter((item) => item.quantityOnHand === 0).length;
      if (filter.isActive !== undefined) return records.filter((item) => item.isActive === filter.isActive).length;
      return records.filter((item) => item.quantityOnHand > 0 && item.quantityOnHand <= item.minimumQuantity).length;
    },
  };
  const app = express();
  app.use('/api/admin/reports', createAdminReportsRouter({
    inventoryItems,
    orderModel: {
      aggregate: async () => [],
      countDocuments: async () => 0,
      find: () => chainQuery([]),
    },
    menuItems: { countDocuments: async () => 0 },
    menuCategories: { countDocuments: async () => 0 },
    authenticate(req, _res, next) { req.admin = { id: 'staff-test', role: 'STAFF' }; next(); },
  }));
  app.use((error, _req, res, _next) => res.status(503).json({ message: error.message }));
  return app;
}

test('staff can read inventory analytics calculated from saved stock records', async () => {
  const app = reportApp({ records: [
    { quantityOnHand: 0, minimumQuantity: 2, isActive: true },
    { quantityOnHand: 2, minimumQuantity: 3, isActive: true },
    { quantityOnHand: 8, minimumQuantity: 3, isActive: false },
  ] });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/admin/reports/summary?type=inventory&period=30d`);
    const payload = await response.json();
    assert.equal(response.status, 200, payload.message);
    const { availability } = payload;
    assert.deepEqual(availability.inventory, { available: true, itemCount: 3, outOfStock: 1, lowStock: 1, activeItems: 2, inactiveItems: 1, empty: false });
  });
});

test('empty inventory is available with zero counts and database failure returns an API error', async () => {
  await withServer(reportApp(), async (base) => {
    const response = await fetch(`${base}/api/admin/reports/summary?type=inventory`);
    const payload = await response.json();
    assert.equal(response.status, 200, payload.message);
    assert.deepEqual(payload.availability.inventory, { available: true, itemCount: 0, outOfStock: 0, lowStock: 0, activeItems: 0, inactiveItems: 0, empty: true });
  });
  await withServer(reportApp({ inventoryError: new Error('inventory database unavailable') }), async (base) => {
    const response = await fetch(`${base}/api/admin/reports/summary?type=inventory`);
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /inventory database unavailable/);
  });
});

test('reportDateRange enforces Asia/Kolkata boundaries for daily, weekly, monthly, and custom periods', () => {
  // 2026-12-29T19:00:00Z is 2026-12-30T00:30:00+05:30 (IST)
  const istMidnightPlus30 = new Date('2026-12-29T19:00:00.000Z');
  const daily = reportDateRange({ period: 'today' }, istMidnightPlus30, 'Asia/Kolkata');
  assert.equal(daily.startKey, '2026-12-30');
  assert.equal(daily.endKey, '2026-12-30');
  assert.equal(daily.start.toISOString(), '2026-12-29T18:30:00.000Z');
  assert.equal(daily.endExclusive.toISOString(), '2026-12-30T18:30:00.000Z');

  const monthly = reportDateRange({ period: 'month' }, istMidnightPlus30, 'Asia/Kolkata');
  assert.equal(monthly.startKey, '2026-12-01');
  assert.equal(monthly.endKey, '2026-12-30');

  const weekly = reportDateRange({ period: '7d' }, istMidnightPlus30, 'Asia/Kolkata');
  assert.equal(weekly.startKey, '2026-12-24');
  assert.equal(weekly.endKey, '2026-12-30');

  const custom = reportDateRange({ period: 'custom', from: '2026-12-10', to: '2026-12-15' }, istMidnightPlus30, 'Asia/Kolkata');
  assert.equal(custom.dayCount, 6);
  assert.ok(reportDateRange({ period: 'custom', from: '2026-12-15', to: '2026-12-10' }, istMidnightPlus30, 'Asia/Kolkata').error);
  assert.ok(reportDateRange({ period: 'custom', from: '2025-12-01', to: '2026-12-10' }, istMidnightPlus30, 'Asia/Kolkata').error);
});

test('reports API separates revenue from cash collections, computes order/payment/product accuracy, and rejects unauthenticated requests', async () => {
  const prevSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'reports-auth-test-secret-with-32-bytes-minimum';
  try {
    const protectedApp = express();
    protectedApp.use('/api/admin/reports', createAdminReportsRouter({
      orderModel: {}, inventoryItems: {}, menuItems: {}, menuCategories: {},
    }));
    await withServer(protectedApp, async (base) => {
      assert.equal((await fetch(`${base}/api/admin/reports/summary`)).status, 401);
    });
  } finally {
    if (prevSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevSecret;
  }

  let aggregateCall = 0;
  const orderModel = {
    aggregate: async () => {
      aggregateCall += 1;
      if (aggregateCall === 1) {
        return [{
          totalOrders: 5,
          nonCancelledOrders: 4,
          completedOrders: 2,
          pendingOrders: 2,
          cancelledOrders: 1,
          paidOrders: 2,
          dueOrders: 1,
          refundedOrders: 1,
          grossOrderValue: 1000.5,
          collectedRevenue: 600.25,
          outstandingDue: 250.25,
          refundedAmount: 150,
          cancelledOrderValue: 200,
          paidCancelledCount: 0,
          paidCancelledAmount: 0,
          posPaidOrderValue: 400.25,
          onlinePaidOrderValue: 200,
        }];
      }
      if (aggregateCall === 2) {
        return [{ _id: '2026-12-30', orders: 5, cancelledOrders: 1, grossOrderValue: 1000.5, collectedRevenue: 600.25 }];
      }
      if (aggregateCall === 3) {
        return [{ _id: 'Coffee', orderValue: 750.5, revenue: 600.25, units: 4, paidUnits: 3 }];
      }
      if (aggregateCall === 4) {
        return [{ _id: 'latte', name: 'Cafe Latte', categoryName: 'Coffee', units: 4, paidUnits: 3, orderValue: 750.5, revenue: 600.25 }];
      }
      if (aggregateCall === 5) {
        return [
          { _id: 'TAKEAWAY', count: 2, completedCount: 1, cancelledCount: 0, orderValue: 400.25, collectedRevenue: 400.25 },
          { _id: 'DELIVERY', count: 2, completedCount: 1, cancelledCount: 1, orderValue: 350, collectedRevenue: 200 },
          { _id: 'PICKUP', count: 1, completedCount: 0, cancelledCount: 0, orderValue: 250.25, collectedRevenue: 0 },
        ];
      }
      if (aggregateCall === 6) {
        return [
          { _id: 'POS', count: 2, completedCount: 1, cancelledCount: 0, orderValue: 400.25, collectedRevenue: 400.25, dueAmount: 0 },
          { _id: 'ONLINE', count: 3, completedCount: 1, cancelledCount: 1, orderValue: 600.25, collectedRevenue: 200, dueAmount: 250.25 },
        ];
      }
      if (aggregateCall === 7) {
        return [{ _id: { channel: 'POS', method: 'CASH', status: 'PAID' }, count: 2, amount: 400.25 }];
      }
      return [];
    },
    countDocuments: async () => 5,
    find: () => chainQuery([
      {
        _id: 'o-pos',
        orderNumber: 'GC-POS-1',
        customer: { name: 'Walk-in' },
        channel: 'POS',
        fulfillment: 'TAKEAWAY',
        items: [{ name: 'Cafe Latte', quantity: 2 }],
        total: 400.25,
        pricing: { grandTotalMinor: 40025 },
        payment: { status: 'PAID', method: 'CASH' },
        status: 'COMPLETED',
        createdAt: new Date('2026-12-30T05:00:00Z'),
      },
    ]),
  };

  let ledgerAggCall = 0;
  const paymentEntries = {
    aggregate: async () => {
      ledgerAggCall += 1;
      if (ledgerAggCall === 1) {
        return [
          { _id: { kind: 'CAPTURE', method: 'CASH' }, count: 2, amountMinor: 40025 },
          { _id: { kind: 'REFUND', method: 'CASH' }, count: 0, amountMinor: 0 },
        ];
      }
      return [];
    },
    find: () => chainQuery([
      {
        _id: 'PAY-1',
        orderId: 'o-pos',
        cashierSessionId: 'sess-1',
        kind: 'CAPTURE',
        method: 'CASH',
        amountMinor: 40025,
        amountReceivedMinor: 50000,
        changeDueMinor: 9975,
        providerReference: '',
        recordedByRole: 'STAFF',
        occurredAt: new Date('2026-12-30T05:01:00Z'),
      },
    ]),
  };

  const cashierSessions = {
    find: () => chainQuery([
      { status: 'CLOSED', expectedCashMinor: 50025, actualCashMinor: 50025, cashDifferenceMinor: 0 },
      { status: 'CLOSED', mode: 'SIMULATION', expectedCashMinor: 999900, actualCashMinor: 999900, cashDifferenceMinor: 0 },
    ]),
  };

  const app = express();
  app.use('/api/admin/reports', createAdminReportsRouter({
    orderModel,
    paymentEntries,
    cashierSessions,
    inventoryItems: { countDocuments: async () => 0 },
    menuItems: { countDocuments: async () => 8 },
    menuCategories: { countDocuments: async () => 3 },
    authenticate(req, _res, next) { req.admin = { id: 'owner-1', role: 'OWNER' }; next(); },
    now: () => new Date('2026-12-30T06:00:00Z'),
    timeZone: 'Asia/Kolkata',
  }));

  await withServer(app, async (base) => {
    assert.equal((await fetch(`${base}/api/admin/reports/summary?type=bad`)).status, 400);
    assert.equal((await fetch(`${base}/api/admin/reports/summary?period=custom`)).status, 400);

    const res = await fetch(`${base}/api/admin/reports/summary?type=payments&period=today`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.period.timeZone, 'Asia/Kolkata');
    assert.equal(data.summary.collectedRevenue, 600.25);
    assert.equal(data.summary.grossOrderValue, 1000.5);
    assert.equal(data.summary.outstandingDue, 250.25);
    assert.equal(data.summary.refundedAmount, 150);
    assert.equal(data.summary.cancelledOrderValue, 200);
    assert.equal(data.summary.averageOrderValue, 250.13);
    assert.equal(data.summary.paidAverageOrderValue, 300.13);
    assert.equal(data.ordersBreakdown.totalOrders, 5);
    assert.equal(data.ordersBreakdown.completedOrders, 2);
    assert.equal(data.ordersBreakdown.pendingOrders, 2);
    assert.equal(data.ordersBreakdown.cancelledOrders, 1);
    assert.equal(data.ordersBreakdown.pickupVsDelivery.delivery, 2);
    assert.equal(data.paymentsReport.cashCollections.netAmount, 400.25);
    assert.equal(data.paymentsReport.upiCollections.verifiedRecordsExist, false);
    assert.equal(data.paymentsReport.upiCollections.amount, 0);
    assert.equal(data.paymentsReport.onlineCardCollections.verifiedRecordsExist, false);
    assert.equal(data.paymentsReport.onlineCardCollections.onlineMarkedPaidTotal, 200);
    assert.equal(data.paymentsReport.paymentFailures.available, false);
    assert.equal(data.paymentsReport.reconciliation.posLedgerVariance, 0);
    assert.equal(data.paymentsReport.reconciliation.cashierSessions.expectedCash, 500.25);
    assert.equal(data.products[0].units, 4);
    assert.equal(data.orders[0].amount, 400.25);
    assert.equal(data.orders[0].channel, 'POS');
  });
});

test('inventory report loads current stock items, adjustments, and recipe-based consumption', async () => {
  const inventoryItems = {
    countDocuments: async () => 2,
    find: () => chainQuery([
      { _id: 'beans', name: 'Coffee Beans', category: 'Coffee', baseUnit: 'g', quantityOnHand: 0, minimumQuantity: 200, isActive: true },
      { _id: 'milk', name: 'Whole Milk', category: 'Dairy', baseUnit: 'ml', quantityOnHand: 150, minimumQuantity: 300, isActive: true },
    ]),
  };
  let mvAgg = 0;
  const inventoryMovements = {
    aggregate: async () => {
      mvAgg += 1;
      if (mvAgg === 1) {
        return [
          { _id: 'STOCK_IN', count: 1, totalDelta: 500 },
          { _id: 'POS_CONSUMPTION', count: 2, totalDelta: -36 },
        ];
      }
      return [{ _id: 'beans', totalConsumedBaseUnits: 36, movementCount: 2 }];
    },
    find: () => chainQuery([
      {
        _id: 'MOV-1',
        inventoryItemId: 'beans',
        kind: 'POS_CONSUMPTION',
        deltaBaseUnits: -18,
        balanceAfterBaseUnits: 0,
        referenceType: 'ORDER',
        referenceId: 'pos-ord-1',
        reason: 'Order preparation consumption',
        recordedByRole: 'STAFF',
        occurredAt: new Date('2026-12-30T05:10:00Z'),
      },
    ]),
  };
  const inventoryRecipes = { countDocuments: async () => 3 };

  const app = express();
  app.use('/api/admin/reports', createAdminReportsRouter({
    inventoryItems,
    inventoryMovements,
    inventoryRecipes,
    orderModel: { aggregate: async () => [], countDocuments: async () => 0, find: () => chainQuery([]) },
    menuItems: { countDocuments: async () => 5 },
    menuCategories: { countDocuments: async () => 2 },
    authenticate(req, _res, next) { req.admin = { id: 'mgr-1', role: 'MANAGER' }; next(); },
  }));

  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/admin/reports/summary?type=inventory&period=30d`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.inventoryReport.activeRecipeCount, 3);
    assert.equal(data.inventoryReport.outOfStockItems.length, 1);
    assert.equal(data.inventoryReport.lowStockItems.length, 1);
    assert.equal(data.inventoryReport.movementSummary.posConsumption.count, 2);
    assert.equal(data.inventoryReport.recipeConsumption[0].itemName, 'Coffee Beans');
    assert.equal(data.inventoryReport.recipeConsumption[0].totalConsumedBaseUnits, 36);
    assert.equal(data.inventoryReport.movements[0].referenceId, 'pos-ord-1');
  });
});
