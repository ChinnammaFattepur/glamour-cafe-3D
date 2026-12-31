import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  assertTestDatabaseIdentity,
  createTestAdmin,
  readHidden,
  validateAdminPassword,
  validateTestMongoUri,
} from '../scripts/bootstrap-test-admin.js';
import { hashPassword, verifyPassword } from '../src/auth/adminSecurity.js';

test('TEST URI validation accepts the TEST database and database-less URI for explicit selection', () => {
  assert.equal(validateTestMongoUri('mongodb://localhost/glamour_cafe_test'), 'glamour_cafe_test');
  assert.equal(validateTestMongoUri('mongodb+srv://example.test/'), null);
});

test('TEST URI validation rejects production, unexpected databases, and missing values', () => {
  assert.throws(() => validateTestMongoUri('mongodb://localhost/glamour_cafe'), /production database/);
  assert.throws(() => validateTestMongoUri('mongodb://localhost/another_database'), /unexpected database/);
  assert.throws(() => validateTestMongoUri(''), /MONGO_TEST_URI is required/);
  assert.throws(() => validateTestMongoUri('https://example.test/glamour_cafe_test'), /MongoDB protocol/);
});

test('connection identity must positively match glamour_cafe_test', () => {
  assert.equal(assertTestDatabaseIdentity({ db: { databaseName: 'glamour_cafe_test' } }), 'glamour_cafe_test');
  assert.throws(() => assertTestDatabaseIdentity({ db: { databaseName: 'glamour_cafe' } }), /could not be verified/);
  assert.throws(() => assertTestDatabaseIdentity({}), /could not be verified/);
});

test('password validation follows the existing 12 to 1024 character application rule', () => {
  assert.equal(validateAdminPassword('a'.repeat(12)).length, 12);
  assert.throws(() => validateAdminPassword('short'), /12 and 1024/);
  assert.throws(() => validateAdminPassword('a'.repeat(1025)), /12 and 1024/);
});

test('hidden prompt never writes entered password characters to terminal output', async () => {
  class FakeInput extends EventEmitter {
    isTTY = true;
    isRaw = false;
    setRawMode(value) { this.isRaw = value; }
    resume() {}
    pause() {}
  }
  let output = '';
  const stdin = new FakeInput();
  const pending = readHidden('Password: ', { stdin, stdout: { write: (value) => { output += value; } } });
  stdin.emit('data', Buffer.from('hidden-test-password\n'));
  assert.equal(await pending, 'hidden-test-password');
  assert.equal(output.includes('hidden-test-password'), false);
  assert.match(output, /^Password: \*+\n$/);
  assert.equal(stdin.isRaw, false);
});

test('duplicate account check aborts before hashing or creating', async () => {
  let createCalls = 0;
  let hashCalls = 0;
  const model = {
    async exists(query) { return query.email === 'admin.test@example.com'; },
    async create() { createCalls += 1; },
  };
  await assert.rejects(
    createTestAdmin({
      adminModel: model,
      name: 'Test Owner',
      password: 'a sufficiently long test password',
      hash: async () => { hashCalls += 1; return 'not-used'; },
    }),
    /already exists/,
  );
  assert.equal(hashCalls, 0);
  assert.equal(createCalls, 0);
});

test('new account path hashes through the injected existing implementation and creates only the TEST OWNER', async () => {
  const calls = [];
  const model = {
    async exists(query) { calls.push(['exists', query]); return false; },
    async create(document) { calls.push(['create', document]); },
  };
  const password = 'a sufficiently long test password';
  const passwordHash = await hashPassword(password);
  let passedToHash;
  await createTestAdmin({
    adminModel: model,
    name: 'Test Owner',
    password,
    hash: async (value) => { passedToHash = value; return passwordHash; },
  });

  assert.equal(passedToHash, password);
  assert.equal(await verifyPassword(password, passwordHash), true);
  assert.deepEqual(calls[0], ['exists', { email: 'admin.test@example.com' }]);
  assert.deepEqual(calls[1], ['exists', { role: 'OWNER' }]);
  assert.equal(calls[2][0], 'create');
  assert.deepEqual(calls[2][1], {
    name: 'Test Owner',
    email: 'admin.test@example.com',
    passwordHash,
    role: 'OWNER',
    isActive: true,
  });
});

test('duplicate-key race is reported without retrying or updating records', async () => {
  let createCalls = 0;
  const model = {
    async exists() { return false; },
    async create() { createCalls += 1; const error = new Error('duplicate'); error.code = 11000; throw error; },
  };
  await assert.rejects(
    createTestAdmin({ adminModel: model, name: 'Test Owner', password: 'a sufficiently long test password', hash: async () => 'hash' }),
    /conflicting TEST admin account/,
  );
  assert.equal(createCalls, 1);
});
