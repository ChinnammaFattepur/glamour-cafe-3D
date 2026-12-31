import mongoose from 'mongoose';

const safePositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const ingredientSchema = new mongoose.Schema({
  inventoryItemId: { type: String, required: true, trim: true, maxlength: 80 },
  quantityBaseUnits: { type: Number, required: true, min: 1, validate: safePositiveInteger },
}, { _id: false });

const inventoryRecipeSchema = new mongoose.Schema({
  _id: { type: String, required: true, maxlength: 80 },
  menuProductId: { type: String, required: true, trim: true, maxlength: 80 },
  ingredients: { type: [ingredientSchema], required: true, validate: (items) => Array.isArray(items) && items.length > 0 && items.length <= 100 },
  version: { type: Number, required: true, min: 1, validate: safePositiveInteger, default: 1 },
  isActive: { type: Boolean, required: true, default: true },
}, { collection: 'inventory_recipes', timestamps: true, versionKey: false, autoIndex: false });

inventoryRecipeSchema.index({ menuProductId: 1 }, { unique: true, name: 'inventory_recipe_unique_menu_product' });

export const InventoryRecipe = mongoose.models.InventoryRecipe || mongoose.model('InventoryRecipe', inventoryRecipeSchema);
