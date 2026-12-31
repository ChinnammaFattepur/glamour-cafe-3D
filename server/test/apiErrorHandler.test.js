import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createApiErrorHandler } from '../src/middleware/apiErrorHandler.js';

async function startApi(t, error, errorPath = '/api/products/featured') {
  const diagnostics = [];
  const app = express();
  app.get(errorPath, (_req, _res, next) => next(error));
  app.use(createApiErrorHandler({ log: (...args) => diagnostics.push(args) }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((cause) => cause ? reject(cause) : resolve())));
  return { url: `http://127.0.0.1:${server.address().port}${errorPath}`, diagnostics };
}

test('public menu Atlas authorization errors return a sanitized non-retryable 503', async (t) => {
  const api = await startApi(t, Object.assign(new Error('private database details'), { code: 8000 }));
  const response = await fetch(api.url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    code: 'MENU_DATA_UNAVAILABLE',
    retryable: false,
    message: 'Menu data is temporarily unavailable.',
  });
  assert.deepEqual(api.diagnostics, [[
    'Public menu data authorization denied.',
    { route: '/api/products', code: 8000 },
  ]]);
});

test('active menu Atlas authorization errors use the same sanitized response', async (t) => {
  const api = await startApi(t, Object.assign(new Error('private database details'), { code: 8000 }), '/api/menu');
  const response = await fetch(api.url);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'MENU_DATA_UNAVAILABLE');
  assert.deepEqual(api.diagnostics, [[
    'Public menu data authorization denied.',
    { route: '/api/menu', code: 8000 },
  ]]);
});

test('unexpected API errors keep the generic response and log only safe metadata', async (t) => {
  const error = Object.assign(new Error('private database details'), {
    code: 8000,
    uri: 'mongodb://private-user:private-password@example.invalid/private-db',
  });
  const api = await startApi(t, error, '/api/orders');
  const response = await fetch(api.url);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: 'Unexpected server error.' });
  assert.deepEqual(api.diagnostics, [[
    'API request failed.',
    { method: 'GET', route: '/api/orders', errorName: 'Error', errorCode: 8000 },
  ]]);
  assert.doesNotMatch(JSON.stringify(api.diagnostics), /private database details|private-user|private-password|private-db/);
});
