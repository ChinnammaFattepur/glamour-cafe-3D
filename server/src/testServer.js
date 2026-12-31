import 'dotenv/config';

const expectedDatabase = 'glamour_cafe_test';
const uri = process.env.MONGO_TEST_URI?.trim();
if (!uri) throw new Error('MONGO_TEST_URI is required for the POS test server; no production fallback is permitted.');

let uriDatabase;
try { uriDatabase = decodeURIComponent(new URL(uri).pathname.slice(1)); }
catch { throw new Error('MONGO_TEST_URI is invalid; credentials are suppressed.'); }
if (uriDatabase !== expectedDatabase) {
  throw new Error(`MONGO_TEST_URI must target ${expectedDatabase}; no connection was opened.`);
}

process.env.POS_TEST_SERVER = '1';
process.env.POS_TEST_PORT = process.env.POS_TEST_PORT || '5001';
process.env.CLIENT_ORIGIN = 'http://localhost:5173,http://127.0.0.1:5173';
await import('./index.js');
