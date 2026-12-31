import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createContactRouter } from '../src/routes/contact.js';
import { createPublicOrdersRouter } from '../src/routes/publicOrders.js';

test('contact keeps its five-attempt limit independent from public order submissions', async t => {
  const enquiries = {
    findOne: () => ({ lean: async () => null }),
    create: async value => ({ _id: value.submissionId, status: 'NEW' }),
  };
  const orders = {
    findById: id => Object.assign(Promise.resolve(null), { select: () => Promise.resolve(null) }),
    create: async input => ({ ...input, createdAt: new Date(), updatedAt: new Date() }),
  };
  const app = express();
  app.use(express.json());
  app.use('/api/contact', createContactRouter({ enquiries }));
  app.use('/api/orders', createPublicOrdersRouter({
    menuItems: { find: () => ({ lean: async () => [{ _id: 'latte', name: 'Cafe Latte', price: 123.45 }] }) },
    orders,
    notifyOrderCreated: async () => {},
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const contactBody = { name: 'Asha Rao', email: 'asha@example.com', inquiryType: 'Reservation', message: 'Table for two please.' };

  for (let i = 0; i < 5; i += 1) {
    const response = await fetch(`${origin}/api/contact`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...contactBody, submissionId: `contact-${i}` }),
    });
    assert.equal(response.status, 201);
  }
  const contactBlocked = await fetch(`${origin}/api/contact`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(contactBody),
  });
  assert.equal(contactBlocked.status, 429);
  assert.equal(contactBlocked.headers.get('retry-after'), '900');

  const orderResponse = await fetch(`${origin}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '630e7051-f04d-4e1f-9552-821bd90437df' },
    body: JSON.stringify({
      customer: { name: 'Asha Rao', phone: '9876543210' }, fulfillment: 'PICKUP', paymentMethod: 'PAY_AT_CAFE',
      items: [{ productId: 'latte', quantity: 1 }],
    }),
  });
  assert.equal(orderResponse.status, 201);
});
