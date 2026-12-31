import mongoose from 'mongoose';

const cafeSettingsSchema = new mongoose.Schema({
  _id: { type: String, default: 'cafe-settings' },
  general: {
    cafeName: { type: String, default: 'Glamour Cafe', trim: true, maxlength: 100 },
    tagline: { type: String, default: '', trim: true, maxlength: 160 },
    email: { type: String, default: '', trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, default: '', trim: true, maxlength: 20 },
    website: { type: String, default: '', trim: true, maxlength: 300 },
    currency: { type: String, default: 'INR', enum: ['INR', 'USD', 'EUR', 'GBP'] },
    address: { type: String, default: '', trim: true, maxlength: 500 },
    description: { type: String, default: '', trim: true, maxlength: 250 },
  },
  branding: {
    logoPath: { type: String, default: '', trim: true, maxlength: 300 },
    metadata: { type: Map, of: String, default: () => ({}) },
  },
  hours: {
    weekdayOpen: { type: String, default: '08:00' }, weekdayClose: { type: String, default: '22:00' },
    weekendOpen: { type: String, default: '08:00' }, weekendClose: { type: String, default: '23:00' },
  },
  socialLinks: {
    instagram: { type: String, default: '', trim: true, maxlength: 300 },
    facebook: { type: String, default: '', trim: true, maxlength: 300 },
    youtube: { type: String, default: '', trim: true, maxlength: 300 },
    other: { type: [{ name: { type: String, trim: true, maxlength: 40 }, url: { type: String, trim: true, maxlength: 300 } }], default: [] },
  },
}, { collection: 'cafe_settings', timestamps: true, versionKey: false });

export const CafeSettings = mongoose.models.CafeSettings || mongoose.model('CafeSettings', cafeSettingsSchema);
