import mongoose from 'mongoose';

const staffMemberSchema = new mongoose.Schema({
  employeeId: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, required: true, trim: true, maxlength: 20 },
  role: { type: String, required: true, trim: true, maxlength: 60 },
  shift: { type: String, required: true, trim: true, maxlength: 80 },
  status: { type: String, required: true, enum: ['ACTIVE', 'ON_LEAVE', 'INACTIVE'], default: 'ACTIVE' },
  joinedAt: { type: Date, required: true, default: Date.now },
  attendance: {
    status: { type: String, enum: ['PRESENT', 'ON_LEAVE', 'ABSENT'], default: null },
    date: { type: Date, default: null },
  },
}, { collection: 'staff_members', timestamps: true, versionKey: false });

staffMemberSchema.index({ employeeId:  1 }, { unique: true, name: 'unique_staff_employee_id' });
staffMemberSchema.index({ email: 1 }, { unique: true, name: 'unique_staff_email' });
staffMemberSchema.index({ status: 1, role: 1, createdAt: -1 }, { name: 'staff_status_role_created' });

export const StaffMember = mongoose.models.StaffMember || mongoose.model('StaffMember', staffMemberSchema);
