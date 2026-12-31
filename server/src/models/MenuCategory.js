import mongoose from 'mongoose';

const menuCategorySchema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  nameKey: { type: String, required: true, unique: true, select: false },
  description: { type: String, trim: true, maxlength: 180, default: '' },
  image: { type: String, trim: true, maxlength: 500, default: '' },
  isActive: { type: Boolean, required: true, default: true },
}, { collection: 'menu_categories', timestamps: true, versionKey: false });

export const MenuCategory = mongoose.models.MenuCategory || mongoose.model('MenuCategory', menuCategorySchema);
