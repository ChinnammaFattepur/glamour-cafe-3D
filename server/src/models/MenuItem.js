import mongoose from 'mongoose';

const menuItemSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true, trim: true },
  description: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 0 },
  image: { type: String, trim: true },
  gallery: {
    type: [{ type: String, trim: true, maxlength: 500 }],
    default: undefined,
    validate: {
      validator: (images) => Array.isArray(images) && images.length <= 4 && new Set(images).size === images.length,
      message: 'A product gallery may contain up to four unique additional images.',
    },
  },
  categoryId: { type: String, default: null, trim: true },
  isFeatured: { type: Boolean, default: false, required: true },
  isActive: { type: Boolean, default: true, required: true },
}, { collection: 'menu', timestamps: true, versionKey: false });

export const MenuItem = mongoose.models.MenuItem || mongoose.model('MenuItem', menuItemSchema);
