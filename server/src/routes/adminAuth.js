import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { AdminUser } from '../models/AdminUser.js';
import {
  ADMIN_COOKIE_NAME,
  adminCookieOptions,
  createLoginRateLimiter,
  getJwtSecret,
  hashPassword,
  signAdminToken,
  verifyAdminToken,
  verifyPassword,
} from '../auth/adminSecurity.js';
import { readCookie, requireAdmin, requireAdminCsrf } from '../middleware/adminAuth.js';
import { managerReviewReadOnlyEnabled } from '../middleware/managerReviewReadOnly.js';
import { resolveAdminRole } from '../auth/rolePermissions.js';

const loginLimiter = createLoginRateLimiter();
const genericLoginMessage = 'Email or password is incorrect.';

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function publicAdmin(admin, permissions) {
  return { id: String(admin._id ?? admin.id), name: admin.name, email: admin.email, role: admin.role, permissions };
}

export function createAdminAuthRouter({ allowedOrigins, adminModel = AdminUser, rolesModel } = {}) {
  const requireCsrf = requireAdminCsrf(allowedOrigins);
  const routerInstance = Router();

  routerInstance.post('/login', requireCsrf, async (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    if (loginLimiter.blocked(key)) {
      res.set('Retry-After', String(loginLimiter.retryAfterSeconds(key)));
      return res.status(429).json({ message: 'Too many sign-in attempts. Try again later.' });
    }
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!validEmail(email) || typeof password !== 'string' || password.length < 1 || password.length > 1024) {
      loginLimiter.fail(key);
      return res.status(400).json({ message: 'Enter a valid email and password.' });
    }
    const secret = getJwtSecret();
    if (!secret) return res.status(503).json({ message: 'Admin authentication is not configured.' });
    let operation = 'admin_user_lookup';
    try {
      const admin = await adminModel.findOne({ email }).select('+passwordHash +sessionVersion');
      operation = 'password_verification';
      const matches = admin
        ? await verifyPassword(password, admin.passwordHash)
        : await verifyPassword(password, DUMMY_PASSWORD_HASH);
      if (!admin || !admin.isActive || !matches) {
        loginLimiter.fail(key);
        return res.status(401).json({ message: genericLoginMessage });
      }
      const resolvedRole = await resolveAdminRole(admin.role, rolesModel);
      if (!resolvedRole) {
        loginLimiter.fail(key);
        return res.status(401).json({ message: genericLoginMessage });
      }
      if (!managerReviewReadOnlyEnabled()) {
        operation = 'admin_user_save';
        admin.lastLoginAt = new Date();
        await admin.save();
      }
      operation = 'login_limiter_reset';
      loginLimiter.reset(key);
      operation = 'token_signing';
      const token = signAdminToken({ id: admin.id, role: admin.role, sessionVersion: admin.sessionVersion }, secret);
      operation = 'response_serialization';
      return res.cookie(ADMIN_COOKIE_NAME, token, adminCookieOptions()).json({ admin: publicAdmin(admin, resolvedRole.permissions) });
    } catch (error) {
      // Atlas authorization failures must not look like bad credentials or expose
      // driver details to the login form. Keep authentication fail-closed.
      if (Number(error?.code) === 8000) {
        console.error('Admin login failed with Atlas authorization error.', {
          operation,
          code: 8000,
        });
        return res.status(503).json({ message: 'Admin authentication is temporarily unavailable.' });
      }
      return next(error);
    }
  });

  routerInstance.get('/session', requireAdmin, (req, res) => res.json({ admin: req.admin }));

  routerInstance.post('/logout', requireCsrf, async (req, res, next) => {
    const secret = getJwtSecret();
    const token = readCookie(req, ADMIN_COOKIE_NAME);
    const payload = secret ? verifyTokenForLogout(token, secret) : null;
    try {
      if (payload) await adminModel.updateOne({ _id: payload.sub }, { $inc: { sessionVersion: 1 } });
      const { maxAge: _maxAge, ...clearOptions } = adminCookieOptions();
      return res.clearCookie(ADMIN_COOKIE_NAME, clearOptions).status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  return routerInstance;
}

function verifyTokenForLogout(token, secret) { return verifyAdminToken(token, secret); }

const DUMMY_PASSWORD_HASH = await hashPassword(`dummy-${randomBytes(32).toString('hex')}`);
