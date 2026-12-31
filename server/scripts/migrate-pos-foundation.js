import 'dotenv/config';
import mongoose from 'mongoose';

const args = new Set(process.argv.slice(2));
const databaseName = 'glamour_cafe_test';
const uri = process.env.MONGO_TEST_URI;
const applying = args.has('--apply');
const rollingBack = args.has('--down');
const indexes = [
  { collection: 'orders', name: 'orders_pos_created_at', key: { channel: 1, createdAt: -1 } },
  { collection: 'pos_cashier_sessions', name: 'pos_one_open_session_per_cashier', key: { cashierId: 1 }, unique: true, partialFilterExpression: { status: 'OPEN' } },
  { collection: 'pos_cashier_sessions', name: 'pos_cashier_sessions_history', key: { cashierId: 1, openedAt: -1 } },
  { collection: 'payment_ledger_entries', name: 'pos_payment_idempotency', key: { idempotencyKey: 1 }, unique: true, sparse: true },
  { collection: 'payment_ledger_entries', name: 'pos_payment_order_history', key: { orderId: 1, occurredAt: -1 } },
  { collection: 'payment_ledger_entries', name: 'pos_payment_session_history', key: { cashierSessionId: 1, occurredAt: -1 } },
];

function validateTestUri(value) {
  if (typeof value !== 'string' || !value.trim()) return 'MONGO_TEST_URI is not configured. No database connection was opened.';
  let parsed;
  try { parsed = new URL(value); } catch { return 'MONGO_TEST_URI is not a valid MongoDB URI. Its value was suppressed.'; }
  const uriDatabase = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (uriDatabase && uriDatabase !== databaseName) return `MONGO_TEST_URI names a database other than ${databaseName}. No database connection was opened.`;
  return null;
}

const uriError = validateTestUri(uri);
if (uriError) {
  console.error(uriError);
  process.exitCode = 1;
} else if (args.has('--database') || args.has('--allow-production') || args.has('--production')) {
  console.error(`The POS migration is hard-locked to ${databaseName}; database override and production flags are not accepted.`);
  process.exitCode = 1;
} else {
  await mongoose.connect(uri, { dbName: databaseName, autoIndex: false, serverSelectionTimeoutMS: 8000 });
  try {
    const db = mongoose.connection.db;
    if (db.databaseName !== databaseName) throw new Error(`MongoDB selected ${db.databaseName}; expected ${databaseName}.`);
    if (applying && !rollingBack) {
      const [openSessionDuplicates, ledgerKeyDuplicates] = await Promise.all([
        db.collection('pos_cashier_sessions').aggregate([{ $match: { status: 'OPEN' } }, { $group: { _id: '$cashierId', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: 'count' }]).toArray(),
        db.collection('payment_ledger_entries').aggregate([{ $group: { _id: '$idempotencyKey', count: { $sum: 1 } } }, { $match: { _id: { $ne: null }, count: { $gt: 1 } } }, { $count: 'count' }]).toArray(),
      ]);
      const duplicateOpenCashiers = openSessionDuplicates[0]?.count || 0;
      const duplicatePaymentKeys = ledgerKeyDuplicates[0]?.count || 0;
      if (duplicateOpenCashiers || duplicatePaymentKeys) throw new Error(`Preflight found duplicate groups (open cashiers: ${duplicateOpenCashiers}; payment keys: ${duplicatePaymentKeys}). No index changes were applied.`);
    }

    console.log(`POS foundation migration ${applying ? (rollingBack ? 'rollback' : 'apply') : 'dry-run'}; database=${databaseName}; no documents are written or rewritten.`);
    for (const spec of indexes) {
      const collection = db.collection(spec.collection);
      let existing = [];
      try { existing = await collection.indexes(); } catch { /* Collection/index namespace does not exist yet. */ }
      const present = existing.some((index) => index.name === spec.name);
      console.log(`${rollingBack ? 'remove' : applying ? (present ? 'keep' : 'create') : 'would create'} ${spec.collection}.${spec.name}${present ? ' (present)' : ''}`);
      if (!applying) continue;
      if (rollingBack) {
        if (present) await collection.dropIndex(spec.name);
      } else if (!present) {
        await collection.createIndex(spec.key, { name: spec.name, ...(spec.unique ? { unique: true } : {}), ...(spec.sparse ? { sparse: true } : {}), ...(spec.partialFilterExpression ? { partialFilterExpression: spec.partialFilterExpression } : {}) });
      }
    }
  } finally {
    await mongoose.disconnect();
  }
}
