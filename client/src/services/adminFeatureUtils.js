export const INVENTORY_UNITS = Object.freeze(['g', 'ml', 'each']);

export function inventoryStatus(item) {
  if (item?.quantityOnHand === 0) return 'Out of Stock';
  if (item?.quantityOnHand <= item?.minimumQuantity) return 'Low Stock';
  return 'In Stock';
}

export function validateInventoryItem(form, { editing = false } = {}) {
  const name = typeof form?.name === 'string' ? form.name.trim() : '';
  const category = typeof form?.category === 'string' ? form.category.trim() : '';
  if (!name || name.length > 100) return { error: 'Enter an item name with at most 100 characters.' };
  if (category.length > 80) return { error: 'Category must be 80 characters or fewer.' };
  if (!editing && !INVENTORY_UNITS.includes(form.baseUnit)) return { error: 'Choose g, ml or each as the base unit.' };
  const minimumQuantity = Number(form.minimumQuantity);
  if (!Number.isSafeInteger(minimumQuantity) || minimumQuantity < 0) return { error: 'Minimum stock must be a non-negative whole number.' };
  const value = { name, category: category || 'Other', minimumQuantity };
  if (!editing) {
    const openingQuantity = Number(form.openingQuantity);
    if (!Number.isSafeInteger(openingQuantity) || openingQuantity < 0) return { error: 'Opening stock must be a non-negative whole number.' };
    value.baseUnit = form.baseUnit;
    value.openingQuantity = openingQuantity;
  } else if (typeof form.isActive === 'boolean') value.isActive = form.isActive;
  return { value };
}

export function validateStockAdjustment(form) {
  if (!['IN', 'OUT', 'SET'].includes(form?.direction)) return { error: 'Choose stock in, stock out or set balance.' };
  const quantityBaseUnits = Number(form.quantityBaseUnits);
  if (!Number.isSafeInteger(quantityBaseUnits) || quantityBaseUnits < 0 || (form.direction !== 'SET' && quantityBaseUnits === 0)) {
    return { error: 'Enter a valid whole stock quantity.' };
  }
  const reason = typeof form.reason === 'string' ? form.reason.trim() : '';
  if (!reason || reason.length > 240) return { error: 'Enter a reason of 1 to 240 characters.' };
  return { value: { direction: form.direction, quantityBaseUnits, reason } };
}

export function validateRecipeIngredients(ingredients) {
  if (!Array.isArray(ingredients) || ingredients.length < 1 || ingredients.length > 100) return { error: 'Add between 1 and 100 ingredients.' };
  const seen = new Set();
  for (const line of ingredients) {
    if (typeof line.inventoryItemId !== 'string' || !line.inventoryItemId || seen.has(line.inventoryItemId)) return { error: 'Recipe ingredients must be unique inventory items.' };
    if (!Number.isSafeInteger(line.quantityBaseUnits) || line.quantityBaseUnits < 1) return { error: 'Each recipe quantity must be a positive whole base-unit amount.' };
    seen.add(line.inventoryItemId);
  }
  return { value: ingredients.map(({ inventoryItemId, quantityBaseUnits }) => ({ inventoryItemId, quantityBaseUnits })) };
}

export function formatMinorUnits(value, currency = 'INR') {
  if (!Number.isSafeInteger(value) || value < 0) return 'Unavailable';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100);
}

export function adjustmentIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return `inventory-${globalThis.crypto.randomUUID()}`;
  const random = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `inventory-${random}`;
}
