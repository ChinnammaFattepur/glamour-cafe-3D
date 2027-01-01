import test from 'node:test';
import assert from 'node:assert/strict';
import { createMongoConnectionManager, getDatabaseConfiguration } from '../src/config/database.js';

function fakeMongoose() {
  const connection = { readyState: 0, once() {} };
  const calls = [];
  return {
    connection,
    calls,
    connect(uri, options) {
      calls.push({ uri, options });
      connection.readyState = 2;
      return Promise.resolve().then(() => {
        connection.readyState = 1;
        return { connection };
      });
    },
  };
}

test('serverless database manager shares concurrent connection and reuses a warm connection', async () => {
  const mongooseInstance = fakeMongoose();
  const connect = createMongoConnectionManager({
    mongooseInstance,
    getConfiguration: () => ({ mongoUri: 'mongodb://test.invalid', databaseName: 'glamour_cafe', managerReviewReadOnly: false }),
  });

  const results = await Promise.all([connect(), connect(), connect()]);
  assert.equal(mongooseInstance.calls.length, 1);
  assert.ok(results.every((result) => result === mongooseInstance.connection));
  assert.equal(await connect(), mongooseInstance.connection);
  assert.equal(mongooseInstance.calls.length, 1);
  assert.deepEqual(mongooseInstance.calls[0].options, { dbName: 'glamour_cafe' });
});

test('failed connection can retry and a disconnected warm instance reconnects', async () => {
  const mongooseInstance = fakeMongoose();
  let failOnce = true;
  const originalConnect = mongooseInstance.connect.bind(mongooseInstance);
  mongooseInstance.connect = (uri, options) => {
    if (failOnce) {
      failOnce = false;
      mongooseInstance.calls.push({ uri, options });
      return Promise.reject(new Error('temporary connection failure'));
    }
    return originalConnect(uri, options);
  };
  const connect = createMongoConnectionManager({
    mongooseInstance,
    getConfiguration: () => ({ mongoUri: 'mongodb://test.invalid', databaseName: 'glamour_cafe', managerReviewReadOnly: true }),
  });

  await assert.rejects(connect(), /temporary connection failure/);
  await connect();
  assert.equal(mongooseInstance.calls.length, 2);
  assert.deepEqual(mongooseInstance.calls[1].options, { dbName: 'glamour_cafe', autoIndex: false, autoCreate: false });

  mongooseInstance.connection.readyState = 0;
  await connect();
  assert.equal(mongooseInstance.calls.length, 3);
});

test('database configuration preserves production and POS test database selection', () => {
  assert.deepEqual(getDatabaseConfiguration({ MONGODB_URI: 'mongodb://local.invalid/glamour_cafe' }), {
    mongoUri: 'mongodb://local.invalid/glamour_cafe',
    databaseName: 'glamour_cafe',
    managerReviewReadOnly: false,
  });
  assert.deepEqual(getDatabaseConfiguration({ POS_TEST_SERVER: '1', MONGO_TEST_URI: 'mongodb://local.invalid/glamour_cafe_test' }), {
    mongoUri: 'mongodb://local.invalid/glamour_cafe_test',
    databaseName: 'glamour_cafe_test',
    managerReviewReadOnly: false,
  });
  assert.throws(() => getDatabaseConfiguration({ POS_TEST_SERVER: '1', MONGO_TEST_URI: 'mongodb://local.invalid/wrong' }), /requires the glamour_cafe_test database/);
});
