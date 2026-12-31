import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AdminUser } from '../src/models/AdminUser.js';
import { hashPassword } from '../src/auth/adminSecurity.js';

const TEST_DATABASE = 'glamour_cafe_test';
const PRODUCTION_DATABASE = 'glamour_cafe';
const TEST_ADMIN_EMAIL = 'admin.Test@example.com';
const envFilePath = fileURLToPath(new URL('../.env', import.meta.url));

export function validateTestMongoUri(uri) {
  if (typeof uri !== 'string' || !uri.trim()) throw new Error('MONGO_TEST_URI is required.');

  let parsed;
  try {
    parsed = new URL(uri.trim());
  } catch {
    throw new Error('MONGO_TEST_URI is not a valid MongoDB URI.');
  }

  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) {
    throw new Error('MONGO_TEST_URI must use a MongoDB protocol.');
  }

  let uriDatabase;
  try {
    uriDatabase = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    throw new Error('MONGO_TEST_URI contains an invalid database path.');
  }

  if (uriDatabase === PRODUCTION_DATABASE) {
    throw new Error('MONGO_TEST_URI points to the production database; refusing to continue.');
  }
  if (uriDatabase && uriDatabase !== TEST_DATABASE) {
    throw new Error('MONGO_TEST_URI points to an unexpected database; refusing to continue.');
  }

  return uriDatabase || null;
}

export function assertTestDatabaseIdentity(connection) {
  const connectedDatabase = connection?.db?.databaseName ?? connection?.name;
  if (connectedDatabase !== TEST_DATABASE) {
    throw new Error('Connected database identity could not be verified as the TEST database.');
  }
  return connectedDatabase;
}

export function validateAdminPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    throw new Error('Password must be between 12 and 1024 characters.');
  }
  return password;
}

export async function readHidden(prompt, { stdin = process.stdin, stdout = process.stdout } = {}) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('Secure password input requires an interactive terminal.');
  }

  return new Promise((resolve, reject) => {
    let password = '';
    const previousRawMode = stdin.isRaw;
    let finished = false;
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();

    const finish = (error) => {
      if (finished) return;
      finished = true;
      stdin.off('data', onData);
      stdin.setRawMode(Boolean(previousRawMode));
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(password);
    };

    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') return finish(new Error('Provisioning cancelled.'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u007f' || character === '\b') {
          if (password.length) {
            password = password.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        if (character >= ' ' && character !== '\u007f') {
          password += character;
          stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}

export async function createTestAdmin({ adminModel, password, name, email = TEST_ADMIN_EMAIL, hash = hashPassword }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  if (normalizedEmail !== TEST_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('Provisioning is restricted to the configured TEST admin email.');
  }
  const cleanName = String(name ?? '').trim();
  if (!cleanName || cleanName.length > 80) throw new Error('Admin name did not pass validation.');
  validateAdminPassword(password);

  if (await adminModel.exists({ email: normalizedEmail })) {
    throw new Error('The TEST admin account already exists; no account was changed.');
  }
  if (await adminModel.exists({ role: 'OWNER' })) {
    throw new Error('An OWNER account already exists in the TEST database; no account was created.');
  }

  const passwordHash = await hash(password);
  try {
    await adminModel.create({
      name: cleanName,
      email: normalizedEmail,
      passwordHash,
      role: 'OWNER',
      isActive: true,
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new Error('A conflicting TEST admin account exists; no existing account was overwritten.');
    }
    throw error;
  }
}

function safeFailureCategory(error) {
  if (Number(error?.code) === 8000) return 'MongoDB authorization error 8000; TEST database access must be fixed first';
  if (error?.code === 18 || error?.codeName === 'AuthenticationFailed') return 'MongoDB authentication failure';
  if (error?.code === 11000) return 'duplicate account conflict';
  return 'unexpected failure; sensitive error details were suppressed';
}

async function main() {
  dotenv.config({ path: envFilePath });
  const uri = process.env.MONGO_TEST_URI?.trim();
  validateTestMongoUri(uri);

  await mongoose.connect(uri, { dbName: TEST_DATABASE, serverSelectionTimeoutMS: 12000 });
  assertTestDatabaseIdentity(mongoose.connection);

  if (await AdminUser.exists({ email: TEST_ADMIN_EMAIL.toLowerCase() })) {
    throw new Error('The TEST admin account already exists; no account was changed.');
  }
  if (await AdminUser.exists({ role: 'OWNER' })) {
    throw new Error('An OWNER account already exists in the TEST database; no account was created.');
  }

  const name = (await readHiddenName()).trim();
  if (!name || name.length > 80) throw new Error('Admin name did not pass validation.');

  const password = validateAdminPassword(await readHidden('New TEST admin password (12+ characters, hidden): '));
  const confirmation = await readHidden('Confirm TEST admin password (hidden): ');
  if (password !== confirmation) throw new Error('Password confirmation did not match.');

  await createTestAdmin({ adminModel: AdminUser, password, name });
  console.log(`TEST OWNER account created for ${TEST_ADMIN_EMAIL}.`);
}

async function readHiddenName() {
  if (!process.stdin.isTTY) throw new Error('Interactive TEST admin provisioning requires a terminal.');
  const { createInterface } = await import('node:readline');
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => readline.question('TEST OWNER name: ', (answer) => {
    readline.close();
    resolve(answer);
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let category = 'unexpected failure';
  try {
    await main();
  } catch (error) {
    category = safeFailureCategory(error);
    console.error(`TEST admin provisioning stopped: ${category}.`);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect().catch(() => {});
  }
}
