import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { createAdminNotification } from '../services/notificationService.js';
import { createInMemoryRateLimiter } from '../middleware/createInMemoryRateLimiter.js';

const paymentMethods = new Set(['PAY_AT_CAFE', 'CASH_ON_DELIVERY']);
const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail = (res, status, message) => res.status(status).json({ message });

function readPositiveIntegerSetting(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`);
  return value;
}

export const PUBLIC_ORDER_RATE_LIMIT = Object.freeze({
  max: readPositiveIntegerSetting('PUBLIC_ORDER_RATE_LIMIT_MAX', 30),
  windowMs: readPositiveIntegerSetting('PUBLIC_ORDER_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
});

export function publicOrderIdempotencyId(key) {
  if (typeof key !== 'string' || !idempotencyKeyPattern.test(key)) throw new TypeError('A valid public order idempotency key is required.');
  return `ONLINE-${createHash('sha256').update(key).digest('hex')}`;
}

export function publicOrderRequestHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function serializeOrder(document, { publicView = false } = {}) {
  const raw = typeof document?.toObject === 'function' ? document.toObject() : document;
  const { _id, __v, customer, address, createdAt, updatedAt, ...fields } = raw;
  return {
    id: String(_id),
    ...fields,
    ...(publicView ? {} : { customer, ...(address ? { address } : {}) }),
    ...(createdAt ? { createdAt: createdAt.toISOString ? createdAt.toISOString() : createdAt } : {}),
    ...(updatedAt ? { updatedAt: updatedAt.toISOString ? updatedAt.toISOString() : updatedAt } : {}),
  };
}

function findWithIdempotencyHash(orders, id) {
  return orders.findById(id).select('+idempotencyRequestHash');
}

function replayOrConflict(res, existing, requestHash) {
  if (!existing || existing.idempotencyRequestHash !== requestHash) {
    return fail(res, 409, 'This checkout key was already used for a different order. Start a new checkout to continue.');
  }
  return res.status(200).json({ order: serializeOrder(existing, { publicView: true }), replayed: true });
}

export function createPublicOrdersRouter({
  menuItems = MenuItem,
  orders = Order,
  notifyOrderCreated = createAdminNotification,
  orderNumberFactory = () => `GC-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`,
  rateLimit = PUBLIC_ORDER_RATE_LIMIT,
} = {}) {
  const router = Router();
  const limitPublicOrders = createInMemoryRateLimiter({
    ...rateLimit,
    message: 'Too many order attempts were made. Please try again later.',
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const order = await orders.findById(req.params.id);
      if (!order) return fail(res, 404, 'Order not found.');
      return res.json({ order: serializeOrder(order, { publicView: true }) });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/', limitPublicOrders, async (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (!idempotencyKeyPattern.test(typeof key === 'string' ? key : '')) {
      return fail(res, 400, 'A valid Idempotency-Key UUID is required.');
    }

    try {
      const { customer, fulfillment, address, items, paymentMethod } = req.body || {};
      const phone = typeof customer?.phone === 'string' ? customer.phone.trim() : '';
      const phoneDigits = phone.replace(/\D/g, '');
      if (!customer || typeof customer.name !== 'string' || !customer.name.trim() || customer.name.trim().length > 80 || !/^[0-9+() -]{8,20}$/.test(phone) || phoneDigits.length < 8 || phoneDigits.length > 15) {
        return fail(res, 400, 'A customer name and phone number are required.');
      }
      if (!['PICKUP', 'DELIVERY'].includes(fulfillment)) return fail(res, 400, 'Choose pickup or delivery.');
      if ((fulfillment === 'PICKUP' && paymentMethod !== 'PAY_AT_CAFE') || (fulfillment === 'DELIVERY' && paymentMethod !== 'CASH_ON_DELIVERY')) {
        return fail(res, 400, 'Pickup orders are paid at the cafe; delivery orders are paid on delivery.');
      }
      if (fulfillment === 'DELIVERY' && (typeof address !== 'string' || !address.trim())) {
        return fail(res, 400, 'Delivery requires an address and cash on delivery.');
      }
      if (!paymentMethods.has(paymentMethod)) return fail(res, 400, 'Choose a supported payment method.');
      if (!Array.isArray(items) || items.length < 1 || items.length > 30) return fail(res, 400, 'Add at least one menu item.');
      for (const item of items) {
        if (typeof item?.productId !== 'string' || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
          return fail(res, 400, 'One or more menu items are invalid.');
        }
      }

      const normalizedCustomer = { name: customer.name.trim(), phone };
      const normalizedAddress = fulfillment === 'DELIVERY' ? address.trim() : undefined;
      const normalizedItems = items.map(({ productId, quantity }) => ({ productId, quantity }));
      const requestHash = publicOrderRequestHash({
        customer: normalizedCustomer,
        fulfillment,
        ...(normalizedAddress ? { address: normalizedAddress } : {}),
        items: normalizedItems,
        paymentMethod,
      });
      const id = publicOrderIdempotencyId(key);

      const existing = await findWithIdempotencyHash(orders, id);
      if (existing) return replayOrConflict(res, existing, requestHash);

      const productIds = [...new Set(normalizedItems.map((item) => item.productId))];
      const products = await menuItems.find({ _id: { $in: productIds }, isActive: true }).lean();
      const productsById = new Map(products.map((product) => [product._id, product]));
      const pricedItems = [];
      for (const item of normalizedItems) {
        const product = productsById.get(item.productId);
        if (!product) return fail(res, 400, 'One or more menu items are invalid.');
        pricedItems.push({ productId: item.productId, name: product.name, unitPrice: product.price, quantity: item.quantity });
      }

      try {
        const order = await orders.create({
          _id: id,
          orderNumber: orderNumberFactory(),
          customer: normalizedCustomer,
          fulfillment,
          ...(normalizedAddress ? { address: normalizedAddress } : {}),
          items: pricedItems,
          total: pricedItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
          idempotencyRequestHash: requestHash,
          payment: { method: paymentMethod, status: 'DUE' },
          status: 'RECEIVED',
        });
        await notifyOrderCreated({
          category: 'NEW_ORDER',
          title: 'New order received',
          message: `Order ${order.orderNumber} was received and requires review.`,
          sourceType: 'ORDER',
          sourceId: String(order._id),
          eventKey: `NEW_ORDER:${String(order._id)}`,
        });
        return res.status(201).json({ order: serializeOrder(order) });
      } catch (error) {
        if (error?.code !== 11000) return next(error);
        const racedOrder = await findWithIdempotencyHash(orders, id);
        if (racedOrder) return replayOrConflict(res, racedOrder, requestHash);
        return next(error);
      }
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
