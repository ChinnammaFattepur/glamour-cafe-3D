import mongoose from 'mongoose';
import { INVENTORY_BASE_UNITS } from '../services/inventoryService.js';

const safeNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
const inventoryItemSchema = new mongoose.Schema({
  _id: { type: String, required: true, maxlength: 80 },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  nameKey: { type: String, required: true, trim: true, lowercase: true, maxlength: 100 },
  category: { type: String, required: true, trim: true, maxlength: 80, default: 'Other' },
  baseUnit: { type: String, required: true, enum: INVENTORY_BASE_UNITS },
  quantityOnHand: { type: Number, required: true, min: 0, validate: safeNonnegativeInteger, default: 0 },
  minimumQuantity: { type: Number, required: true, min: 0, validate: safeNonnegativeInteger, default: 0 },
  isActive: { type: Boolean, required: true, default: true },
}, { collection: 'inventory_items', timestamps: true, versionKey: false, autoIndex: false });

inventoryItemSchema.index({ nameKey: 1 }, { unique: true, name: 'inventory_unique_name_key' });

export const InventoryItem = mongoose.models.InventoryItem || mongoose.model('InventoryItem', inventoryItemSchema);
