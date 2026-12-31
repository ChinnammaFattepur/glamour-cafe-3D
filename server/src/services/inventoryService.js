export const INVENTORY_BASE_UNITS = Object.freeze(['g', 'ml', 'each']);
export const INVENTORY_ADJUSTMENT_DIRECTIONS = Object.freeze(['IN', 'OUT', 'SET']);

const idempotencyPattern = /^[A-Za-z0-9._:-]{16,128}$/;
const safeNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function normalizeInventoryItemInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) return { error: 'Inventory item details are required.' };
  if (partial && Object.hasOwn(body, 'baseUnit')) return { error: 'Base unit cannot be changed after item creation.' };
  const value = {};
  if (!partial || Object.hasOwn(body, 'name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 100) return { error: 'Ingredient name must contain 1 to 100 characters.' };
    value.name = name;
    value.nameKey = name.toLocaleLowerCase('en').replace(/\s+/g, ' ');
  }
  if (!partial || Object.hasOwn(body, 'category')) {
    const category = body.category === undefined && !partial ? 'Other' : body.category;
    if (typeof category !== 'string' || category.trim().length > 80) return { error: 'Inventory category is invalid.' };
    value.category = category.trim() || 'Other';
  }
  if (!partial || Object.hasOwn(body, 'baseUnit')) {
    if (!INVENTORY_BASE_UNITS.includes(body.baseUnit)) return { error: 'Choose a supported base unit: g, ml or each.' };
    value.baseUnit = body.baseUnit;
  }
  if (!partial || Object.hasOwn(body, 'minimumQuantity')) {
    const minimumQuantity = body.minimumQuantity === undefined && !partial ? 0 : body.minimumQuantity;
    if (!safeNonnegativeInteger(minimumQuantity)) return { error: 'Minimum stock must be a non-negative whole base-unit quantity.' };
    value.minimumQuantity = minimumQuantity;
  }
  if (!partial) {
    const openingQuantity = body.openingQuantity === undefined ? 0 : body.openingQuantity;
    if (!safeNonnegativeInteger(openingQuantity)) return { error: 'Opening stock must be a non-negative whole base-unit quantity.' };
    value.openingQuantity = openingQuantity;
  } else if (Object.hasOwn(body, 'openingQuantity') || Object.hasOwn(body, 'quantityOnHand')) {
    return { error: 'Stock quantities must be changed through an audited adjustment.' };
  }
  if (Object.hasOwn(body, 'isActive')) {
    if (typeof body.isActive !== 'boolean') return { error: 'Inventory status must be a boolean value.' };
    value.isActive = body.isActive;
  } else if (!partial) value.isActive = true;
  if (partial && !Object.keys(value).length) return { error: 'Provide at least one inventory field to update.' };
  return { value };
}

export function normalizeStockAdjustment(body) {
  if (!isPlainObject(body)) return { error: 'Stock adjustment details are required.' };
  const direction = typeof body.direction === 'string' ? body.direction.toUpperCase() : '';
  if (!INVENTORY_ADJUSTMENT_DIRECTIONS.includes(direction)) return { error: 'Choose IN, OUT or SET for the stock adjustment.' };
  if (!safeNonnegativeInteger(body.quantityBaseUnits) || (direction !== 'SET' && body.quantityBaseUnits === 0)) {
    return { error: 'Adjustment quantity must be a positive whole base-unit amount (SET may be zero).' };
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 240) return { error: 'An adjustment reason of 1 to 240 characters is required.' };
  if (typeof body.idempotencyKey !== 'string' || !idempotencyPattern.test(body.idempotencyKey)) {
    return { error: 'An Idempotency-Key with 16 to 128 safe characters is required.' };
  }
  return { value: { direction, quantityBaseUnits: body.quantityBaseUnits, reason, idempotencyKey: body.idempotencyKey } };
}

export function calculateStockAdjustment(currentQuantity, adjustment) {
  if (!safeNonnegativeInteger(currentQuantity) || !isPlainObject(adjustment)) return { error: 'Current stock is invalid.' };
  const parsed = normalizeStockAdjustment(adjustment);
  if (parsed.error) return parsed;
  const { direction, quantityBaseUnits } = parsed.value;
  let quantityAfter;
  if (direction === 'IN') quantityAfter = currentQuantity + quantityBaseUnits;
  else if (direction === 'OUT') quantityAfter = currentQuantity - quantityBaseUnits;
  else quantityAfter = quantityBaseUnits;
  if (!safeNonnegativeInteger(quantityAfter)) return { error: 'Adjustment would make stock negative or exceed the supported amount.' };
  const deltaBaseUnits = quantityAfter - currentQuantity;
  if (!Number.isSafeInteger(deltaBaseUnits)) return { error: 'Adjustment exceeds the supported amount.' };
  if (deltaBaseUnits === 0) return { error: 'Adjustment does not change stock.' };
  return {
    value: {
      kind: direction === 'IN' ? 'STOCK_IN' : direction === 'OUT' ? 'STOCK_OUT' : 'CORRECTION',
      deltaBaseUnits,
      quantityAfter,
    },
  };
}

export function normalizeInventoryRecipeInput(menuProductId, body) {
  if (typeof menuProductId !== 'string' || !menuProductId.trim() || menuProductId.length > 80 || !isPlainObject(body)) {
    return { error: 'Menu product and recipe details are required.' };
  }
  if (!Array.isArray(body.ingredients) || body.ingredients.length < 1 || body.ingredients.length > 100) {
    return { error: 'A recipe must contain 1 to 100 ingredients.' };
  }
  const seen = new Set();
  const ingredients = [];
  for (const item of body.ingredients) {
    const inventoryItemId = typeof item?.inventoryItemId === 'string' ? item.inventoryItemId.trim() : '';
    if (!inventoryItemId || inventoryItemId.length > 80 || seen.has(inventoryItemId) ||
      !Number.isSafeInteger(item.quantityBaseUnits) || item.quantityBaseUnits < 1) {
      return { error: 'Each recipe ingredient needs a unique item and positive whole base-unit quantity.' };
    }
    seen.add(inventoryItemId);
    ingredients.push({ inventoryItemId, quantityBaseUnits: item.quantityBaseUnits });
  }
  return { value: { menuProductId: menuProductId.trim(), ingredients } };
}

export function calculateRecipeConsumption(recipe, soldQuantity) {
  if (!isPlainObject(recipe) || !Array.isArray(recipe.ingredients) ||
    !Number.isSafeInteger(soldQuantity) || soldQuantity < 1 || soldQuantity > 20) {
    return { error: 'Recipe or sold quantity is invalid.' };
  }
  const consumption = [];
  for (const ingredient of recipe.ingredients) {
    if (typeof ingredient?.inventoryItemId !== 'string' || !Number.isSafeInteger(ingredient.quantityBaseUnits) || ingredient.quantityBaseUnits < 1) {
      return { error: 'Recipe ingredient is invalid.' };
    }
    const quantityBaseUnits = ingredient.quantityBaseUnits * soldQuantity;
    if (!Number.isSafeInteger(quantityBaseUnits)) return { error: 'Recipe consumption exceeds the supported amount.' };
    consumption.push({ inventoryItemId: ingredient.inventoryItemId, quantityBaseUnits });
  }
  return { value: consumption };
}
