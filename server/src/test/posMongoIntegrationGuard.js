export const POS_INTEGRATION_OPT_IN = 'GLAMOUR_POS_MONGO_INTEGRATION';
export const POS_INTEGRATION_DATABASE = 'glamour_cafe_test';

export function validatePosIntegrationUri(uri) {
  if (typeof uri !== 'string' || !uri.trim()) {
    throw new Error('MONGO_TEST_URI is required for the explicitly enabled integration test.');
  }

  let parsed;
  try {
    parsed = new URL(uri.trim());
  } catch {
    throw new Error('MONGO_TEST_URI is not a valid MongoDB URI.');
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) {
    throw new Error('MONGO_TEST_URI must use a MongoDB protocol.');
  }

  let databaseName;
  try {
    databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    throw new Error('MONGO_TEST_URI contains an invalid database path.');
  }
  if (databaseName && databaseName !== POS_INTEGRATION_DATABASE) {
    throw new Error('MONGO_TEST_URI does not identify the allowed TEST database.');
  }
  return databaseName || null;
}

export function integrationOptInStatus(environment) {
  if (environment[POS_INTEGRATION_OPT_IN] !== '1') return 'Explicit integration opt-in is missing.';
  try {
    validatePosIntegrationUri(environment.MONGO_TEST_URI);
  } catch (error) {
    return error.message;
  }
  return null;
}
