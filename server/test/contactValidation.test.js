import test from 'node:test';
import assert from 'node:assert/strict';
import { validateContactEnquiry } from '../src/routes/contact.js';

const valid = {
  name: 'Asha Rao',
  email: 'asha@example.com',
  phone: '+91 98765 43210',
  inquiryType: 'Reservation',
  message: 'Could I reserve a table for two this evening?',
  submissionId: 'test-request-001',
};

test('contact enquiry accepts a valid payload and normalizes email', () => {
  const result = validateContactEnquiry({ ...valid, email: ' ASHA@EXAMPLE.COM ' });
  assert.equal(result.error, undefined);
  assert.equal(result.value.email, 'asha@example.com');
  assert.equal(result.value.status, undefined);
});

test('contact enquiry rejects invalid email, phone, type and oversized message', () => {
  assert.match(validateContactEnquiry({ ...valid, email: 'bad-email' }).error, /valid email/i);
  assert.match(validateContactEnquiry({ ...valid, phone: '12' }).error, /valid phone/i);
  assert.match(validateContactEnquiry({ ...valid, inquiryType: 'Unknown' }).error, /inquiry type/i);
  assert.match(validateContactEnquiry({ ...valid, message: 'x'.repeat(2001) }).error, /message/i);
});

test('contact enquiry trims fields and strips control characters', () => {
  const result = validateContactEnquiry({ ...valid, name: ' Asha\n Rao ' });
  assert.equal(result.value.name, 'Asha Rao');
});

test('contact enquiry allows an omitted optional phone number', () => {
  const { phone: _phone, ...withoutPhone } = valid;
  assert.equal(validateContactEnquiry(withoutPhone).error, undefined);
});
