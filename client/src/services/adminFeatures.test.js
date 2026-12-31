import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInventoryAdjustment, getInventoryItems, getOrderPaymentHistory, getOrderReceipt,
} from './adminFeatures.js';
import {
  formatMinorUnits, inventoryStatus, validateInventoryItem,
  validateRecipeIngredients, validateStockAdjustment,
} from './adminFeatureUtils.js';

async function withFetch(mock, run) {
  const previousFetch = globalThis.fetch;
  const previousWindow = globalThis.window;
  const calls = [];
  globalThis.window = { location: { origin: 'http://test.local' }, dispatchEvent() {} };
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return mock(calls.at(-1));
  };
  try { await run(calls); }
  finally { globalThis.fetch = previousFetch; globalThis.window = previousWindow; }
}

const response = (body, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('admin feature API calls use TEST API base, cookie credentials, CSRF marker and idempotency header', async () => {
  await withFetch(({ url, options }) => {
    if (url.pathname.endsWith('/receipt')) return response({ receipt: { orderNumber: 'GC-1', items: [] } });
    if (url.pathname.endsWith('/payments')) return response({ payments: [], page: 2, limit: 10, total: 0 });
    if (url.pathname.endsWith('/adjustments')) return response({ item: { id: 'beans' }, movement: { id: 'm-1' }, replayed: false }, 201);
    return response({ items: [], page: 1, limit: 20, total: 0 });
  }, async (calls) => {
    assert.equal((await getOrderReceipt('order/1')).orderNumber, 'GC-1');
    assert.equal((await getOrderPaymentHistory('order-1', { page: 2 })).page, 2);
    await getInventoryItems({ search: 'beans', page: 1 });
    await createInventoryAdjustment('beans', { direction: 'IN', quantityBaseUnits: 5, reason: 'Delivery' }, 'inventory-idempotency-12345678');
    assert.match(calls[0].url.pathname, /\/admin\/orders\/order%2F1\/receipt$/);
    assert.equal(calls[1].url.searchParams.get('page'), '2');
    assert.equal(calls[2].url.searchParams.get('search'), 'beans');
    assert.equal(calls[3].options.credentials, 'include');
    assert.equal(calls[3].options.headers['X-Glamour-Admin'], '1');
    assert.equal(calls[3].options.headers['Idempotency-Key'], 'inventory-idempotency-12345678');
  });
});

test('admin feature API surfaces unavailable database responses and malformed response envelopes', async () => {
  await withFetch(() => response({ message: 'database unavailable' }, 503), async () => {
    await assert.rejects(getInventoryItems(), /database unavailable/);
  });
  await withFetch(() => response({ payments: [], total: 'unknown' }), async () => {
    await assert.rejects(getOrderPaymentHistory('order-1'), /response was invalid/);
  });
});

test('admin feature API preserves authentication, permission, missing, conflict, validation and server errors', async () => {
  for (const status of [401, 403, 404, 409, 422, 500]) {
    let expiredNotice = false;
    await withFetch(() => response({ message: `HTTP ${status} fixture` }, status), async () => {
      globalThis.window.dispatchEvent = () => { expiredNotice = true; };
      await assert.rejects(getInventoryItems(), new RegExp(`HTTP ${status} fixture`));
    });
    assert.equal(expiredNotice, status === 401);
  }
});

test('inventory and recipe form validation rejects unsafe or incomplete values', () => {
  assert.equal(validateInventoryItem({ name: ' Coffee ', category: '', baseUnit: 'g', openingQuantity: '1000', minimumQuantity: '20' }).value.name, 'Coffee');
  assert.ok(validateInventoryItem({ name: 'Beans', baseUnit: 'kg', openingQuantity: '3', minimumQuantity: '1' }).error);
  assert.ok(validateInventoryItem({ name: 'Beans', baseUnit: 'g', openingQuantity: '1.5', minimumQuantity: '0' }).error);
  assert.ok(validateStockAdjustment({ direction: 'OUT', quantityBaseUnits: '0', reason: 'Waste' }).error);
  assert.ok(validateStockAdjustment({ direction: 'IN', quantityBaseUnits: '2', reason: '' }).error);
  assert.ok(validateRecipeIngredients([{ inventoryItemId: 'beans', quantityBaseUnits: 1 }, { inventoryItemId: 'beans', quantityBaseUnits: 2 }]).error);
  assert.equal(validateRecipeIngredients([{ inventoryItemId: 'beans', quantityBaseUnits: 18 }]).value[0].quantityBaseUnits, 18);
});

test('inventory status and payment minor-unit formatting reflect API values exactly', () => {
  assert.equal(inventoryStatus({ quantityOnHand: 0, minimumQuantity: 2 }), 'Out of Stock');
  assert.equal(inventoryStatus({ quantityOnHand: 2, minimumQuantity: 2 }), 'Low Stock');
  assert.equal(inventoryStatus({ quantityOnHand: 3, minimumQuantity: 2 }), 'In Stock');
  assert.match(formatMinorUnits(12345), /123\.45/);
  assert.equal(formatMinorUnits(-1), 'Unavailable');
});

