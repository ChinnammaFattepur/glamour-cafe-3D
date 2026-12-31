import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchActiveMenu, fetchFeaturedProducts } from '../../public/homepage-data.js';

const featured = {
  id: 'latte', name: 'Cafe Latte', description: 'Fresh espresso and milk', price: 180,
  image: '/assets/latte.jpg', categoryId: 'coffee', categoryName: 'Coffee',
  isFeatured: true, isAvailable: true,
};

function response(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

test('featured loader returns trusted API products and requests only the featured endpoint', async () => {
  const calls = [];
  const products = await fetchFeaturedProducts({ fetchImpl: async (path) => {
    calls.push(path);
    return response(200, { products: [featured] });
  } });
  assert.deepEqual(products, [featured]);
  assert.deepEqual(calls, ['/api/products/featured']);
});

test('featured loader uses the configured API base for the iframe homepage', async () => {
  let requestedPath;
  await fetchFeaturedProducts({
    apiBase: 'https://api.example.test/v1/api/',
    fetchImpl: async (path) => { requestedPath = path; return response(200, { products: [featured] }); },
  });
  assert.equal(requestedPath, 'https://api.example.test/v1/api/products/featured');
});

test('featured loader preserves a genuine empty response', async () => {
  const products = await fetchFeaturedProducts({ fetchImpl: async () => response(200, { products: [] }) });
  assert.deepEqual(products, []);
});

test('active menu loader uses its separate endpoint and returns API menu records', async () => {
  const menu = [{ ...featured, isFeatured: undefined, isAvailable: undefined }];
  const items = await fetchActiveMenu({ fetchImpl: async (path) => {
    assert.equal(path, '/api/menu');
    return response(200, { menu });
  } });
  assert.deepEqual(items, menu);
});

test('concurrent requests to the same endpoint share one network request', async () => {
  let calls = 0;
  let finish;
  const fetchImpl = () => {
    calls += 1;
    return new Promise((resolve) => { finish = resolve; });
  };
  const first = fetchFeaturedProducts({ fetchImpl });
  const second = fetchFeaturedProducts({ fetchImpl });
  assert.equal(calls, 1);
  finish(response(200, { products: [featured] }));
  assert.deepEqual(await Promise.all([first, second]), [[featured], [featured]]);
});

test('featured loader automatically recovers from a transient network failure', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw new Error('private network detail');
    return response(200, { products: [featured] });
  };
  assert.deepEqual(await fetchFeaturedProducts({ fetchImpl, waitImpl: async () => {} }), [featured]);
  assert.equal(calls, 2);
});

test('featured loader retries temporary server errors with bounded exponential backoff', async () => {
  let calls = 0;
  const waits = [];
  const products = await fetchFeaturedProducts({
    fetchImpl: async () => ++calls < 3 ? response(503, { message: 'unavailable' }) : response(200, { products: [featured] }),
    waitImpl: async (milliseconds) => waits.push(milliseconds),
  });
  assert.deepEqual(products, [featured]);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [250, 500]);
});

test('featured loader stops after three retries and does not retry non-temporary errors', async () => {
  let calls = 0;
  const waits = [];
  await assert.rejects(fetchFeaturedProducts({
    fetchImpl: async () => { calls += 1; return response(503, { message: 'unavailable' }); },
    waitImpl: async (milliseconds) => waits.push(milliseconds),
  }), (error) => error.kind === 'http' && error.status === 503);
  assert.equal(calls, 4);
  assert.deepEqual(waits, [250, 500, 1000]);

  calls = 0;
  await assert.rejects(fetchFeaturedProducts({
    fetchImpl: async () => { calls += 1; return response(404, { message: 'missing' }); },
    waitImpl: async () => assert.fail('A 404 must not be retried.'),
  }), (error) => error.kind === 'http' && error.status === 404 && !error.retryable);
  assert.equal(calls, 1);
});

test('featured loader does not retry malformed or invalid product payloads', async () => {
  let calls = 0;
  await assert.rejects(fetchFeaturedProducts({
    fetchImpl: async () => { calls += 1; return response(200, { products: [{ ...featured, price: '180' }] }); },
    waitImpl: async () => assert.fail('Invalid product data must not be retried.'),
  }), (error) => error.kind === 'response');
  assert.equal(calls, 1);

  await assert.rejects(fetchFeaturedProducts({ fetchImpl: async () => response(200, null) }), (error) => error.kind === 'response');
});

test('HTTP 500 and 503 responses surface a safe retry message and status', async () => {
  for (const status of [500, 503]) {
    await assert.rejects(
      fetchFeaturedProducts({ fetchImpl: async () => response(status, { message: 'Unexpected server error.' }), waitImpl: async () => {} }),
      (error) => error.kind === 'http' && error.status === status && error.retryable &&
        error.message === 'Featured creations could not be loaded right now. Please try again.',
    );
  }
});

test('Atlas authorization response stays explicit, sanitized and marked non-retryable', async () => {
  await assert.rejects(
    fetchFeaturedProducts({ fetchImpl: async () => response(503, {
      code: 'MENU_DATA_UNAVAILABLE', retryable: false, message: 'Menu data is temporarily unavailable.',
    }) }),
    (error) => error.kind === 'http' && error.status === 503 && !error.retryable &&
      error.message === 'Menu data is temporarily unavailable. Please try again later.',
  );
});
