import { createHash } from 'node:crypto';

export const POS_FULFILLMENT_TYPES = new Set(['DINE_IN', 'TAKEAWAY', 'PICKUP', 'DELIVERY']);
export const POS_PAYMENT_METHODS = new Set(['CASH', 'UPI', 'CARD']);
const safeMinorUnits = (value) => Number.isSafeInteger(value) && value >= 0;

export function normalizePosOrderInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Order details are invalid.' };
  if (!POS_FULFILLMENT_TYPES.has(body.fulfillment)) return { error: 'Choose a supported order type.' };
  const paymentMethod = body.paymentMethod || 'CASH';
  if (!POS_PAYMENT_METHODS.has(paymentMethod)) return { error: 'Choose CASH, UPI or CARD.' };
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) return { error: 'Add between 1 and 30 menu items.' };

  const itemMap = new Map();
  for (const item of body.items) {
    if (!item || typeof item.productId !== 'string' || !item.productId.trim() || item.productId.length > 80 || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      return { error: 'Each item requires a valid product and quantity from 1 to 20.' };
    }
    const productId = item.productId.trim();
    itemMap.set(productId, (itemMap.get(productId) || 0) + item.quantity);
    if (itemMap.get(productId) > 20) return { error: 'A product quantity cannot exceed 20.' };
  }

  let customer = { name: 'Walk-in Customer', phone: '' };
  if (body.customer !== undefined) {
    const name = typeof body.customer?.name === 'string' ? body.customer.name.trim() : '';
    const phone = typeof body.customer?.phone === 'string' ? body.customer.phone.trim() : '';
    if (!name || name.length > 80) return { error: 'Customer name must be between 1 and 80 characters.' };
    if (phone && (!/^[0-9+() -]{8,20}$/.test(phone) || phone.replace(/\D/g, '').length < 8 || phone.replace(/\D/g, '').length > 15)) {
      return { error: 'Customer phone number is invalid.' };
    }
    customer = { name, phone };
  }
  const address = body.fulfillment === 'DELIVERY' ? (typeof body.address === 'string' ? body.address.trim() : '') : '';
  if (body.fulfillment === 'DELIVERY' && (!address || address.length > 500)) return { error: 'Delivery requires an address of 1 to 500 characters.' };
  if (body.fulfillment !== 'DELIVERY' && body.address !== undefined) return { error: 'Address is only accepted for delivery orders.' };
  if (body.tableId !== undefined) return { error: 'Table selection is unavailable until the table module is configured.' };
  let specialInstructions = '';
  if (body.specialInstructions !== undefined && body.specialInstructions !== null) {
    if (typeof body.specialInstructions !== 'string') return { error: 'Special instructions must be text.' };
    specialInstructions = body.specialInstructions.trim();
    if (specialInstructions.length > 240) return { error: 'Special instructions must not exceed 240 characters.' };
  }

  return {
    value: {
      items: [...itemMap].map(([productId, quantity]) => ({ productId, quantity })),
      customer,
      fulfillment: body.fulfillment,
      paymentMethod,
      ...(address ? { address } : {}),
      ...(specialInstructions ? { specialInstructions } : {}),
      ...(typeof body.tableId === 'string' ? { tableId: body.tableId.trim() } : {}),
    },
  };
}

export function pricePosItems(requestedItems, products) {
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const items = [];
  let subtotalMinor = 0;
  for (const requested of requestedItems) {
    const product = byId.get(requested.productId);
    if (!product || product.isActive !== true) return { error: 'One or more products are unavailable. Refresh the menu and try again.' };
    if (!Number.isFinite(product.price) || product.price < 0) return { error: 'A menu product has an invalid configured price.' };
    const unitPriceMinor = Math.round(product.price * 100);
    const lineTotalMinor = unitPriceMinor * requested.quantity;
    if (!safeMinorUnits(unitPriceMinor) || !safeMinorUnits(lineTotalMinor) || !safeMinorUnits(subtotalMinor + lineTotalMinor)) return { error: 'Order total exceeds the supported amount.' };
    subtotalMinor += lineTotalMinor;
    items.push({ productId: String(product._id), name: product.name, unitPrice: unitPriceMinor / 100, lineTotalMinor, quantity: requested.quantity });
  }
  return { value: { items, subtotalMinor, discountMinor: 0, taxMinor: 0, grandTotalMinor: subtotalMinor, total: subtotalMinor / 100, currency: 'INR' } };
}

export function posRequestHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function posOrderId(cashierId, idempotencyKey) {
  const digest = createHash('sha256').update(`${cashierId}\0${idempotencyKey}`).digest('hex');
  return `POS-${digest}`;
}

export function serializePosOrder(raw) {
  const order = typeof raw?.toObject === 'function' ? raw.toObject() : raw;
  return {
    id: String(order._id),
    orderNumber: order.orderNumber,
    channel: order.channel || 'ONLINE',
    fulfillment: order.fulfillment,
    customer: { name: order.customer?.name || '', phone: order.customer?.phone || '' },
    ...(order.address ? { address: order.address } : {}),
    ...(order.tableId ? { tableId: order.tableId } : {}),
    ...(order.cashierId ? { cashierId: order.cashierId } : {}),
    ...(order.cashierName ? { cashierName: order.cashierName } : {}),
    ...(order.cashierSessionId ? { cashierSessionId: order.cashierSessionId } : {}),
    items: (order.items || []).map((item) => ({ productId: item.productId, name: item.name, unitPrice: item.unitPrice, lineTotalMinor: item.lineTotalMinor, quantity: item.quantity })),
    ...(order.specialInstructions ? { specialInstructions: order.specialInstructions } : {}),
    total: order.total,
    ...(order.pricing ? { pricing: order.pricing } : {}),
    payment: order.payment,
    status: order.status,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}
