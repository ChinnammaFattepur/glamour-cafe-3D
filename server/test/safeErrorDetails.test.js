import test from 'node:test';
import assert from 'node:assert/strict';
import { safeErrorDetails } from '../src/utils/safeErrorDetails.js';

test('safe error details retain only a validated name and numeric code', () => {
  const error = Object.assign(new Error('private detail'), {
    code: 8000,
    uri: 'mongodb://private-user:private-password@example.invalid/private-db',
  });
  assert.deepEqual(safeErrorDetails(error), { errorName: 'Error', errorCode: 8000 });
});

test('safe error details omit untrusted names and nonnumeric codes', () => {
  const error = Object.assign(new Error('private detail'), {
    name: 'mongodb://private-user:private-password',
    code: 'private-connection-secret',
  });
  assert.deepEqual(safeErrorDetails(error), { errorName: 'Error' });
});
