import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryItem } from '../src/models/InventoryItem.js';
import { InventoryMovement } from '../src/models/InventoryMovement.js';
import { InventoryRecipe } from '../src/models/InventoryRecipe.js';
import { buildReceipt, ReceiptDataError } from '../src/services/receiptService.js';
import {
  calculateRecipeConsumption,
  calculateStockAdjustment,
  normalizeInventoryItemInput,
  normalizeInventoryRecipeInput,
  normalizeStockAdjustment,
} from '../src/services/inventoryService.js';
import { normalizeCashCapture, normalizePaymentLedgerInput, paymentLedgerEntryId } from '../src/services/paymentService.js';

test('receipt uses historical order snapshots and stored minor-unit pricing', () => {
  const receipt = buildReceipt({
    order: {
      orderNumber: 'GC-2026-1001', createdAt: '2026-12-20T10:00:00.000Z',
      items: [{ productId: 'latte', name: 'Cafe Latte', quantity: 2, unitPrice: 123.45, lineTotalMinor: 24690 }],
      total: 246.9,
      pricing: { currency: 'INR', subtotalMinor: 24690, discountMinor: 1000, taxMinor: 1235, grandTotalMinor: 24925 },
      payment: { method: 'UPI', status: 'PAID', providerReference: 'provider-ref-1' },
    },
    business: { general: { cafeName: 'Glamour Cafe', address: 'Test address', phone: '12345' }, branding: { logoPath: '/logo.svg' } },
  });
  assert.equal(receipt.orderNumber, 'GC-2026-1001');
  assert.deepEqual(receipt.items[0], { productId: 'latte', name: 'Cafe Latte', quantity: 2, unitPriceMinor: 12345, lineTotalMinor: 24690 });
  assert.deepEqual(receipt.pricing, { currency: 'INR', subtotalMinor: 24690, discountMinor: 1000, taxMinor: 1235, totalMinor: 24925, breakdownAvailable: true });
  assert.equal(receipt.payment.transactionReference, 'provider-ref-1');
  assert.equal(receipt.business.logoPath, '/logo.svg');
});

test('receipt keeps legacy saved totals and marks unavailable breakdown without guessing', () => {
  const receipt = buildReceipt({ order: { orderNumber: 'GC-OLD-1', items: [{ name: 'Tea', quantity: 1, unitPrice: 80 }], total: 75 } });
  assert.equal(receipt.pricing.subtotalMinor, 8000);
  assert.equal(receipt.pricing.totalMinor, 7500);
  assert.equal(receipt.pricing.taxMinor, null);
  assert.equal(receipt.pricing.discountMinor, null);
  assert.equal(receipt.pricing.breakdownAvailable, false);
  assert.throws(() => buildReceipt({ order: { orderNumber: 'GC-BAD', items: [], total: 0 } }), ReceiptDataError);
});

test('inventory item and audited adjustment validation reject direct or unsafe stock edits', () => {
  assert.deepEqual(normalizeInventoryItemInput({ name: ' Oat Milk ', baseUnit: 'ml', openingQuantity: 1000 }).value, {
    name: 'Oat Milk', nameKey: 'oat milk', category: 'Other', baseUnit: 'ml', minimumQuantity: 0, openingQuantity: 1000, isActive: true,
  });
  assert.ok(normalizeInventoryItemInput({ quantityOnHand: 99 }, { partial: true }).error);
  assert.match(normalizeInventoryItemInput({ baseUnit: 'ml' }, { partial: true }).error, /cannot be changed/);
  assert.ok(normalizeStockAdjustment({ direction: 'OUT', quantityBaseUnits: 3, reason: 'waste', idempotencyKey: 'stock-adjust-00001' }).value);
  const key = 'stock-adjust-00001';
  assert.equal(calculateStockAdjustment(10, { direction: 'OUT', quantityBaseUnits: 3, reason: 'waste', idempotencyKey: key }).value.quantityAfter, 7);
  assert.equal(calculateStockAdjustment(10, { direction: 'IN', quantityBaseUnits: 5, reason: 'delivery', idempotencyKey: key }).value.deltaBaseUnits, 5);
  assert.equal(calculateStockAdjustment(10, { direction: 'SET', quantityBaseUnits: 2, reason: 'count', idempotencyKey: key }).value.kind, 'CORRECTION');
  assert.ok(calculateStockAdjustment(2, { direction: 'OUT', quantityBaseUnits: 3, reason: 'bad count', idempotencyKey: key }).error);
  assert.ok(calculateStockAdjustment(10, { direction: 'INVALID', quantityBaseUnits: 1, reason: 'bad', idempotencyKey: key }).error);
});

