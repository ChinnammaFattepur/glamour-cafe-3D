import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { AdminUser } from '../src/models/AdminUser.js';
import { hashPassword } from '../src/auth/adminSecurity.js';

const envFilePath = fileURLToPath(new URL('../.env', import.meta.url));
let currentStage = 'environment loading';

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
        if (character === '\u0003') return finish(new Error('Bootstrap cancelled.'));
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
  currentStage = 'environment loading';
  dotenv.config({ path: envFilePath });
  const uri = process.env.MONGODB_URI?.trim() || process.env.MONGO_URI?.trim();
  if (!uri) throw new Error('MongoDB configuration is missing.');

  currentStage = 'MongoDB connection';
  await mongoose.connect(uri, { dbName: 'glamour_cafe', serverSelectionTimeoutMS: 12000 });

  currentStage = 'index initialization';
  await AdminUser.init();

  currentStage = 'OWNER precheck';
  if (await AdminUser.exists({ role: 'OWNER' })) throw new Error('An OWNER account already exists.');

  currentStage = 'input validation';
  const name = (await ask('OWNER name: ')).trim();
  const email = (await ask('OWNER email: ')).trim().toLowerCase();
  const password = await askHidden('OWNER password (12+ characters, hidden): ');
  const confirmation = await askHidden('Confirm password (hidden): ');
  if (!name || name.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('Name or email did not pass validation.');
  }
  if (password !== confirmation || password.length < 12 || password.length > 1024) {
    throw new Error('Password confirmation or length did not pass validation.');
  }

  currentStage = 'password hashing';
  const passwordHash = await hashPassword(password);

  currentStage = 'account creation';
  await AdminUser.create({ name, email, passwordHash, role: 'OWNER', isActive: true });
  console.log('OWNER account created successfully.');
}

function classifyFailure(error, stage) {
  const errors = [];
  const pending = [error];
  const seen = new Set();
  while (pending.length && errors.length < 20) {
    const candidate = pending.shift();
    if (!candidate || typeof candidate !== 'object' || seen.has(candidate)) continue;
    seen.add(candidate);
    errors.push(candidate);
    if (candidate.cause) pending.push(candidate.cause);
    if (candidate.reason) pending.push(candidate.reason);
    if (candidate.originalError) pending.push(candidate.originalError);
  }

  const codes = errors.map((item) => String(item.code ?? '')).filter(Boolean);
  const codeNames = errors.map((item) => String(item.codeName ?? '')).filter(Boolean);
  const safeMatchText = errors.map((item) => `${item.name ?? ''} ${item.syscall ?? ''} ${item.codeName ?? ''} ${item.message ?? ''}`).join(' ').toLowerCase();

  if (codes.some((code) => ['EAI_AGAIN', 'ENOTFOUND', 'ETIMEOUT'].includes(code)) || /querysrv|dns lookup|dns resolution/.test(safeMatchText)) {
    return 'DNS timeout or resolution failure';
  }
  if (codes.includes('18') || codeNames.includes('AuthenticationFailed') || /authentication failed|bad auth/.test(safeMatchText)) {
    return 'MongoDB authentication failure';
  }
  if (codes.some((code) => ['85', '86', '11000'].includes(code)) || codeNames.some((name) => ['IndexOptionsConflict', 'IndexKeySpecsConflict', 'DuplicateKey'].includes(name)) || /index options conflict|index key specs conflict|duplicate key/.test(safeMatchText)) {
    return 'index conflict';
  }
  if (stage === 'OWNER precheck') return 'OWNER already exists';
  if (stage === 'input validation') return 'input validation';
  if (stage === 'password hashing') return 'password hashing';
  if (stage === 'account creation') return 'account creation';
  if (stage === 'index initialization') return 'index initialization';
  if (stage === 'environment loading') return 'environment configuration';
  return 'MongoDB connection';
}

try {
  await main();
} catch (error) {
  const category = classifyFailure(error, currentStage);
  console.error(`OWNER bootstrap failed at stage: ${currentStage} (category: ${category}).`);
  process.exitCode = 1;
} finally {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect().catch(() => {});
}
