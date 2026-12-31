import { Router } from 'express';
import { ContactEnquiry } from '../models/ContactEnquiry.js';
import { createInMemoryRateLimiter } from '../middleware/createInMemoryRateLimiter.js';

const inquiryTypes = new Set(['General Enquiry', 'Order Enquiry', 'Reservation', 'Feedback', 'Business Enquiry', 'Other']);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phonePattern = /^[0-9+() -]{8,20}$/;

function clean(value) {
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

export function validateContactEnquiry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Enter your contact details and message.' };
  const name = typeof body.name === 'string' ? clean(body.name) : '';
  const email = typeof body.email === 'string' ? clean(body.email).toLowerCase() : '';
  const phone = typeof body.phone === 'string' ? clean(body.phone) : '';
  const inquiryType = typeof body.inquiryType === 'string' ? clean(body.inquiryType) : '';
  const message = typeof body.message === 'string' ? clean(body.message) : '';
  const submissionId = typeof body.submissionId === 'string' ? clean(body.submissionId) : '';
  if (name.length < 2 || name.length > 80) return { error: 'Name must be between 2 and 80 characters.' };
  if (email.length > 254 || !emailPattern.test(email)) return { error: 'Enter a valid email address.' };
  if (phone && (!phonePattern.test(phone) || phone.replace(/\D/g, '').length < 8 || phone.replace(/\D/g, '').length > 15)) return { error: 'Enter a valid phone number, or leave the phone field empty.' };
  if (!inquiryTypes.has(inquiryType)) return { error: 'Choose a valid inquiry type.' };
  if (message.length < 5 || message.length > 2000) return { error: 'Message must be between 5 and 2000 characters.' };
  if (submissionId && (submissionId.length > 64 || !/^[A-Za-z0-9-]+$/.test(submissionId))) return { error: 'This submission could not be identified. Please try again.' };
  return { value: { name, email, phone, inquiryType, message, ...(submissionId ? { submissionId } : {}) } };
}

export function createContactRouter({ enquiries = ContactEnquiry } = {}) {
  const router = Router();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 5;
  const limitContact = createInMemoryRateLimiter({
    windowMs,
    max: maxAttempts,
    message: 'Too many messages were sent. Please try again later.',
  });

  router.post('/', limitContact, async (req, res, next) => {
    const { value, error } = validateContactEnquiry(req.body);
    if (error) return res.status(400).json({ message: error });
    try {
      if (value.submissionId) {
        const existing = await enquiries.findOne({ submissionId: value.submissionId }).lean();
        if (existing) return res.status(200).json({ enquiry: { id: String(existing._id), status: existing.status } });
      }
      const enquiry = await enquiries.create(value);
      return res.status(201).json({ enquiry: { id: String(enquiry._id), status: enquiry.status } });
    } catch (saveError) {
      if (saveError?.code === 11000 && value.submissionId) {
        const existing = await enquiries.findOne({ submissionId: value.submissionId }).lean();
        if (existing) return res.status(200).json({ enquiry: { id: String(existing._id), status: existing.status } });
      }
      return next(saveError);
    }
  });

  return router;
}
