import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { CafeSettings } from '../models/CafeSettings.js';
import { StaffMember } from '../models/StaffMember.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';
import { parseAdminPagination } from '../utils/adminPagination.js';

const readStaff = requirePermission('staff:read');
const manageStaff = requirePermission('staff:manage');
const deleteStaff = requirePermission('staff:delete');
const readSettings = requirePermission('settings:read');
const manageSettings = requirePermission('settings:manage');
const roles = ['Cafe Manager', 'Barista', 'Chef', 'Kitchen Staff', 'Service Staff'];
const statuses = ['ACTIVE', 'ON_LEAVE', 'INACTIVE'];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const urlPattern = /^https:\/\//i;

function fail(res, status, message) { return res.status(status).json({ message }); }
function safeId() { return randomUUID(); }
function isPlainObject(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function validObjectId(value) { return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value); }

export function staffInput(body, partial = false) {
  if (!isPlainObject(body)) return { error: 'Staff details are required.' };
  const result = {};
  const fields = ['employeeId', 'name', 'email', 'phone', 'role', 'shift', 'status', 'joinedAt'];
  for (const field of fields) {
    if (partial && !Object.hasOwn(body, field)) continue;
    if (field === 'joinedAt') {
      const date = body.joinedAt ? new Date(body.joinedAt) : new Date();
      if (Number.isNaN(date.getTime())) return { error: 'Joining date is invalid.' };
      result.joinedAt = date;
      continue;
    }
    const value = typeof body[field] === 'string' ? body[field].trim() : '';
    if (field === 'employeeId' && !value && !partial) continue;
    if (field === 'name' && (!value || value.length > 80)) return { error: 'Name must contain 1 to 80 characters.' };
    if (field === 'employeeId' && (value.length > 24 || (value && !/^[A-Z0-9-]+$/i.test(value)))) return { error: 'Employee ID may contain letters, numbers and hyphens (24 characters max).' };
    if (field === 'email' && (!emailPattern.test(value) || value.length > 254)) return { error: 'Enter a valid email address.' };
    if (field === 'phone' && (!/^[0-9+() -]{8,20}$/.test(value) || value.replace(/\D/g, '').length < 8)) return { error: 'Enter a valid phone number.' };
    if (field === 'role' && !roles.includes(value)) return { error: 'Choose a supported staff role.' };
    if (field === 'shift' && (!value || value.length > 80)) return { error: 'Shift must contain 1 to 80 characters.' };
    if (field === 'status' && !statuses.includes(value.toUpperCase())) return { error: 'Choose a supported employment status.' };
    if (field === 'status') result.status = value.toUpperCase();
    else if (field !== 'employeeId' || value) result[field] = field === 'email' ? value.toLowerCase() : field === 'employeeId' ? value.toUpperCase() : value;
  }
  return { value: result };
}

export function settingsInput(section, body) {
  const rules = {
    general: {
      cafeName: (v) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 100,
      tagline: (v) => typeof v === 'string' && v.length <= 160,
      email: (v) => typeof v === 'string' && emailPattern.test(v.trim()) && v.length <= 254,
      phone: (v) => typeof v === 'string' && /^[0-9+() -]{8,20}$/.test(v.trim()) && v.trim().replace(/\D/g, '').length >= 8,
      website: (v) => typeof v === 'string' && (!v.trim() || (urlPattern.test(v.trim()) && v.length <= 300)),
      currency: (v) => ['INR', 'USD', 'EUR', 'GBP'].includes(v),
      address: (v) => typeof v === 'string' && v.length <= 500,
      description: (v) => typeof v === 'string' && v.length <= 250,
    },
    branding: { logoPath: (v) => typeof v === 'string' && v.length <= 300 && (!v || (/^\/(?!\/)[\w./-]+$/.test(v) && !v.includes('..'))) },
    hours: Object.fromEntries(['weekdayOpen', 'weekdayClose', 'weekendOpen', 'weekendClose'].map((key) => [key, (v) => typeof v === 'string' && timePattern.test(v)])),
    socialLinks: Object.fromEntries(['instagram', 'facebook', 'youtube'].map((key) => [key, (v) => typeof v === 'string' && (!v.trim() || (urlPattern.test(v.trim()) && v.length <= 300))])),
  };
  if (!rules[section] || !isPlainObject(body)) return { error: 'Settings update is invalid.' };
  const value = {};
  for (const [key, entry] of Object.entries(body)) {
    if (!rules[section][key] || !rules[section][key](entry)) return { error: `The ${key} setting is invalid.` };
    value[key] = typeof entry === 'string' ? entry.trim() : entry;
  }
  if (!Object.keys(value).length) return { error: 'Provide at least one setting to update.' };
  return { value };
}

