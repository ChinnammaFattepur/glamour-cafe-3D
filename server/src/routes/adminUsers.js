import { Router } from 'express';
import { AdminUser } from '../models/AdminUser.js';
import { AdminRole } from '../models/AdminRole.js';
import { hashPassword } from '../auth/adminSecurity.js';
import { permissionsForRole } from '../auth/rolePermissions.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';

const provisionableRoles = new Set(['CASHIER', 'KITCHEN', 'MANAGER']);
const builtInRoles = [
  { key: 'CASHIER', name: 'Cashier', system: true },
  { key: 'KITCHEN', name: 'Kitchen', system: true },
  { key: 'MANAGER', name: 'Manager', system: true },
];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const roleNamePattern = /^[A-Za-z][A-Za-z0-9 _-]*$/;
const roleKeyForName = (name) => name.trim().toUpperCase().replace(/[\s-]+/g, '_');

export function createAdminUsersRouter({ allowedOrigins, authenticate = requireAdmin, users = AdminUser, roles = AdminRole, hash = hashPassword } = {}) {
  const router = Router();
  router.use(authenticate, requirePermission('users:manage'));
  const csrf = requireAdminCsrf(allowedOrigins);

  router.get('/roles', async (_req, res, next) => {
    try {
      const customRoles = await roles.find({}).select('key name permissions').sort({ name: 1 }).lean();
      return res.json({ roles: [...builtInRoles, ...customRoles.map((role) => ({
        key: role.key,
        name: role.name,
        system: false,
        permissionsConfigured: Array.isArray(role.permissions) && role.permissions.length > 0,
      }))] });
    } catch (error) { return next(error); }
  });

  router.post('/roles', csrf, async (req, res, next) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length < 2 || name.length > 40 || !roleNamePattern.test(name)) {
      return res.status(400).json({ message: 'Role name must be 2–40 characters and use letters, numbers, spaces, hyphens, or underscores.' });
    }
    const key = roleKeyForName(name);
    if (provisionableRoles.has(key) || key === 'OWNER' || key === 'STAFF') {
      return res.status(409).json({ message: 'That role name is reserved.' });
    }
    try {
      if (await roles.exists({ key })) return res.status(409).json({ message: 'A role with that name already exists.' });
      const role = await roles.create({ key, name, permissions: [] });
      return res.status(201).json({ role: { key: role.key, name: role.name, system: false, permissionsConfigured: false } });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ message: 'A role with that name already exists.' });
      return next(error);
    }
  });

  router.get('/', async (_req, res, next) => {
    try {
      const customRoles = await roles.find({}).select('key name').lean();
      const roleKeys = [...provisionableRoles, ...customRoles.map((role) => role.key)];
      const accounts = await users.find({ role: { $in: roleKeys } })
        .select('_id name email role isActive lastLoginAt updatedAt')
        .sort({ name: 1, _id: 1 })
        .lean();
      return res.json({ accounts: accounts.map((account) => ({
        id: String(account._id ?? account.id), name: account.name, email: account.email,
        role: account.role, roleName: [...builtInRoles, ...customRoles].find((role) => role.key === account.role)?.name || account.role, isActive: account.isActive,
        lastLoginAt: account.lastLoginAt ?? null, updatedAt: account.updatedAt ?? null,
      })) });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/', csrf, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['name', 'email', 'password', 'role'].includes(key))) {
      return res.status(400).json({ message: 'Account details are invalid.' });
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = typeof body.role === 'string' ? body.role.trim().toUpperCase() : '';
    if (!name || name.length > 80 || !emailPattern.test(email) || email.length > 254 ||
      typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 1024 ||
      !/^[A-Z][A-Z0-9_]{0,39}$/.test(role)) {
      return res.status(400).json({ message: 'Provide a valid name, email, password, and role.' });
    }

    try {
      if (!provisionableRoles.has(role) && !await roles.exists({ key: role })) return res.status(400).json({ message: 'Choose an existing role.' });
      if (await users.exists({ email })) return res.status(409).json({ message: 'An account with that email already exists.' });
      const passwordHash = await hash(body.password);
      const user = await users.create({ name, email, role, passwordHash, isActive: true });
      return res.status(201).json({ admin: {
        id: String(user._id ?? user.id), name: user.name, email: user.email,
        role: user.role, isActive: user.isActive, permissions: permissionsForRole(user.role),
      } });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ message: 'An account with that email already exists.' });
      return next(error);
    }
  });

  router.patch('/:id', csrf, async (req, res, next) => {
    const body = req.body;
    const allowedFields = new Set(['name', 'email', 'password', 'role', 'isActive']);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length === 0 || Object.keys(body).some((key) => !allowedFields.has(key))) {
      return res.status(400).json({ message: 'Account updates are invalid.' });
    }

    const updates = {};
    if (Object.hasOwn(body, 'name')) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) {
        return res.status(400).json({ message: 'Account name is invalid.' });
      }
      updates.name = body.name.trim();
    }
    if (Object.hasOwn(body, 'email')) {
      if (typeof body.email !== 'string' || !emailPattern.test(body.email.trim().toLowerCase()) || body.email.trim().length > 254) {
        return res.status(400).json({ message: 'Account email is invalid.' });
      }
      updates.email = body.email.trim().toLowerCase();
    }
    if (Object.hasOwn(body, 'role')) {
      const role = typeof body.role === 'string' ? body.role.trim().toUpperCase() : '';
      if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(role) || (!provisionableRoles.has(role) && !await roles.exists({ key: role }))) return res.status(400).json({ message: 'Choose an existing role.' });
      updates.role = role;
    }
    if (Object.hasOwn(body, 'isActive')) {
      if (typeof body.isActive !== 'boolean') return res.status(400).json({ message: 'Account status is invalid.' });
      updates.isActive = body.isActive;
    }
    if (Object.hasOwn(body, 'password')) {
      if (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 1024) {
        return res.status(400).json({ message: 'Password must be between 12 and 1024 characters.' });
      }
    }

    try {
      if (Object.hasOwn(body, 'password')) updates.passwordHash = await hash(body.password);
      if (updates.email && await users.exists({ email: updates.email, _id: { $ne: req.params.id } })) {
        return res.status(409).json({ message: 'An account with that email already exists.' });
      }
      const account = await users.findOneAndUpdate(
        { _id: req.params.id, role: { $in: [...provisionableRoles, ...(await roles.find({}).select('key').lean()).map((role) => role.key)] } },
        { $set: updates, $inc: { sessionVersion: 1 } },
        { new: true, runValidators: true },
      ).select('_id name email role isActive lastLoginAt updatedAt').lean();
      if (!account) return res.status(404).json({ message: 'Managed account not found.' });
      const roleName = builtInRoles.find((role) => role.key === account.role)?.name ||
        (await roles.findOne({ key: account.role }).select('name').lean())?.name || account.role;
      return res.json({ account: {
        id: String(account._id ?? account.id), name: account.name, email: account.email,
        role: account.role, roleName, isActive: account.isActive,
        lastLoginAt: account.lastLoginAt ?? null, updatedAt: account.updatedAt ?? null,
      } });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ message: 'An account with that email already exists.' });
      return next(error);
    }
  });

  return router;
}
