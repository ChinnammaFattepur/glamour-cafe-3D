import { createHash } from 'node:crypto';
import { calculateRecipeConsumption } from './inventoryService.js';

const hash = value => createHash('sha256').update(value).digest('hex');

export class OrderInventoryError extends Error {
  constructor(code, message, inventoryItemId = null) {
    super(message);
    this.name = 'OrderInventoryError';
    this.code = code;
    this.inventoryItemId = inventoryItemId;
  }
}

async function queryLean(query, session) {
  let current = query;
  if (session && typeof current?.session === 'function') current = current.session(session);
  if (typeof current?.lean === 'function') current = current.lean();
  return current;
}

export async function consumeOrderInventory({
  order,
  inventoryItems,
  inventoryRecipes,
  inventoryMovements,
  session,
  recordedBy,
  recordedByRole,
}) {
  const orderItems = Array.isArray(order?.items) ? order.items : [];
  const productIds = [...new Set(orderItems.map(item => item.productId).filter(id => typeof id === 'string'))];
  if (!productIds.length) return { consumed: 0, untrackedProductIds: [] };

  const recipes = await queryLean(inventoryRecipes.find({ menuProductId: { $in: productIds }, isActive: true }), session);
  const recipesByProduct = new Map(recipes.map(recipe => [recipe.menuProductId, recipe]));
  const requiredByInventoryItem = new Map();
  const untrackedProductIds = [];
  for (const orderItem of orderItems) {
    const recipe = recipesByProduct.get(orderItem.productId);
    if (!recipe) {
      if (!untrackedProductIds.includes(orderItem.productId)) untrackedProductIds.push(orderItem.productId);
      continue;
    }
    const calculated = calculateRecipeConsumption(recipe, orderItem.quantity);
    if (calculated.error) throw new OrderInventoryError('INVALID_RECIPE', `Inventory recipe for ${orderItem.name || orderItem.productId} is invalid.`);
    for (const ingredient of calculated.value) {
      const combined = (requiredByInventoryItem.get(ingredient.inventoryItemId) || 0) + ingredient.quantityBaseUnits;
      if (!Number.isSafeInteger(combined) || combined < 1) {
        throw new OrderInventoryError('INVALID_RECIPE', 'Inventory recipe consumption exceeds supported quantities.');
      }
      requiredByInventoryItem.set(ingredient.inventoryItemId, combined);
    }
  }

  if (!requiredByInventoryItem.size) return { consumed: 0, untrackedProductIds };
  const inventoryItemIds = [...requiredByInventoryItem.keys()].sort();
  const records = await queryLean(inventoryItems.find({ _id: { $in: inventoryItemIds } }), session);
  const recordsById = new Map(records.map(item => [String(item._id), item]));
  for (const id of inventoryItemIds) {
    if (!recordsById.has(id)) {
      throw new OrderInventoryError('INVENTORY_CONFIGURATION', 'An order recipe references an inventory item that no longer exists.', id);
    }
  }

  const movements = [];
  for (const inventoryItemId of inventoryItemIds) {
    const quantityBaseUnits = requiredByInventoryItem.get(inventoryItemId);
    const item = recordsById.get(inventoryItemId);
    if (!Number.isSafeInteger(item.quantityOnHand) || item.quantityOnHand < quantityBaseUnits) {
      throw new OrderInventoryError('INSUFFICIENT_STOCK', `Insufficient stock for ${item.name}.`, inventoryItemId);
    }

    const updated = await inventoryItems.updateOne(
      { _id: inventoryItemId, quantityOnHand: { $gte: quantityBaseUnits } },
      { $inc: { quantityOnHand: -quantityBaseUnits } },
      { session },
    );
    if (updated.matchedCount !== 1) {
      throw new OrderInventoryError('INSUFFICIENT_STOCK', `Stock changed while preparing ${item.name}; refresh and try again.`, inventoryItemId);
    }

    const idempotencyKey = `order-consumption:${hash(`${order._id}\0${inventoryItemId}`)}`;
    const requestHash = hash(JSON.stringify([String(order._id), inventoryItemId, quantityBaseUnits]));
    movements.push({
      _id: `MOV-${hash(`${inventoryItemId}\0${idempotencyKey}`)}`,
      inventoryItemId,
      kind: 'ORDER_CONSUMPTION',
      deltaBaseUnits: -quantityBaseUnits,
      balanceAfterBaseUnits: item.quantityOnHand - quantityBaseUnits,
      idempotencyKey,
      requestHash,
      referenceType: 'ORDER',
      referenceId: String(order._id),
      reason: `Preparation for order ${order.orderNumber}`,
      recordedBy: String(recordedBy),
      recordedByRole,
      occurredAt: new Date(),
    });
  }

  await inventoryMovements.create(movements, { session });
  return { consumed: movements.length, untrackedProductIds };
}
