import test from 'node:test';
import assert from 'node:assert/strict';
import {
  integrationOptInStatus,
  POS_INTEGRATION_OPT_IN,
  validatePosIntegrationUri,
} from '../src/test/posMongoIntegrationGuard.js';

test('Mongo integration guard requires an explicit opt-in before accepting TEST URI configuration', () => {
  assert.match(integrationOptInStatus({ MONGO_TEST_URI: 'mongodb://localhost/glamour_cafe_test' }), /opt-in is missing/);
  assert.match(integrationOptInStatus({ [POS_INTEGRATION_OPT_IN]: '1' }), /MONGO_TEST_URI is required/);
  assert.equal(integrationOptInStatus({
    [POS_INTEGRATION_OPT_IN]: '1',
    MONGO_TEST_URI: 'mongodb://localhost/glamour_cafe_test',
  }), null);
});

test('Mongo integration guard accepts only TEST database URI targets', () => {
  assert.equal(validatePosIntegrationUri('mongodb://localhost/glamour_cafe_test'), 'glamour_cafe_test');
  assert.equal(validatePosIntegrationUri('mongodb+srv://example.test/'), null);
  assert.throws(() => validatePosIntegrationUri('mongodb://localhost/glamour_cafe'), /allowed TEST database/);
  assert.throws(() => validatePosIntegrationUri('mongodb://localhost/other_db'), /allowed TEST database/);
  assert.throws(() => validatePosIntegrationUri('https://example.test/glamour_cafe_test'), /MongoDB protocol/);
});

test('Mongo integration guard does not accept production URI variable as a fallback', () => {
  assert.match(integrationOptInStatus({
    [POS_INTEGRATION_OPT_IN]: '1',
    MONGO_URI: 'mongodb://localhost/glamour_cafe',
  }), /MONGO_TEST_URI is required/);
});
