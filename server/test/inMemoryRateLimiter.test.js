import test from 'node:test';
import assert from 'node:assert/strict';
import { createInMemoryRateLimiter } from '../src/middleware/createInMemoryRateLimiter.js';

function response() {
  return {
    headers: {},
    statusCode: 200,
    body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
}

function send(limiter, ip = '127.0.0.1') {
  const res = response();
  let continued = false;
  limiter({ ip, socket: { remoteAddress: ip } }, res, () => { continued = true; });
  return { res, continued };
}

test('separate route limiter instances keep independent counters', () => {
  const contactLimiter = createInMemoryRateLimiter({ max: 1, windowMs: 1000, message: 'Contact limit.' });
  const orderLimiter = createInMemoryRateLimiter({ max: 2, windowMs: 1000, message: 'Order limit.' });
  assert.equal(send(contactLimiter).continued, true);
  assert.equal(send(contactLimiter).res.statusCode, 429);
  assert.equal(send(orderLimiter).continued, true);
  assert.equal(send(orderLimiter).continued, true);
  assert.equal(send(orderLimiter).res.statusCode, 429);
});
