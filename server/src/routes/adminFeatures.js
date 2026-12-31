import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Router } from 'express';
import { CafeSettings } from '../models/CafeSettings.js';
import { InventoryItem } from '../models/InventoryItem.js';
import { InventoryMovement } from '../models/InventoryMovement.js';
import { InventoryRecipe } from '../models/InventoryRecipe.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { PaymentLedgerEntry } from '../models/PaymentLedgerEntry.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';
import { buildReceipt, ReceiptDataError } from '../services/receiptService.js';
import {
  calculateStockAdjustment,
  normalizeInventoryItemInput,
  normalizeInventoryRecipeInput,
  normalizeStockAdjustment,
} from '../services/inventoryService.js';
import { createAdminNotification } from '../services/notificationService.js';

const inventoryRead = requirePermission('inventory:read');
const inventoryManage = requirePermission('inventory:manage');
const isDuplicateKey = (error) => error?.code === 11000;
const hashAdjustment = (itemId, input) => createHash('sha256')
  .update(JSON.stringify([itemId, input.direction, input.quantityBaseUnits, input.reason]))
  .digest('hex');
const movementId = (itemId, idempotencyKey) => `MOV-${createHash('sha256').update(`${itemId}\0${idempotencyKey}`).digest('hex')}`;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fail = (res, status, message) => res.status(status).json({ message });

async function lean(query, session) {
  let current = query;
  if (session && typeof current?.session === 'function') current = current.session(session);
  if (typeof current?.lean === 'function') current = current.lean();
  return await current;
}

async function transaction(startSession, work) {
  const session = await startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

function parsePage(query) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100) return null;
  return { page, limit };
}

function stockStatus(item) {
  if (item.quantityOnHand === 0) return 'OUT_OF_STOCK';
  if (item.quantityOnHand <= item.minimumQuantity) return 'LOW_STOCK';
  return 'IN_STOCK';
}

function serializeInventoryItem(item) {
  return {
    id: String(item._id), name: item.name, category: item.category, baseUnit: item.baseUnit,
    quantityOnHand: item.quantityOnHand, minimumQuantity: item.minimumQuantity,
    availableQuantity: item.quantityOnHand, stockStatus: stockStatus(item), isActive: item.isActive,
    createdAt: item.createdAt, updatedAt: item.updatedAt,
  };
}

function serializeMovement(movement) {
  return {
    id: String(movement._id), inventoryItemId: movement.inventoryItemId, kind: movement.kind,
    deltaBaseUnits: movement.deltaBaseUnits, balanceAfterBaseUnits: movement.balanceAfterBaseUnits,
    reason: movement.reason, referenceType: movement.referenceType, referenceId: movement.referenceId || '',
    recordedBy: movement.recordedBy, recordedByRole: movement.recordedByRole, occurredAt: movement.occurredAt,
  };
}

