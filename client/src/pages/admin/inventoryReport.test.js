import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryReportRows } from './inventoryReport.js';

test('inventory report exports persisted stock counts, including an empty inventory', () => {
  assert.deepEqual(inventoryReportRows({ available: true, itemCount: 0, activeItems: 0, inactiveItems: 0, lowStock: 0, outOfStock: 0 }), [
    ['Metric', 'Count'], ['Tracked items', 0], ['Active items', 0], ['Inactive items', 0], ['Low stock items', 0], ['Out of stock items', 0],
  ]);
});

test('inventory report does not invent values when the API marks inventory unavailable', () => {
  assert.deepEqual(inventoryReportRows({ available: false, reason: 'Database unavailable.' }), [
    ['Inventory Report', 'Availability', 'Reason'], ['Inventory Report', 'Unavailable', 'Database unavailable.'],
  ]);
});
