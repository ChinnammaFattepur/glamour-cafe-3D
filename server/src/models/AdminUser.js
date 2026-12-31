import mongoose from 'mongoose';

const adminUserSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, required: true, trim: true, uppercase: true, maxlength: 40, match: /^[A-Z][A-Z0-9_]*$/ },
  isActive: { type: Boolean, required: true, default: true },
  lastLoginAt: { type: Date, default: null },
  sessionVersion: { type: Number, required: true, default: 0, select: false },
  ownerRecoveryUsedAt: { type: Date, default: null, select: false },
}, { collection: 'admin_users', timestamps: true, versionKey: false });

adminUserSchema.index({ email: 1 }, { unique: true, name: 'unique_admin_email' });
adminUserSchema.index(
  { role: 1 },
  { unique: true, partialFilterExpression: { role: 'OWNER' }, name: 'single_owner_account' },
);

export const AdminUser = mongoose.models.AdminUser || mongoose.model('AdminUser', adminUserSchema);
