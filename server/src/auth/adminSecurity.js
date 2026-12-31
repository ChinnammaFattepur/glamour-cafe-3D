import { createHmac, randomBytes, scrypt as callbackScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(callbackScrypt);
const scryptCost = 32768;
const scryptBlockSize = 8;
const scryptParallelism = 1;
const passwordKeyLength = 64;
export const ADMIN_COOKIE_NAME = 'glamour_admin_session';
export const ADMIN_TOKEN_SECONDS = 15 * 60;

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) {
    throw new Error('Password must be between 12 and 1024 characters.');
  }
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, passwordKeyLength, {
    N: scryptCost,
    r: scryptBlockSize,
    p: scryptParallelism,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${scryptCost}$${scryptBlockSize}$${scryptParallelism}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password, encodedHash) {
  if (typeof password !== 'string' || typeof encodedHash !== 'string' || password.length > 1024) return false;
  const [scheme, n, r, p, saltText, keyText, extra] = encodedHash.split('$');
  if (scheme !== 'scrypt' || extra !== undefined || !/^\d+$/.test(n) || !/^\d+$/.test(r) || !/^\d+$/.test(p)) return false;
  const N = Number(n); const blockSize = Number(r); const parallelism = Number(p);
  if (N !== scryptCost || blockSize !== scryptBlockSize || parallelism !== scryptParallelism) return false;
  let salt; let expected;
  try { salt = Buffer.from(saltText, 'base64url'); expected = Buffer.from(keyText, 'base64url'); } catch { return false; }
  if (salt.length !== 16 || expected.length !== passwordKeyLength) return false;
  const actual = await scrypt(password, salt, expected.length, {
    N,
    r: blockSize,
    p: parallelism,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(actual, expected);
}

export function getJwtSecret() {
  const secret = process.env.ADMIN_JWT_SECRET;
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) return null;
  return secret;
}

export function signAdminToken(admin, secret, nowSeconds = Math.floor(Date.now() / 1000), lifetimeSeconds = ADMIN_TOKEN_SECONDS) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) throw new Error('JWT secret is not configured.');
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'glamour-cafe-admin',
    aud: 'glamour-cafe-admin',
    sub: String(admin.id ?? admin._id),
    role: admin.role,
    ver: Number(admin.sessionVersion || 0),
    iat: nowSeconds,
    exp: nowSeconds + lifetimeSeconds,
  })).toString('base64url');
  const signed = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(signed).digest('base64url');
  return `${signed}.${signature}`;
}

export function verifyAdminToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  try {
    const [headerPart, payloadPart, signaturePart] = parts;
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    const expected = createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest();
    const actual = Buffer.from(signaturePart, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    if (payload.iss !== 'glamour-cafe-admin' || payload.aud !== 'glamour-cafe-admin') return null;
    if (typeof payload.sub !== 'string' || !payload.sub || !Number.isInteger(payload.ver) || !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) return null;
    if (payload.exp <= nowSeconds || payload.iat > nowSeconds + 30) return null;
    return payload;
  } catch {
    return null;
  }
}

export function adminCookieOptions(isProduction = process.env.NODE_ENV === 'production') {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: '/api/admin',
    maxAge: ADMIN_TOKEN_SECONDS * 1000,
  };
}

export function createLoginRateLimiter({ limit = 5, windowMs = 15 * 60 * 1000, maxKeys = 10000 } = {}) {
  const failures = new Map();
  return {
    blocked(key, now = Date.now()) {
      const entry = failures.get(key);
      if (!entry || entry.resetAt <= now) {
        failures.delete(key);
        return false;
      }
      return entry.count >= limit;
    },
    fail(key, now = Date.now()) {
      const entry = failures.get(key);
      if (!entry || entry.resetAt <= now) {
        if (!entry && failures.size >= maxKeys) failures.delete(failures.keys().next().value);
        failures.set(key, { count: 1, resetAt: now + windowMs });
      }
      else entry.count += 1;
      if (failures.size > maxKeys) {
        for (const [candidate, value] of failures) {
          if (value.resetAt <= now) failures.delete(candidate);
          if (failures.size <= maxKeys) break;
        }
      }
    },
    reset(key) { failures.delete(key); },
    retryAfterSeconds(key, now = Date.now()) {
      const entry = failures.get(key);
      return entry ? Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) : 0;
    },
  };
}
