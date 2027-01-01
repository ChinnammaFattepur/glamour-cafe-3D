import mongoose from 'mongoose';

let connectionPromise = null;

export function getDatabaseConfiguration(env = process.env) {
  const posTestServer = env.POS_TEST_SERVER === '1';
  const databaseName = posTestServer ? 'glamour_cafe_test' : 'glamour_cafe';
  const mongoUri = posTestServer
    ? env.MONGO_TEST_URI?.trim()
    : env.MONGODB_URI?.trim() || env.MONGO_URI?.trim();

  if (posTestServer) {
    if (!mongoUri) throw new Error('POS test server requires MONGO_TEST_URI; production URI fallback is disabled.');
    let uriDatabase;
    try { uriDatabase = decodeURIComponent(new URL(mongoUri).pathname.slice(1)); }
    catch { throw new Error('POS test server MONGO_TEST_URI is invalid; credentials are suppressed.'); }
    if (uriDatabase !== databaseName) throw new Error(`POS test server requires the ${databaseName} database; no connection was opened.`);
  } else if (!mongoUri) {
    throw new Error('MONGO_URI or MONGODB_URI is required in server/.env.');
  }

  return {
    mongoUri,
    databaseName,
    managerReviewReadOnly: String(env.MANAGER_REVIEW_READ_ONLY ?? '').trim().toLowerCase() === 'true',
  };
}

export function createMongoConnectionManager({ mongooseInstance = mongoose, getConfiguration = getDatabaseConfiguration } = {}) {
  let pendingConnection = null;

  return async function connectDatabase() {
    const { mongoUri, databaseName, managerReviewReadOnly } = getConfiguration();
    const connection = mongooseInstance.connection;

    if (connection.readyState === 1) return connection;
    if (connection.readyState === 2 && pendingConnection) return pendingConnection;
    if (connection.readyState === 3) {
      await new Promise((resolve) => connection.once('disconnected', resolve));
      return connectDatabase();
    }

    // readyState 0 or 3 means a previous connection is no longer reusable.
    pendingConnection = null;
    const attempt = mongooseInstance.connect(mongoUri, {
      dbName: databaseName,
      ...(managerReviewReadOnly ? { autoIndex: false, autoCreate: false } : {}),
    }).then(() => connection);
    pendingConnection = attempt.catch((error) => {
      pendingConnection = null;
      throw error;
    });
    return pendingConnection;
  };
}

export const connectDatabase = createMongoConnectionManager();
