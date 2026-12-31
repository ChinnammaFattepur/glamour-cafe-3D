import 'dotenv/config';
import mongoose from 'mongoose';
import { createInterface } from 'node:readline';
import { AdminUser } from '../src/models/AdminUser.js';
import { getJwtSecret, hashPassword } from '../src/auth/adminSecurity.js';
import {
  applyOwnerPasswordRecovery,
  inspectOwnerRecoveryState,
  ownerRecoveryPasswordError,
} from '../src/auth/ownerRecovery.js';

const databaseName = 'glamour_cafe';
const approvalPhrase = 'RECOVER ACTIVE OWNER';
const args = process.argv.slice(2);
const dryRun = args.length === 1 && args[0] === '--dry-run';
const approvedRun = args.length === 1 && args[0] === '--approve';

function ask(question) {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => readline.question(question, (answer) => { readline.close(); resolve(answer); }));
}

function askHidden(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Secure interactive password input requires a terminal.');
  }
  return new Promise((resolve, reject) => {
    let password = '';
    const wasRaw = process.stdin.isRaw;
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const finish = (error) => {
      process.stdin.off('data', onData);
      process.stdin.setRawMode(Boolean(wasRaw));
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error); else resolve(password);
    };
    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') return finish(new Error('Recovery cancelled.'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u007f' || character === '\b') {
          if (password.length) { password = password.slice(0, -1); process.stdout.write('\b \b'); }
          continue;
        }
        if (character >= ' ' && character !== '\u007f') { password += character; process.stdout.write('*'); }
      }
    };
    process.stdin.on('data', onData);
  });
}

async function main() {
  if (!dryRun && !approvedRun) {
    console.error('Usage: node scripts/recover-owner.js --dry-run');
    console.error('       node scripts/recover-owner.js --approve');
    process.exitCode = 2;
    return;
  }
  if (approvedRun && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error('OWNER recovery requires a local interactive terminal.');
  }
  const uri = process.env.MONGODB_URI?.trim() || process.env.MONGO_URI?.trim();
  if (!uri) throw new Error('MongoDB configuration is missing.');
  await mongoose.connect(uri, { dbName: databaseName, serverSelectionTimeoutMS: 12000 });

  const state = await inspectOwnerRecoveryState(AdminUser);
  if (dryRun) {
    console.log(`OWNER recovery dry-run: database=${databaseName}; activeOwners=${state.activeOwnerCount}; recoveryAvailable=${state.recoveryAvailable}; no changes made.`);
    return;
  }
  if (!getJwtSecret()) throw new Error('Admin authentication is not configured.');
  if (state.activeOwnerCount !== 1) throw new Error('Recovery requires exactly one active OWNER account.');
  if (!state.recoveryAvailable) throw new Error('The one-time OWNER recovery has already been used.');

  const approval = await ask(`Type ${approvalPhrase} to approve this one-time local recovery: `);
  if (approval !== approvalPhrase) throw new Error('Operator approval was not confirmed.');

  let password = '';
  let confirmation = '';
  try {
    password = await askHidden('New OWNER password (hidden): ');
    confirmation = await askHidden('Confirm new password (hidden): ');
    const passwordError = ownerRecoveryPasswordError(password);
    if (passwordError) throw new Error(passwordError);
    if (password !== confirmation) throw new Error('Password confirmation did not match.');

    const passwordHash = await hashPassword(password);
    const recoveredAt = new Date();
    const updated = await applyOwnerPasswordRecovery(AdminUser, passwordHash, recoveredAt);
    if (!updated) throw new Error('OWNER state changed or recovery was already used; no account was updated.');
    console.info(`OWNER credential recovery completed for database=${databaseName} at=${recoveredAt.toISOString()}; previous sessions invalidated.`);
  } finally {
    password = '';
    confirmation = '';
  }
}

try {
  await main();
} catch (error) {
  const safeMessages = new Set([
    'MongoDB configuration is missing.',
    'Admin authentication is not configured.',
    'OWNER recovery requires a local interactive terminal.',
    'Recovery requires exactly one active OWNER account.',
    'The one-time OWNER recovery has already been used.',
    'Operator approval was not confirmed.',
    'Password confirmation did not match.',
    'OWNER state changed or recovery was already used; no account was updated.',
  ]);
  const safeMessage = safeMessages.has(error.message)
    ? error.message
    : error.message.startsWith('Use a password ') || error.message.startsWith('Use at least three of: ')
      ? error.message
      : 'Recovery did not complete; inspect server-side diagnostics without exposing secrets.';
  console.error(`OWNER recovery stopped: ${safeMessage}`);
  process.exitCode = 1;
} finally {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect().catch(() => {});
}
