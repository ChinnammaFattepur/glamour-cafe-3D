import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ADMIN_PAGE, parseAdminPagination } from '../src/utils/adminPagination.js';

test('admin pagination defaults and caps each route limit without exceeding safe skips', () => {
  assert.deepEqual(parseAdminPagination({}, { defaultLimit: 10, maxLimit: 50 }), {
    page: 1, limit: 10, skip: 0,
  });
  assert.deepEqual(parseAdminPagination({ page: '1000', limit: '100' }, { defaultLimit: 10, maxLimit: 50 }), {
    page: MAX_ADMIN_PAGE, limit: 50, skip: 49_950,
  });
});

test('admin pagination rejects zero, negative, malformed and above-maximum page values', () => {
  for (const page of ['0', '-1', 'invalid', '1.5', '1001', '9007199254740992']) {
    assert.equal(parseAdminPagination({ page }, { defaultLimit: 10, maxLimit: 50 }), null, page);
  }
});

test('admin pagination rejects invalid limits while retaining route-specific maximums', () => {
  for (const limit of ['0', '-1', 'invalid', '1.5', '9007199254740992']) {
    assert.equal(parseAdminPagination({ limit }, { defaultLimit: 10, maxLimit: 50 }), null, limit);
  }
  assert.deepEqual(parseAdminPagination({ limit: '100' }, { defaultLimit: 25, maxLimit: 100 }), {
    page: 1, limit: 100, skip: 0,
  });
});