function serializeStaff(member, { includeContacts = true } = {}) {
  return {
    id: String(member._id), employeeId: member.employeeId, name: member.name,
    ...(includeContacts ? { email: member.email, phone: member.phone } : {}),
    role: member.role, shift: member.shift, status: member.status, joinedAt: member.joinedAt,
    attendance: member.attendance?.status || null, attendanceDate: member.attendance?.date || null,
  };
}

export function createAdminWorkspaceRouter({
  allowedOrigins, authenticate = requireAdmin, staffMembers = StaffMember, cafeSettings = CafeSettings,
} = {}) {
  const router = Router();
  const csrf = requireAdminCsrf(allowedOrigins);
  router.use(authenticate);

  router.get('/staff', readStaff, async (req, res, next) => {
    const pagination = parseAdminPagination(req.query, { defaultLimit: 5, maxLimit: 50 });
    if (!pagination) return fail(res, 400, 'Page or limit is invalid.');
    const { page, limit, skip } = pagination;
    try {
      const filter = {};
      if (req.query.status && req.query.status !== 'all') {
        const status = String(req.query.status).toUpperCase();
        if (!statuses.includes(status)) return fail(res, 400, 'Staff status filter is invalid.');
        filter.status = status;
      }
      if (req.query.role && req.query.role !== 'all') {
        if (!roles.includes(req.query.role)) return fail(res, 400, 'Staff role filter is invalid.');
        filter.role = req.query.role;
      }
      if (req.query.search) {
        const search = String(req.query.search).trim().slice(0, 100);
        if (search) {
          const pattern = { $regex: escapeRegex(search), $options: 'i' };
          const searchableFields = req.admin.role === 'STAFF'
            ? ['name', 'employeeId', 'role']
            : ['name', 'employeeId', 'email', 'phone', 'role'];
          filter.$or = searchableFields.map((field) => ({ [field]: pattern }));
          if (req.admin.role !== 'STAFF') {
            const digits = search.replace(/\D/g, '');
            if (digits.length >= 3) {
              filter.$or.push({ phone: { $regex: digits.split('').map(escapeRegex).join('\\D*') } });
            }
          }
        }
      }
      const [items, total] = await Promise.all([
        staffMembers.find(filter).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit).lean(),
        staffMembers.countDocuments(filter),
      ]);
      return res.json({
        items: items.map((item) => serializeStaff(item, { includeContacts: req.admin.role !== 'STAFF' })),
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      });
    } catch (error) { return next(error); }
  });

  router.get('/staff/stats', readStaff, async (_req, res, next) => {
    try {
      const [total, active, onLeave, inactive, newThisMonth] = await Promise.all([
        staffMembers.countDocuments(), staffMembers.countDocuments({ status: 'ACTIVE' }), staffMembers.countDocuments({ status: 'ON_LEAVE' }), staffMembers.countDocuments({ status: 'INACTIVE' }),
        staffMembers.countDocuments({ createdAt: { $gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) } }),
      ]);
      return res.json({ stats: { total, active, onLeave, inactive, newThisMonth } });
    } catch (error) { return next(error); }
  });

  router.get('/staff/roles', readStaff, async (_req, res, next) => {
    try {
      const rows = await staffMembers.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]);
      return res.json({ roles: rows.map((row) => ({ name: row._id, count: row.count })) });
    } catch (error) { return next(error); }
  });

  router.get('/staff/attendance', readStaff, async (_req, res, next) => {
    try {
      const start = new Date(); start.setUTCHours(0, 0, 0, 0);
      const end = new Date(start); end.setUTCDate(end.getUTCDate() + 1);
      const [total, present, onLeave, absent] = await Promise.all([
        staffMembers.countDocuments(), staffMembers.countDocuments({ 'attendance.date': { $gte: start, $lt: end }, 'attendance.status': 'PRESENT' }),
        staffMembers.countDocuments({ 'attendance.date': { $gte: start, $lt: end }, 'attendance.status': 'ON_LEAVE' }), staffMembers.countDocuments({ 'attendance.date': { $gte: start, $lt: end }, 'attendance.status': 'ABSENT' }),
      ]);
      const recorded = present + onLeave + absent;
      return res.json({ attendance: { date: start.toISOString().slice(0, 10), totalStaff: total, recorded, available: recorded > 0, present, onLeave, absent, unrecorded: Math.max(0, total - recorded) } });
    } catch (error) { return next(error); }
  });

  router.get('/staff/:id', readStaff, async (req, res, next) => {
    if (!validObjectId(req.params.id)) return fail(res, 400, 'Staff ID is invalid.');
    try {
      const member = await staffMembers.findById(req.params.id).lean();
      return member
        ? res.json({ staff: serializeStaff(member, { includeContacts: req.admin.role !== 'STAFF' }) })
        : fail(res, 404, 'Staff member not found.');
    } catch (error) { return next(error); }
  });

  router.post('/staff', csrf, manageStaff, async (req, res, next) => {
    const parsed = staffInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    try {
      const value = parsed.value;
      const employeeId = value.employeeId || `EMP-${Date.now().toString(36).toUpperCase()}-${safeId().slice(0, 4).toUpperCase()}`;
      const staff = await staffMembers.create({ ...value, employeeId });
      return res.status(201).json({ staff: serializeStaff(staff.toObject()) });
    } catch (error) {
      if (error.code === 11000) return fail(res, 409, 'Employee ID or email already exists.');
      return next(error);
    }
  });

  router.patch('/staff/:id', csrf, manageStaff, async (req, res, next) => {
    if (!validObjectId(req.params.id)) return fail(res, 400, 'Staff ID is invalid.');
    const parsed = staffInput(req.body, true);
    if (parsed.error || !Object.keys(parsed.value || {}).length) return fail(res, 400, parsed.error || 'Provide staff fields to update.');
    try {
      const staff = await staffMembers.findByIdAndUpdate(req.params.id, { $set: parsed.value }, { new: true, runValidators: true });
      return staff ? res.json({ staff: serializeStaff(staff.toObject()) }) : fail(res, 404, 'Staff member not found.');
    } catch (error) {
      if (error.code === 11000) return fail(res, 409, 'Employee ID or email already exists.');
      return next(error);
    }
  });

  router.patch('/staff/:id/attendance', csrf, manageStaff, async (req, res, next) => {
    if (!validObjectId(req.params.id)) return fail(res, 400, 'Staff ID is invalid.');
    const status = req.body?.status;
    const date = req.body?.date ? new Date(req.body.date) : new Date();
    if (!['PRESENT', 'ON_LEAVE', 'ABSENT'].includes(status) || Number.isNaN(date.getTime())) return fail(res, 400, 'Attendance status or date is invalid.');
    try {
      date.setUTCHours(0, 0, 0, 0);
      const staff = await staffMembers.findByIdAndUpdate(req.params.id, { $set: { 'attendance.status': status, 'attendance.date': date } }, { new: true, runValidators: true });
      return staff ? res.json({ staff: serializeStaff(staff.toObject()) }) : fail(res, 404, 'Staff member not found.');
    } catch (error) { return next(error); }
  });

  router.delete('/staff/:id', csrf, deleteStaff, async (req, res, next) => {
    if (!validObjectId(req.params.id)) return fail(res, 400, 'Staff ID is invalid.');
    try {
      const deleted = await staffMembers.findByIdAndDelete(req.params.id);
      return deleted ? res.status(204).end() : fail(res, 404, 'Staff member not found.');
    } catch (error) { return next(error); }
  });

  router.get('/settings', readSettings, async (_req, res, next) => {
    try {
      const settings = await cafeSettings.findById('cafe-settings').lean();
      return res.json({ settings: settings || new cafeSettings().toObject() });
    } catch (error) { return next(error); }
  });

  for (const section of ['general', 'branding', 'hours', 'socialLinks']) {
    router.patch(`/settings/${section}`, csrf, manageSettings, async (req, res, next) => {
      const parsed = settingsInput(section, req.body);
      if (parsed.error) return fail(res, 400, parsed.error);
      try {
        const set = Object.fromEntries(Object.entries(parsed.value).map(([key, value]) => [`${section}.${key}`, value]));
        const settings = await cafeSettings.findByIdAndUpdate('cafe-settings', { $set: set, $setOnInsert: { _id: 'cafe-settings' } }, { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true });
        return res.json({ settings: settings.toObject() });
      } catch (error) { return next(error); }
    });
  }
  return router;
}
