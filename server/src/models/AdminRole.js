import mongoose from 'mongoose';

const adminRoleSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true, uppercase: true, maxlength: 40, match: /^[A-Z][A-Z0-9_]*$/ },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
  // New roles are deny-by-default. No API in this feature grants permissions.
  permissions: { type: [String], required: true, default: [] },
}, { collection: 'admin_roles', timestamps: true, versionKey: false });

adminRoleSchema.index({ key: 1 }, { unique: true, name: 'unique_admin_role_key' });

export const AdminRole = mongoose.models.AdminRole || mongoose.model('AdminRole', adminRoleSchema);