export function createAdminFeaturesRouter({
  allowedOrigins = ['http://localhost:5173'], authenticate = requireAdmin,
  orders = Order, settings = CafeSettings, inventoryItems = InventoryItem,
  inventoryMovements = InventoryMovement, inventoryRecipes = InventoryRecipe,
  menuItems = MenuItem, paymentEntries = PaymentLedgerEntry,
  startSession = () => mongoose.startSession(), makeId = () => randomUUID(),
} = {}) {
  const router = Router();
  const csrf = requireAdminCsrf(allowedOrigins);
  router.use(authenticate);

  // There is no customer identity or verified ownership credential in this app yet.
  // Receipts therefore remain admin-only until a customer ownership mechanism exists.
  router.get('/orders/:id/receipt', requirePermission('orders:receipt'), async (req, res, next) => {
    try {
      const order = await lean(orders.findById(req.params.id));
      if (!order) return fail(res, 404, 'Order not found.');
      if (req.admin.role === 'CASHIER' && (order.channel !== 'POS' || order.cashierId !== String(req.admin.id))) return fail(res, 403, 'You can only view receipts for your own POS orders.');
      const cafe = await lean(settings.findById('cafe-settings'));
      const receipt = buildReceipt({ order, business: cafe || {} });
      return res.json({ receipt });
    } catch (error) {
      if (error instanceof ReceiptDataError) return fail(res, 422, 'Stored order details cannot produce a receipt.');
      return next(error);
    }
  });

  // Payment history is read-only. No ledger or order status writes are performed here.
  router.get('/orders/:id/payments', requirePermission('orders:payment-history'), async (req, res, next) => {
    try {
      const page = parsePage(req.query);
      if (!page) return fail(res, 400, 'Page or limit is invalid.');
      const order = await lean(orders.findById(req.params.id));
      if (!order) return fail(res, 404, 'Order not found.');
      if (req.admin.role === 'CASHIER' && (order.channel !== 'POS' || order.cashierId !== String(req.admin.id))) return fail(res, 403, 'You can only view payment history for your own POS orders.');
      const filter = { orderId: String(order._id) };
      const [entries, total] = await Promise.all([
        lean(paymentEntries.find(filter).sort({ occurredAt: -1, _id: -1 }).skip((page.page - 1) * page.limit).limit(page.limit)),
        paymentEntries.countDocuments(filter),
      ]);
      return res.json({ payments: entries.map((entry) => ({
        id: String(entry._id), orderId: entry.orderId, kind: entry.kind, method: entry.method,
        amountMinor: entry.amountMinor, amountReceivedMinor: entry.amountReceivedMinor ?? entry.amountMinor,
        changeDueMinor: entry.changeDueMinor || 0, currency: entry.currency,
        providerReference: ['STAFF', 'CASHIER'].includes(req.admin.role) ? '' : entry.providerReference || '',
        reversesEntryId: entry.reversesEntryId || null, reason: entry.reason || '', occurredAt: entry.occurredAt,
      })), page: page.page, limit: page.limit, total });
    } catch (error) { return next(error); }
  });

  router.get('/inventory/items', inventoryRead, async (req, res, next) => {
    try {
      const page = parsePage(req.query);
      if (!page) return fail(res, 400, 'Page or limit is invalid.');
      const filter = {};
      if (req.query.category !== undefined) {
        if (typeof req.query.category !== 'string' || req.query.category.trim().length > 80) return fail(res, 400, 'Inventory category is invalid.');
        if (req.query.category.trim()) filter.category = req.query.category.trim();
      }
      if (req.query.search !== undefined) {
        if (typeof req.query.search !== 'string' || req.query.search.trim().length > 100) return fail(res, 400, 'Inventory search is invalid.');
        const search = req.query.search.trim();
        if (search) filter.name = { $regex: escapeRegex(search), $options: 'i' };
      }
      if (req.query.belowMinimum !== undefined) {
        if (!['true', 'false'].includes(req.query.belowMinimum)) return fail(res, 400, 'belowMinimum must be true or false.');
        if (req.query.belowMinimum === 'true') filter.$expr = { $lte: ['$quantityOnHand', '$minimumQuantity'] };
      }
      if (req.query.stockStatus !== undefined) {
        if (!['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK'].includes(req.query.stockStatus) || req.query.belowMinimum !== undefined) {
          return fail(res, 400, 'Stock status filter is invalid.');
        }
        if (req.query.stockStatus === 'OUT_OF_STOCK') filter.quantityOnHand = 0;
        else if (req.query.stockStatus === 'IN_STOCK') filter.$expr = { $gt: ['$quantityOnHand', '$minimumQuantity'] };
        else filter.$expr = { $and: [{ $gt: ['$quantityOnHand', 0] }, { $lte: ['$quantityOnHand', '$minimumQuantity'] }] };
      }
      const [items, total] = await Promise.all([
        lean(inventoryItems.find(filter).sort({ nameKey: 1, _id: 1 }).skip((page.page - 1) * page.limit).limit(page.limit)),
        inventoryItems.countDocuments(filter),
      ]);
      return res.json({ items: items.map(serializeInventoryItem), page: page.page, limit: page.limit, total });
    } catch (error) { return next(error); }
  });

  router.get('/inventory/items/:id', inventoryRead, async (req, res, next) => {
    try {
      const item = await lean(inventoryItems.findById(req.params.id));
      if (!item) return fail(res, 404, 'Inventory item not found.');
      return res.json({ item: serializeInventoryItem(item) });
    } catch (error) { return next(error); }
  });

  router.post('/inventory/items', csrf, inventoryManage, async (req, res, next) => {
    const parsed = normalizeInventoryItemInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    try {
      const itemId = makeId();
      const result = await transaction(startSession, async (session) => {
        const itemInput = {
          _id: itemId, name: parsed.value.name, nameKey: parsed.value.nameKey,
          category: parsed.value.category, baseUnit: parsed.value.baseUnit,
          quantityOnHand: parsed.value.openingQuantity, minimumQuantity: parsed.value.minimumQuantity,
          isActive: parsed.value.isActive,
        };
        const [item] = await inventoryItems.create([itemInput], { session });
        if (parsed.value.openingQuantity > 0) {
          const opening = {
            _id: movementId(itemId, `opening:${itemId}`), inventoryItemId: itemId, kind: 'STOCK_IN',
            deltaBaseUnits: parsed.value.openingQuantity, balanceAfterBaseUnits: parsed.value.openingQuantity,
            idempotencyKey: `opening:${itemId}`, requestHash: createHash('sha256').update(`opening:${itemId}`).digest('hex'),
            referenceType: 'MANUAL', referenceId: '', reason: 'Opening stock',
            recordedBy: req.admin.id, recordedByRole: req.admin.role, occurredAt: new Date(),
          };
          await inventoryMovements.create([opening], { session });
        }
        return item;
      });
      return res.status(201).json({ item: serializeInventoryItem(result) });
    } catch (error) {
      if (isDuplicateKey(error)) return fail(res, 409, 'An inventory item with this name already exists.');
      return fail(res, 503, 'Inventory transaction did not complete; check current stock before retrying.');
    }
  });

  router.patch('/inventory/items/:id', csrf, inventoryManage, async (req, res, next) => {
    const parsed = normalizeInventoryItemInput(req.body, { partial: true });
    if (parsed.error) return fail(res, 400, parsed.error);
    const updates = { ...parsed.value };
    delete updates.openingQuantity;
    try {
      const item = await inventoryItems.findOneAndUpdate({ _id: req.params.id }, { $set: updates }, { new: true, runValidators: true }).lean();
      if (!item) return fail(res, 404, 'Inventory item not found.');
      return res.json({ item: serializeInventoryItem(item) });
    } catch (error) {
      if (isDuplicateKey(error)) return fail(res, 409, 'An inventory item with this name already exists.');
      return next(error);
    }
  });

  router.post('/inventory/items/:id/adjustments', csrf, inventoryManage, async (req, res, next) => {
    const parsed = normalizeStockAdjustment({ ...req.body, idempotencyKey: req.get('Idempotency-Key') || req.body?.idempotencyKey });
    if (parsed.error) return fail(res, 400, parsed.error);
    const input = parsed.value;
    const requestHash = hashAdjustment(req.params.id, input);
    try {
      const result = await transaction(startSession, async (session) => {
        const existing = await lean(inventoryMovements.findOne({ inventoryItemId: req.params.id, idempotencyKey: input.idempotencyKey }), session);
        const item = await lean(inventoryItems.findById(req.params.id), session);
        if (!item) return { notFound: true };
        if (existing) {
          if (existing.requestHash !== requestHash) return { conflict: true };
            return { item, movement: existing, replayed: true };
        }
        const calculation = calculateStockAdjustment(item.quantityOnHand, input);
        if (calculation.error) return { invalid: calculation.error };
        const update = await inventoryItems.updateOne(
          { _id: req.params.id, quantityOnHand: item.quantityOnHand },
          { $set: { quantityOnHand: calculation.value.quantityAfter } }, { session },
        );
        if (update.matchedCount !== 1) return { conflict: true };
        const movementDoc = {
          _id: movementId(req.params.id, input.idempotencyKey), inventoryItemId: req.params.id,
          kind: calculation.value.kind, deltaBaseUnits: calculation.value.deltaBaseUnits,
          balanceAfterBaseUnits: calculation.value.quantityAfter, idempotencyKey: input.idempotencyKey,
          requestHash, referenceType: 'MANUAL', referenceId: '', reason: input.reason,
          recordedBy: req.admin.id, recordedByRole: req.admin.role, occurredAt: new Date(),
        };
        const [movement] = await inventoryMovements.create([movementDoc], { session });
          return {
            item: { ...item, quantityOnHand: calculation.value.quantityAfter },
            previousQuantity: item.quantityOnHand,
            movement,
            replayed: false,
          };
      });
      if (result.notFound) return fail(res, 404, 'Inventory item not found.');
      if (result.conflict) return fail(res, 409, 'Adjustment key was already used or stock changed; refresh and retry with a new key.');
      if (result.invalid) return fail(res, 400, result.invalid);
      if (!result.replayed) {
        const previousQuantity = result.previousQuantity;
        const quantityAfter = result.item.quantityOnHand;
        const minimum = result.item.minimumQuantity;
        const previousStatus = stockStatus({ quantityOnHand: previousQuantity, minimumQuantity: minimum });
        const nextStatus = stockStatus({ quantityOnHand: quantityAfter, minimumQuantity: minimum });
        if (previousStatus !== nextStatus && nextStatus !== 'IN_STOCK') {
          await createAdminNotification({
            category: nextStatus === 'OUT_OF_STOCK' ? 'OUT_OF_STOCK' : 'LOW_STOCK',
            title: nextStatus === 'OUT_OF_STOCK' ? 'Inventory out of stock' : 'Inventory running low',
            message: `${result.item.name} is ${nextStatus === 'OUT_OF_STOCK' ? 'out of stock' : 'below or at its minimum stock level'}.`,
            sourceType: 'INVENTORY',
            sourceId: req.params.id,
            eventKey: `STOCK:${req.params.id}:${nextStatus}`,
          });
        }
      }
      return res.status(result.replayed ? 200 : 201).json({ item: serializeInventoryItem(result.item), movement: serializeMovement(result.movement), replayed: result.replayed });
    } catch (error) {
      if (isDuplicateKey(error)) return fail(res, 409, 'Adjustment key was already used; refresh the movement history.');
      return fail(res, 503, 'Inventory transaction did not complete; check current stock before retrying.');
    }
  });

  router.get('/inventory/items/:id/movements', inventoryRead, async (req, res, next) => {
    try {
      const page = parsePage(req.query);
      if (!page) return fail(res, 400, 'Page or limit is invalid.');
      const item = await lean(inventoryItems.findById(req.params.id));
      if (!item) return fail(res, 404, 'Inventory item not found.');
      const filter = { inventoryItemId: req.params.id };
      const [movements, total] = await Promise.all([
        lean(inventoryMovements.find(filter).sort({ occurredAt: -1, _id: -1 }).skip((page.page - 1) * page.limit).limit(page.limit)),
        inventoryMovements.countDocuments(filter),
      ]);
      return res.json({ movements: movements.map(serializeMovement), page: page.page, limit: page.limit, total });
    } catch (error) { return next(error); }
  });

  router.get('/inventory/recipes', inventoryRead, async (_req, res, next) => {
    try {
      const recipes = await lean(inventoryRecipes.find({ isActive: true }).sort({ menuProductId: 1 }));
      return res.json({ recipes });
    } catch (error) { return next(error); }
  });

  router.get('/inventory/recipes/:menuProductId', inventoryRead, async (req, res, next) => {
    try {
      const recipe = await lean(inventoryRecipes.findOne({ menuProductId: req.params.menuProductId, isActive: true }));
      if (!recipe) return fail(res, 404, 'Inventory recipe not found.');
      return res.json({ recipe });
    } catch (error) { return next(error); }
  });

  router.put('/inventory/recipes/:menuProductId', csrf, inventoryManage, async (req, res, next) => {
    const parsed = normalizeInventoryRecipeInput(req.params.menuProductId, req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    try {
      const product = await lean(menuItems.findOne({ _id: parsed.value.menuProductId, isActive: true }));
      if (!product) return fail(res, 404, 'Active menu product not found.');
      const ingredientIds = parsed.value.ingredients.map((ingredient) => ingredient.inventoryItemId);
      const found = await lean(inventoryItems.find({ _id: { $in: ingredientIds }, isActive: true }).select('_id'));
      if (found.length !== ingredientIds.length) return fail(res, 400, 'Every recipe ingredient must reference an active inventory item.');
      const previous = await lean(inventoryRecipes.findOne({ menuProductId: parsed.value.menuProductId }));
      const value = {
        _id: parsed.value.menuProductId, menuProductId: parsed.value.menuProductId,
        ingredients: parsed.value.ingredients, version: previous ? previous.version + 1 : 1, isActive: true,
      };
      const recipe = await inventoryRecipes.findOneAndUpdate(
        { menuProductId: parsed.value.menuProductId, ...(previous ? { version: previous.version } : {}) },
        previous ? { $set: { ingredients: value.ingredients, version: value.version, isActive: true } } : { $setOnInsert: value },
        { upsert: !previous, new: true, runValidators: true },
      ).lean();
      if (!recipe) return fail(res, 409, 'Recipe changed concurrently; reload and try again.');
      return res.json({ recipe });
    } catch (error) {
      if (isDuplicateKey(error)) return fail(res, 409, 'Recipe changed concurrently; reload and try again.');
      return next(error);
    }
  });

  return router;
}
