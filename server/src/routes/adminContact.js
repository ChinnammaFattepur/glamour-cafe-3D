import { Router } from 'express';
import { ContactEnquiry } from '../models/ContactEnquiry.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';
import { parseAdminPagination } from '../utils/adminPagination.js';

const readContact = requirePermission('contact:read');
const manageContact = requirePermission('contact:manage');
const statuses = ['New', 'In Progress', 'Resolved'];

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function buildContactEnquiryQuery(query = {}) {
  const pagination = parseAdminPagination(query, { defaultLimit: 10, maxLimit: 50 });
  if (!pagination) return { error: 'Page or limit is invalid.' };
  const { page, limit, skip } = pagination;
  const filter = {};
  if (query.status && query.status !== 'all') {
    if (!statuses.includes(query.status)) return { error: 'Enquiry status filter is invalid.' };
    filter.status = query.status;
  }
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 100) : '';
  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: 'i' };
    filter.$or = ['name', 'email', 'phone', 'inquiryType', 'message'].map((field) => ({ [field]: pattern }));
  }
  return { filter, page, limit, skip };
}

export function contactEnquiryStatus(body) {
  if (!body || typeof body.status !== 'string' || !statuses.includes(body.status)) return { error: 'Choose New, In Progress, or Resolved.' };
  return { value: body.status };
}

function serialize(enquiry) {
  return {
    id: String(enquiry._id),
    name: enquiry.name,
    email: enquiry.email,
    phone: enquiry.phone || '',
    inquiryType: enquiry.inquiryType,
    message: enquiry.message,
    status: enquiry.status,
    createdAt: enquiry.createdAt,
    updatedAt: enquiry.updatedAt,
  };
}

export function createAdminContactRouter({ allowedOrigins }) {
  const router = Router();
  router.use(requireAdmin, readContact);
  const csrf = requireAdminCsrf(allowedOrigins);

  router.get('/', async (req, res, next) => {
    const parsed = buildContactEnquiryQuery(req.query);
    if (parsed.error) return res.status(400).json({ message: parsed.error });
    try {
      const [items, total] = await Promise.all([
        ContactEnquiry.find(parsed.filter).sort({ createdAt: -1 }).skip(parsed.skip).limit(parsed.limit).lean(),
        ContactEnquiry.countDocuments(parsed.filter),
      ]);
      return res.json({ items: items.map(serialize), pagination: { page: parsed.page, limit: parsed.limit, total, pages: Math.ceil(total / parsed.limit) } });
    } catch (error) { return next(error); }
  });

  router.get('/:id', async (req, res, next) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ message: 'Enquiry ID is invalid.' });
    try {
      const enquiry = await ContactEnquiry.findById(req.params.id).lean();
      if (!enquiry) return res.status(404).json({ message: 'Contact enquiry not found.' });
      return res.json({ enquiry: serialize(enquiry) });
    } catch (error) { return next(error); }
  });

  router.patch('/:id', csrf, manageContact, async (req, res, next) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ message: 'Enquiry ID is invalid.' });
    const parsed = contactEnquiryStatus(req.body);
    if (parsed.error) return res.status(400).json({ message: parsed.error });
    try {
      const enquiry = await ContactEnquiry.findByIdAndUpdate(req.params.id, { $set: { status: parsed.value } }, { new: true, runValidators: true }).lean();
      if (!enquiry) return res.status(404).json({ message: 'Contact enquiry not found.' });
      return res.json({ enquiry: serialize(enquiry) });
    } catch (error) { return next(error); }
  });

  return router;
}
