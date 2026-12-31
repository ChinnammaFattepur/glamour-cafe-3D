import mongoose from 'mongoose';

const contactEnquirySchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, trim: true, maxlength: 20, default: '' },
  inquiryType: { type: String, required: true, enum: ['General Enquiry', 'Order Enquiry', 'Reservation', 'Feedback', 'Business Enquiry', 'Other'] },
  message: { type: String, required: true, trim: true, minlength: 5, maxlength: 2000 },
  status: { type: String, enum: ['New', 'In Progress', 'Resolved'], default: 'New', required: true },
  submissionId: { type: String, trim: true, maxlength: 64, unique: true, sparse: true },
}, { collection: 'contact_enquiries', timestamps: true, versionKey: false });

export const ContactEnquiry = mongoose.models.ContactEnquiry || mongoose.model('ContactEnquiry', contactEnquirySchema);
