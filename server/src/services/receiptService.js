export class ReceiptDataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReceiptDataError';
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validMinorUnits(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function toMinorUnits(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ReceiptDataError(`${label} is invalid.`);
  }
  const minor = Math.round(value * 100);
  if (!validMinorUnits(minor)) throw new ReceiptDataError(`${label} exceeds the supported amount.`);
  return minor;
}

function storedMinor(pricing, key, label) {
  if (!Object.hasOwn(pricing, key) || pricing[key] === undefined || pricing[key] === null) return null;
  if (!validMinorUnits(pricing[key])) throw new ReceiptDataError(`${label} is invalid.`);
  return pricing[key];
}

function cleanText(value, maxLength = 500) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

/** Build a printable receipt exclusively from order snapshots and supplied settings. */
export function buildReceipt({ order, business = {} } = {}) {
  if (!isPlainObject(order)) throw new ReceiptDataError('Order details are unavailable.');
  const orderNumber = cleanText(order.orderNumber, 80);
  if (!orderNumber) throw new ReceiptDataError('Order number is missing.');
  if (!Array.isArray(order.items) || order.items.length < 1 || order.items.length > 30) {
    throw new ReceiptDataError('Order items are invalid.');
  }

  const items = order.items.map((item) => {
    if (!isPlainObject(item) || typeof item.name !== 'string' || !item.name.trim() ||
      !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw new ReceiptDataError('An order item is invalid.');
    }
    const unitPriceMinor = item.unitPriceMinor === undefined
      ? toMinorUnits(item.unitPrice, 'Item unit price')
      : item.unitPriceMinor;
    if (!validMinorUnits(unitPriceMinor)) throw new ReceiptDataError('Item unit price is invalid.');
    const calculatedLineMinor = unitPriceMinor * item.quantity;
    if (!validMinorUnits(calculatedLineMinor)) throw new ReceiptDataError('Item line total exceeds the supported amount.');
    const lineTotalMinor = item.lineTotalMinor === undefined ? calculatedLineMinor : item.lineTotalMinor;
    if (!validMinorUnits(lineTotalMinor)) throw new ReceiptDataError('Item line total is invalid.');
    return {
      productId: cleanText(item.productId, 80),
      name: item.name.trim().slice(0, 100),
      quantity: item.quantity,
      unitPriceMinor,
      lineTotalMinor,
    };
  });

  const pricing = isPlainObject(order.pricing) ? order.pricing : null;
  const calculatedSubtotalMinor = items.reduce((sum, item) => {
    const next = sum + item.lineTotalMinor;
    if (!validMinorUnits(next)) throw new ReceiptDataError('Order subtotal exceeds the supported amount.');
    return next;
  }, 0);
  const subtotalMinor = pricing ? storedMinor(pricing, 'subtotalMinor', 'Stored subtotal') ?? calculatedSubtotalMinor : calculatedSubtotalMinor;
  const discountMinor = pricing ? storedMinor(pricing, 'discountMinor', 'Stored discount') : null;
  const taxMinor = pricing ? storedMinor(pricing, 'taxMinor', 'Stored tax') : null;
  const totalMinor = pricing
    ? storedMinor(pricing, 'grandTotalMinor', 'Stored total') ?? toMinorUnits(order.total, 'Order total')
    : toMinorUnits(order.total, 'Order total');

  const general = isPlainObject(business.general) ? business.general : business;
  const branding = isPlainObject(business.branding) ? business.branding : {};
  const payment = isPlainObject(order.payment) ? order.payment : {};
  let issuedAt = null;
  if (order.createdAt !== undefined && order.createdAt !== null) {
    const date = order.createdAt instanceof Date ? order.createdAt : new Date(order.createdAt);
    if (Number.isNaN(date.getTime())) throw new ReceiptDataError('Order date is invalid.');
    issuedAt = date.toISOString();
  }

  return {
    version: 1,
    orderNumber,
    issuedAt,
    business: {
      name: cleanText(general.cafeName, 100) || 'Glamour Cafe',
      address: cleanText(general.address),
      phone: cleanText(general.phone, 20),
      email: cleanText(general.email, 254),
      website: cleanText(general.website, 300),
      logoPath: cleanText(branding.logoPath, 300),
    },
    items,
    pricing: {
      currency: cleanText(pricing?.currency, 3) || 'INR',
      subtotalMinor,
      discountMinor,
      taxMinor,
      totalMinor,
      breakdownAvailable: discountMinor !== null && taxMinor !== null,
    },
    payment: {
      method: cleanText(payment.method, 40),
      status: cleanText(payment.status, 20),
      transactionReference: cleanText(payment.providerReference || payment.transactionReference, 120),
    },
  };
}
