import test from 'node:test';
import assert from 'node:assert/strict';
import { formatInr } from './formatCurrency.js';

test('customer order currency keeps paise visible without adding decimals to whole-rupee prices', () => {
  assert.equal(formatInr(123.45), '₹123.45');
  assert.equal(formatInr(246.9), '₹246.9');
  assert.equal(formatInr(180), '₹180');
});

test('customer order currency safely formats invalid values as zero', () => {
  assert.equal(formatInr(Number.NaN), '₹0');
  assert.equal(formatInr(Number.POSITIVE_INFINITY), '₹0');
});
