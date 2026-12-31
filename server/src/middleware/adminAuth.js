import { AdminUser } from '../models/AdminUser.js';
import { ADMIN_COOKIE_NAME, getJwtSecret, verifyAdminToken } from '../auth/adminSecurity.js';
import { permissionsForRole, resolveAdminRole } from '../auth/rolePermissions.js';

function readCookie(req, name) {
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader !== 'string') return null;
  for (const segment of cookieHeader.split(';')) {
    const separator = segment.indexOf('=');
    if (separator < 0 || segment.slice(0, separator).trim() !== name) continue;
    return segment.slice(separator + 1).trim();
  }
  return null;
}

export async function requireAdmin(req, res, next) {
  const secret = getJwtSecret();
  if (!secret) return res.status(503).json({ message: 'Admin authentication is not configured.' });
  const token = readCookie(req, ADMIN_COOKIE_NAME);
  const payload = verifyAdminToken(token, secret);
  if (!payload) return res.status(401).json({ message: 'Admin authentication is required.' });
  try {
    const admin = await AdminUser.findById(payload.sub).select('+sessionVersion').lean();
    if (!admin || !admin.isActive || Number(admin.sessionVersion || 0) !== payload.ver) {
      return res.status(401).json({ message: 'Admin authentication is required.' });
    }
    const resolvedRole = await resolveAdminRole(admin.role);
    if (!resolvedRole) return res.status(403).json({ code: 'FORBIDDEN', message: 'This account role is not supported.' });
    req.admin = { id: String(admin._id), name: admin.name, email: admin.email, role: admin.role, permissions: resolvedRole.permissions };
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(...roles) {
  const allowed = new Set(roles);
  return (req, res, next) => {
    if (!req.admin) return res.status(401).json({ message: 'Admin authentication is required.' });
    if (!allowed.has(req.admin.role)) return res.status(403).json({ message: 'You do not have permission to access this resource.' });
    return next();
  };
}

export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.admin) return res.status(401).json({ message: 'Admin authentication is required.' });
    const permissions = req.admin.permissions || permissionsForRole(req.admin.role);
    if (!permissions.includes('*') && !permissions.includes(permission)) {
      return res.status(403).json({ code: 'FORBIDDEN', message: 'You do not have permission to access this resource.' });
    }
    return next();
  };
}

export function requireAdminCsrf(allowedOrigins) {
  const origins = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (!origin || origin === 'null' || !origins.has(origin) || req.get('X-Glamour-Admin') !== '1') {
      return res.status(403).json({ message: 'The admin request could not be verified.' });
    }
    return next();
  };
}

export { readCookie };
