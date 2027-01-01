import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveApiBase } from './apiBase.js';

test('production API requests use the same-origin Vercel proxy', () => {
  assert.equal(resolveApiBase('https://glamour-cafe-api.vercel.app/api', true), '/api');
});

test('development API requests preserve the configured backend URL', () => {
  assert.equal(resolveApiBase('http://localhost:5000/api', false), 'http://localhost:5000/api');
});

test('development without an API URL falls back to the same-origin API path', () => {
  assert.equal(resolveApiBase('', false), '/api');
});