test('inventory recipes validate unique ingredients and safe POS consumption quantities', () => {
  const recipe = normalizeInventoryRecipeInput('menu-latte', { ingredients: [{ inventoryItemId: 'beans', quantityBaseUnits: 18 }, { inventoryItemId: 'milk', quantityBaseUnits: 200 }] });
  assert.equal(recipe.value.ingredients.length, 2);
  assert.ok(normalizeInventoryRecipeInput('menu-latte', { ingredients: [{ inventoryItemId: 'beans', quantityBaseUnits: 18 }, { inventoryItemId: 'beans', quantityBaseUnits: 20 }] }).error);
  assert.deepEqual(calculateRecipeConsumption(recipe.value, 2).value, [
    { inventoryItemId: 'beans', quantityBaseUnits: 36 }, { inventoryItemId: 'milk', quantityBaseUnits: 400 },
  ]);
  assert.ok(calculateRecipeConsumption({ ingredients: [{ inventoryItemId: 'beans', quantityBaseUnits: Number.MAX_SAFE_INTEGER }] }, 2).error);
});

test('inventory schemas validate without opening a database connection', async () => {
  const item = new InventoryItem({ _id: 'beans', name: 'Beans', nameKey: 'beans', baseUnit: 'g', quantityOnHand: 5000, minimumQuantity: 1000 });
  await item.validate();
  const badItem = new InventoryItem({ _id: 'bad', name: 'Bad', nameKey: 'bad', baseUnit: 'g', quantityOnHand: 1.5, minimumQuantity: 0 });
  await assert.rejects(badItem.validate());
  const movement = new InventoryMovement({ _id: 'movement-1', inventoryItemId: 'beans', kind: 'STOCK_IN', deltaBaseUnits: 500, balanceAfterBaseUnits: 5000, idempotencyKey: 'stock-adjust-00001', requestHash: 'a'.repeat(64), referenceType: 'MANUAL', reason: 'delivery', recordedBy: 'owner-1', recordedByRole: 'OWNER' });
  await movement.validate();
  const recipe = new InventoryRecipe({ _id: 'menu-latte', menuProductId: 'menu-latte', ingredients: [{ inventoryItemId: 'beans', quantityBaseUnits: 18 }] });
  await recipe.validate();
});

test('payment ledger validation requires traceable digital and reversal references and stable idempotency', () => {
  const base = { orderId: 'order-1', cashierSessionId: 'session-1', cashierId: 'cashier-1', recordedBy: 'cashier-1', kind: 'CAPTURE', method: 'UPI', amountMinor: 12500, idempotencyKey: 'payment-capture-0001', recordedByRole: 'STAFF', providerReference: 'provider-transaction-1' };
  const parsed = normalizePaymentLedgerInput(base);
  assert.equal(parsed.value.amountMinor, 12500);
  assert.equal(parsed.value._id, paymentLedgerEntryId('order-1', 'payment-capture-0001'));
  assert.equal(parsed.value._id, normalizePaymentLedgerInput(base).value._id);
  assert.ok(normalizePaymentLedgerInput({ ...base, providerReference: '' }).error);
  assert.ok(normalizePaymentLedgerInput({ ...base, amountMinor: 1.5 }).error);
  assert.ok(normalizePaymentLedgerInput({ ...base, kind: 'REFUND' }).error);
  assert.equal(normalizePaymentLedgerInput({ ...base, kind: 'REFUND', reversesEntryId: 'payment-original', reason: 'Approved refund' }).value.reversesEntryId, 'payment-original');
  assert.throws(() => paymentLedgerEntryId('order-1', 'short'), TypeError);
});

test('cash capture uses trusted due minor units and computes change without accepting underpayment', () => {
  const base = {
    orderId: 'pos-order-1', cashierSessionId: 'shift-1', cashierId: 'cashier-1',
    recordedBy: 'cashier-1', recordedByRole: 'STAFF', amountDueMinor: 12500,
    amountReceivedMinor: 15000, idempotencyKey: 'cash-payment-service-test-01',
  };
  const captured = normalizeCashCapture(base);
  assert.equal(captured.value.amountMinor, 12500);
  assert.equal(captured.value.amountReceivedMinor, 15000);
  assert.equal(captured.value.changeDueMinor, 2500);
  assert.equal(normalizeCashCapture({ ...base, amountReceivedMinor: 12500 }).value.changeDueMinor, 0);
  assert.match(normalizeCashCapture({ ...base, amountReceivedMinor: 12499 }).error, /less than the order total/);
  assert.ok(normalizeCashCapture({ ...base, amountReceivedMinor: 12500.5 }).error);
  assert.ok(normalizeCashCapture({ ...base, amountDueMinor: 0 }).error);
});

test('CASHIER is accepted as a payment ledger actor by the existing cash capture validator', () => {
  const parsed = normalizeCashCapture({
    orderId: 'pos-cashier-order', cashierSessionId: 'cashier-session', cashierId: 'cashier-1',
    recordedBy: 'cashier-1', recordedByRole: 'CASHIER', amountDueMinor: 1200,
    amountReceivedMinor: 1500, idempotencyKey: 'cashier-payment-validation-001',
  });
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.value.recordedByRole, 'CASHIER');
  assert.equal(parsed.value.changeDueMinor, 300);
});
