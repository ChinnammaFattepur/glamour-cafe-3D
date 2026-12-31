import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { buildContactEnquiryQuery, contactEnquiryStatus, createAdminContactRouter } from '../src/routes/adminContact.js';
import { ContactEnquiry } from '../src/models/ContactEnquiry.js';
import { requireRole } from '../src/middleware/adminAuth.js';

test('admin enquiry search is bounded, status-filtered, and escapes regular expressions', () => {
  const result = buildContactEnquiryQuery({ page: '2', limit: '100', status: 'In Progress', search: 'a.*' });
  assert.equal(result.page, 2);
  assert.equal(result.limit, 50);
  assert.equal(result.skip, 50);
  assert.equal(result.filter.status, 'In Progress');
  assert.equal(result.filter.$or[0].name.$regex, 'a\\.\\*');
  assert.match(buildContactEnquiryQuery({ status: 'Pending' }).error, /status/i);
  for (const page of ['0', '-1', 'invalid', '1001']) {
    assert.match(buildContactEnquiryQuery({ page }).error, /page or limit/i);
  }
  assert.equal(buildContactEnquiryQuery({ page: '1000' }).page, 1000);
});

test('admin enquiry status only accepts supported workflow values', () => {
  assert.deepEqual(contactEnquiryStatus({ status: 'Resolved' }), { value: 'Resolved' });
  assert.match(contactEnquiryStatus({ status: 'Pending' }).error, /New, In Progress, or Resolved/);
  assert.deepEqual(ContactEnquiry.schema.path('status').enumValues, ['New', 'In Progress', 'Resolved']);
});

test('contact enquiry admin role gate allows only OWNER and MANAGER', () => {
  function permitted(role) {
    let passed = false;
    let status = 200;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    requireRole('OWNER', 'MANAGER')({ admin: { role } }, res, () => { passed = true; });
    return { passed, status };
  }
  assert.deepEqual(permitted('OWNER'), { passed: true, status: 200 });
  assert.deepEqual(permitted('MANAGER'), { passed: true, status: 200 });
  assert.deepEqual(permitted('STAFF'), { passed: false, status: 403 });
});

test('admin contact router rejects requests without an authenticated session', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = 'contact-test-secret-with-more-than-thirty-two-bytes';
  const app = express();
  app.use('/api/admin/contact', createAdminContactRouter({ allowedOrigins: ['http://localhost:5173'] }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/contact`);
    assert.equal(response.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});
