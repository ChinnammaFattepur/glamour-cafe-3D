import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPublicOrdersRouter, publicOrderIdempotencyId } from '../src/routes/publicOrders.js';

const product = { _id: 'latte', name: 'Cafe Latte', price: 123.45, isActive: true };
const orderBody = {
  customer: { name: 'Asha Rao', phone: '9876543210' },
  fulfillment: 'PICKUP',
  paymentMethod: 'PAY_AT_CAFE',
  items: [{ productId: 'latte', quantity: 2 }],
  total: 1,
};

async function fixture({ failCreateOnce = false, synchronizeInitialReads = false, rateLimit, clock } = {}) {
  const records = new Map();
  const notifications = [];
  let createCalls = 0;
  let failNext = failCreateOnce;
  let orderNumber = 0;
  let findCalls = 0;
  const waitingReads = [];
  const orders = {
    findById(id) {
      findCalls += 1;
      const query = synchronizeInitialReads && findCalls <= 2
        ? new Promise(resolve => {
          waitingReads.push(() => resolve(records.get(id) || null));
          if (waitingReads.length === 2) waitingReads.splice(0).forEach(release => release());
        })
        : Promise.resolve(records.get(id) || null);
      query.select = () => query;
      return query;
    },
    async create(input) {
      createCalls += 1;
      if (failNext) {
        failNext = false;
        throw new Error('simulated pre-persistence failure');
      }
      if (records.has(input._id)) {
        const error = new Error('duplicate _id');
        error.code = 11000;
        throw error;
      }
      const saved = { ...input, createdAt: new Date(), updatedAt: new Date() };
      records.set(saved._id, saved);
      return saved;
    },
  };
  const menuItems = {
    find() { return { lean: async () => [product] }; },
  };
  const app = express();
  app.use(express.json());
  app.use('/api/orders', createPublicOrdersRouter({
    menuItems,
    orders,
    notifyOrderCreated: async event => { notifications.push(event); },
    orderNumberFactory: () => `GC-TEST-${++orderNumber}`,
    ...(rateLimit ? { rateLimit: { ...rateLimit, ...(clock ? { now: () => clock.now } : {}) } } : {}),
  }));
  app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = () => `http://127.0.0.1:${server.address().port}/api/orders`;
  const submit = (key, body = orderBody, extraHeaders = {}) => fetch(base(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}), ...extraHeaders },
    body: JSON.stringify(body),
  });
  return {
    base,
    submit,
    records,
    notifications,
    get createCalls() { return createCalls; },
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

test('public order first submission is server-priced and a lost-response retry replays the saved order', async t => {
  const api = await fixture();
  t.after(api.close);
  const key = 'c913f4da-862a-4e92-a17a-fbd56266a9c1';
  const first = await api.submit(key);
  const firstBody = await first.json();
  assert.equal(first.status, 201);
  assert.equal(firstBody.order.total, 246.9);
  assert.notEqual(firstBody.order.total, orderBody.total);

  // The first response is treated as lost; retrying the unchanged request returns its saved result.
  const retry = await api.submit(key);
  const retryBody = await retry.json();
  assert.equal(retry.status, 200);
  assert.equal(retryBody.replayed, true);
  assert.equal(retryBody.order.id, firstBody.order.id);
  assert.equal(Object.hasOwn(retryBody.order, 'customer'), false);
  assert.equal(Object.hasOwn(retryBody.order, 'address'), false);
  assert.equal(api.records.size, 1);
  assert.equal(api.createCalls, 1);
  assert.equal(api.notifications.length, 1);
});

test('public order limiter allows requests below the limit and returns accurate retry timing', async t => {
  const clock = { now: 1000 };
  const api = await fixture({ rateLimit: { max: 2, windowMs: 60000 }, clock });
  t.after(api.close);
  assert.equal((await api.submit('b0740ee8-a176-42ec-873e-b1cb32385f49')).status, 201);
  assert.equal((await api.submit('dc77e695-33dd-499d-9073-99a02fb6bf0c')).status, 201);

  const blocked = await api.submit('87009fa6-75e3-43b2-a619-3f29d3673f11');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.match((await blocked.json()).message, /too many order attempts/i);

  clock.now += 5000;
  const stillBlocked = await api.submit('682ccce3-dc60-4e49-ad8e-6bc928a9210c');
  assert.equal(stillBlocked.status, 429);
  assert.equal(stillBlocked.headers.get('retry-after'), '55');

  clock.now += 55000;
  assert.equal((await api.submit('0b97624c-e726-4820-8fb1-347b36276314')).status, 201);
});

test('forwarded IP headers do not evade the default order limiter', async t => {
  const api = await fixture({ rateLimit: { max: 1, windowMs: 60000 } });
  t.after(api.close);
  assert.equal((await api.submit('67be2a2d-dce1-4bbc-bceb-2791a98d1208', orderBody, { 'X-Forwarded-For': '192.0.2.10' })).status, 201);
  const spoofed = await api.submit('2c9085eb-bcf4-48cf-bc55-a04e77264d2b', orderBody, { 'X-Forwarded-For': '198.51.100.25' });
  assert.equal(spoofed.status, 429);
});

test('simultaneous identical public submissions create one order', async t => {
  const api = await fixture({ synchronizeInitialReads: true });
  t.after(api.close);
  const key = '830a7213-68be-46ed-a09a-5d4f07d3b6c2';
  const [left, right] = await Promise.all([api.submit(key), api.submit(key)]);
  const statuses = [left.status, right.status].sort();
  assert.deepEqual(statuses, [200, 201]);
  assert.equal(api.records.size, 1);
  assert.equal(api.createCalls, 2);
});

test('a new checkout key creates a new public order', async t => {
  const api = await fixture();
  t.after(api.close);
  const first = await api.submit('080098f1-9c98-412c-bb16-31d1a25deed1');
  const next = await api.submit('fb641d17-9548-42cb-b244-267ce110bbca');
  assert.equal(first.status, 201);
  assert.equal(next.status, 201);
  assert.notEqual((await first.json()).order.id, (await next.json()).order.id);
  assert.equal(api.records.size, 2);
});

test('missing and malformed idempotency keys are rejected before order creation', async t => {
  const api = await fixture();
  t.after(api.close);
  const missing = await api.submit('');
  const malformed = await api.submit('not-a-random-checkout-key');
  assert.equal(missing.status, 400);
  assert.equal(malformed.status, 400);
  assert.equal(api.records.size, 0);
  assert.equal(api.createCalls, 0);
});

test('reusing a key for a different customer returns no saved order details', async t => {
  const api = await fixture();
  t.after(api.close);
  const key = '16a6b9cd-2499-4baa-9965-5ca447cb45c8';
  assert.equal((await api.submit(key)).status, 201);
  const differentCustomer = { ...orderBody, customer: { name: 'Different Customer', phone: '9876500000' } };
  const reused = await api.submit(key, differentCustomer);
  const body = await reused.json();
  assert.equal(reused.status, 409);
  assert.equal(Object.hasOwn(body, 'order'), false);
  assert.equal(api.records.size, 1);
});

test('a failed pre-persistence attempt can be retried with the same key', async t => {
  const api = await fixture({ failCreateOnce: true });
  t.after(api.close);
  const key = '447c282c-6aa1-4ca3-b3c6-1ce902807a1c';
  assert.equal((await api.submit(key)).status, 500);
  const retry = await api.submit(key);
  assert.equal(retry.status, 201);
  assert.equal(api.records.size, 1);
  assert.equal(api.createCalls, 2);
});

test('public order idempotency ids are stable, namespaced and do not contain the key', () => {
  const key = '764ea68c-6c6a-45d9-9c08-10a103777993';
  const id = publicOrderIdempotencyId(key);
  assert.equal(id, publicOrderIdempotencyId(key));
  assert.match(id, /^ONLINE-[a-f0-9]{64}$/);
  assert.equal(id.includes(key), false);
  assert.throws(() => publicOrderIdempotencyId('short'), TypeError);
});
