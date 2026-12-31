import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Router } from 'express';
import { CashierSession } from '../models/CashierSession.js';
import { Order } from '../models/Order.js';
import { PaymentLedgerEntry } from '../models/PaymentLedgerEntry.js';
import { MenuCategory } from '../models/MenuCategory.js';
import { MenuItem } from '../models/MenuItem.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';
import { normalizePosOrderInput, posOrderId, posRequestHash, pricePosItems, serializePosOrder } from '../services/posOrderService.js';
import { normalizeCashCapture } from '../services/paymentService.js';
import { createAdminNotification } from '../services/notificationService.js';

const orderStatuses = new Set(['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED']);
const shiftModes = new Set(['PHYSICAL', 'SIMULATION']);
const idempotencyPattern = /^[A-Za-z0-9._:-]{16,128}$/;
const fail = (res, status, message) => res.status(status).json({ message });
const cleanName = (value) => typeof value === 'string' ? value.trim().slice(0, 80) : '';
const resolveSessionMode = (session) => (session?.mode === 'PHYSICAL' || session?.mode === 'SIMULATION' ? session.mode : 'LEGACY');

async function queryWithSession(query, session) {
  let current = query;
  if (session && typeof current?.session === 'function') current = current.session(session);
  if (typeof current?.lean === 'function') current = current.lean();
  return current;
}

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export async function hasOpenCashierIndex(sessionModel = CashierSession) {
  try {
    const collection = sessionModel?.collection;
    if (collection?.collectionName !== 'pos_cashier_sessions') return false;
    const indexes = await collection.indexes();
    return indexes.some((index) => {
      const keyEntries = Object.entries(index.key || {});
      const partial = index.partialFilterExpression;
      const exactPartial = partial !== null && typeof partial === 'object'
        && !Array.isArray(partial)
        && Object.keys(partial).length === 1
        && Object.hasOwn(partial, 'status')
        && partial.status === 'OPEN';
      return index.name === 'pos_one_open_session_per_cashier'
        && index.unique === true
        && keyEntries.length === 1
        && keyEntries[0][0] === 'cashierId'
        && keyEntries[0][1] === 1
        && exactPartial;
    });
  } catch {
    return false;
  }
}

function parseOrderHistoryQuery(query = {}) {
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 25);
  if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100) return { error: 'Page or limit is invalid.' };
  const filter = { channel: 'POS' };
  if (query.status) {
    const status = String(query.status).toUpperCase();
    if (!orderStatuses.has(status)) return { error: 'Order status is invalid.' };
    filter.status = status;
  }
  if (query.cashierId) filter.cashierId = String(query.cashierId);
  if (query.from || query.to) {
    const parse = (value) => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
      const date = new Date(`${value}T00:00:00.000Z`);
      return date.toISOString().slice(0, 10) === value ? date : null;
    };
    const from = query.from ? parse(query.from) : null;
    const to = query.to ? parse(query.to) : null;
    if ((query.from && !from) || (query.to && !to) || (from && to && from > to)) return { error: 'Date range is invalid.' };
    filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: new Date(to.getTime() + 86400000) } : {}) };
  }
  if (query.search) {
    const search = typeof query.search === 'string' ? query.search.trim().slice(0, 80) : '';
    if (search) {
      const pattern = { $regex: escapeRegex(search), $options: 'i' };
      const orderNumberSearch = search.replace(/^#+/, '').trim();
      const orderNumberPattern = orderNumberSearch
        ? { $regex: escapeRegex(orderNumberSearch), $options: 'i' }
        : pattern;
      const digits = search.replace(/\D/g, '');
      const phoneAlternatives = [{ 'customer.phone': pattern }];
      if (digits.length >= 3) {
        phoneAlternatives.push({ 'customer.phone': { $regex: digits.split('').map(escapeRegex).join('\\D*') } });
      }
      filter.$or = [
        { orderNumber: orderNumberPattern },
        { 'customer.name': pattern },
        ...phoneAlternatives,
        { 'items.name': pattern },
      ];
    }
  }
  return { value: { filter, page, limit } };
}

function serializePayout(payout) {
  return {
    id: payout.id,
    amountMinor: payout.amountMinor,
    reason: payout.reason,
    recordedBy: payout.recordedBy,
    recordedAt: payout.recordedAt,
  };
}

function serializeSimulatedTransaction(transaction) {
  return {
    id: transaction.id,
    amountMinor: transaction.amountMinor,
    itemCount: transaction.itemCount,
    recordedBy: transaction.recordedBy,
    recordedAt: transaction.recordedAt,
  };
}

function serializeSession(session) {
  if (!session) return null;
  const value = typeof session.toObject === 'function' ? session.toObject() : session;
  const mode = resolveSessionMode(value);
  const cashPayouts = Array.isArray(value.cashPayouts) ? value.cashPayouts.map(serializePayout) : [];
  const simulatedTransactions = Array.isArray(value.simulatedTransactions)
    ? value.simulatedTransactions.map(serializeSimulatedTransaction)
    : [];
  return {
    id: String(value._id),
    cashierId: value.cashierId,
    cashierName: value.cashierName,
    status: value.status,
    mode,
    isLegacy: mode === 'LEGACY',
    openingCashMinor: value.openingCashMinor ?? 0,
    cashSalesMinor: value.cashSalesMinor ?? 0,
    digitalSalesMinor: value.digitalSalesMinor ?? 0,
    refundTotalMinor: value.refundTotalMinor ?? 0,
    cashRefundsMinor: value.cashRefundsMinor ?? 0,
    cashPayoutsMinor: value.cashPayoutsMinor ?? 0,
    cashPayouts,
    simulatedCashSalesMinor: value.simulatedCashSalesMinor ?? 0,
    simulatedTransactionCount: simulatedTransactions.length,
    simulatedTransactions,
    expectedCashMinor: value.expectedCashMinor ?? 0,
    actualCashMinor: value.actualCashMinor ?? null,
    cashDifferenceMinor: value.cashDifferenceMinor ?? null,
    openedAt: value.openedAt,
    closedAt: value.closedAt ?? null,
  };
}

async function computeSessionTotals(session, paymentEntries) {
  const mode = resolveSessionMode(session);
  const openingCashMinor = session.openingCashMinor || 0;
  const cashPayoutsMinor = session.cashPayoutsMinor || 0;
  if (mode === 'SIMULATION') {
    const simulatedCashSalesMinor = session.simulatedCashSalesMinor || 0;
    return {
      cashSalesMinor: 0,
      digitalSalesMinor: 0,
      refundTotalMinor: 0,
      cashRefundsMinor: 0,
      cashPayoutsMinor,
      simulatedCashSalesMinor,
      expectedCashMinor: openingCashMinor + simulatedCashSalesMinor - cashPayoutsMinor,
    };
  }

  let cashSalesMinor = session.cashSalesMinor || 0;
  let digitalSalesMinor = session.digitalSalesMinor || 0;
  let refundTotalMinor = session.refundTotalMinor || 0;
  let cashRefundsMinor = session.cashRefundsMinor || 0;
  if (typeof paymentEntries?.aggregate === 'function') {
    const entries = await paymentEntries.aggregate([
      { $match: { cashierSessionId: String(session._id), kind: { $in: ['CAPTURE', 'REFUND', 'REVERSAL'] } } },
      { $group: { _id: { kind: '$kind', method: '$method' }, amountMinor: { $sum: '$amountMinor' } } },
    ]);
    cashSalesMinor = 0;
    digitalSalesMinor = 0;
    refundTotalMinor = 0;
    cashRefundsMinor = 0;
    for (const entry of entries || []) {
      if (entry._id.kind === 'CAPTURE' && entry._id.method === 'CASH') cashSalesMinor += entry.amountMinor;
      if (entry._id.kind === 'CAPTURE' && ['UPI', 'CARD'].includes(entry._id.method)) digitalSalesMinor += entry.amountMinor;
      if (entry._id.kind === 'REFUND' || entry._id.kind === 'REVERSAL') {
        refundTotalMinor += entry.amountMinor;
        if (entry._id.method === 'CASH') cashRefundsMinor += entry.amountMinor;
      }
    }
  }
  return {
    cashSalesMinor,
    digitalSalesMinor,
    refundTotalMinor,
    cashRefundsMinor,
    cashPayoutsMinor,
    simulatedCashSalesMinor: 0,
    expectedCashMinor: openingCashMinor + cashSalesMinor - cashRefundsMinor - cashPayoutsMinor,
  };
}

async function enrichOpenSession(session, paymentEntries) {
  if (!session || session.status !== 'OPEN') return session;
  const raw = typeof session.toObject === 'function' ? session.toObject() : session;
  const totals = await computeSessionTotals(raw, paymentEntries);
  return { ...raw, ...totals };
}

export function createAdminPosRouter({
  allowedOrigins = ['http://localhost:5173'], authenticate = requireAdmin,
  menuItems = MenuItem, menuCategories = MenuCategory, orders = Order,
  cashierSessions = CashierSession, paymentEntries = PaymentLedgerEntry,
  checkOpenCashierIndex = () => hasOpenCashierIndex(cashierSessions),
  startSession = () => mongoose.startSession(),
  notifyPaymentCaptured = createAdminNotification,
} = {}) {
  const router = Router();
  const csrf = requireAdminCsrf(allowedOrigins);
  const allRoles = requirePermission('pos:use');
  router.use(authenticate);

  async function loadMenu(query = {}) {
    const menuFilter = { isActive: true };
    const categories = await menuCategories.find({ isActive: true }).select('_id name').sort({ name: 1 }).lean();
    const activeCategoryIds = new Set(categories.map((category) => String(category._id)));
    if (query.categoryId && !activeCategoryIds.has(query.categoryId)) return { error: 'Choose an active menu category.' };
    if (query.categoryId) menuFilter.categoryId = query.categoryId;
    if (query.search) {
      const pattern = { $regex: escapeRegex(query.search), $options: 'i' };
      menuFilter.$or = [{ name: pattern }, { description: pattern }];
    }
    const products = await menuItems.find(menuFilter).select('_id name description price image gallery categoryId isActive').sort({ name: 1, _id: 1 }).limit(100).lean();
    const labels = new Map(categories.map((category) => [String(category._id), category.name]));
    return { products: products.map((product) => ({
      id: String(product._id), name: product.name, description: product.description,
      price: product.price, image: product.image || '', gallery: product.gallery || [],
      categoryId: activeCategoryIds.has(String(product.categoryId)) ? String(product.categoryId) : null,
      categoryName: labels.get(String(product.categoryId)) || 'Uncategorized', isAvailable: product.isActive === true,
    })), categories: categories.map((category) => ({ id: String(category._id), name: category.name })) };
  }

  router.get('/menu', allRoles, async (req, res, next) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
      const result = await loadMenu({ search, categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : '' });
      if (result.error) return fail(res, 400, result.error);
      return res.json(result);
    } catch (error) { return next(error); }
  });

  router.get('/products/search', allRoles, async (req, res, next) => {
    try {
      if (typeof req.query.q !== 'string' || req.query.q.trim().length < 1 || req.query.q.trim().length > 80) return fail(res, 400, 'Search text must contain 1 to 80 characters.');
      const result = await loadMenu({ search: req.query.q.trim(), categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : '' });
      if (result.error) return fail(res, 400, result.error);
      return res.json({ products: result.products });
    } catch (error) { return next(error); }
  });

  router.post('/checkout', csrf, allRoles, async (req, res, next) => {
    const parsed = normalizePosOrderInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    try {
      const ids = parsed.value.items.map((item) => item.productId);
      const products = await menuItems.find({ _id: { $in: ids }, isActive: true }).lean();
      const priced = pricePosItems(parsed.value.items, products);
      if (priced.error) return fail(res, 409, priced.error);
      return res.json({ fulfillment: parsed.value.fulfillment, paymentMethod: parsed.value.paymentMethod, customer: parsed.value.customer, items: priced.value.items, pricing: { currency: priced.value.currency, subtotalMinor: priced.value.subtotalMinor, discountMinor: 0, taxMinor: 0, grandTotalMinor: priced.value.grandTotalMinor }, total: priced.value.total, pricingPolicy: { discountConfigured: false, taxConfigured: false } });
    } catch (error) { return next(error); }
  });

  router.post('/orders', csrf, allRoles, async (req, res, next) => {
    const parsed = normalizePosOrderInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    const key = req.get('Idempotency-Key');
    if (typeof key !== 'string' || !idempotencyPattern.test(key)) return fail(res, 400, 'An Idempotency-Key header with 16 to 128 safe characters is required.');
    const activeSessionQuery = { cashierId: String(req.admin.id), status: 'OPEN' };
    const requestHash = posRequestHash(parsed.value);
    const id = posOrderId(req.admin.id, key);
    try {
      const existing = await orders.findById(id).select('+idempotencyRequestHash').lean();
      if (existing) {
        if (existing.idempotencyRequestHash !== requestHash) return fail(res, 409, 'This idempotency key was already used for a different order request.');
        return res.status(200).json({ order: serializePosOrder(existing), replayed: true });
      }
      const session = await cashierSessions.findOne(activeSessionQuery).lean();
      if (!session) return fail(res, 409, 'Open a cashier session before creating POS orders.');
      if (resolveSessionMode(session) === 'SIMULATION') {
        return fail(res, 409, 'Cannot create live POS orders while a Simulation Mode shift is active. Close the simulation shift and open a Physical Cash shift.');
      }
      const ids = parsed.value.items.map((item) => item.productId);
      const products = await menuItems.find({ _id: { $in: ids }, isActive: true }).lean();
      const priced = pricePosItems(parsed.value.items, products);
      if (priced.error) return fail(res, 409, priced.error);
      const order = await orders.create({
        _id: id,
        orderNumber: `GC-POS-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}`,
        channel: 'POS', fulfillment: parsed.value.fulfillment, customer: parsed.value.customer,
        ...(parsed.value.address ? { address: parsed.value.address } : {}),
        ...(parsed.value.specialInstructions ? { specialInstructions: parsed.value.specialInstructions } : {}),
        ...(parsed.value.tableId ? { tableId: parsed.value.tableId } : {}),
        cashierId: String(req.admin.id), cashierName: cleanName(req.admin.name) || 'Admin', cashierSessionId: String(session._id),
        items: priced.value.items,
        total: priced.value.total,
        pricing: { currency: priced.value.currency, subtotalMinor: priced.value.subtotalMinor, discountMinor: 0, taxMinor: 0, grandTotalMinor: priced.value.grandTotalMinor },
        idempotencyRequestHash: requestHash,
        payment: { method: parsed.value.paymentMethod, status: 'DUE' },
        status: 'RECEIVED',
      });
      await createAdminNotification({
        category: 'NEW_ORDER',
        title: 'New POS order received',
        message: `POS order ${order.orderNumber} was received and requires review.`,
        sourceType: 'ORDER',
        sourceId: String(order._id),
        eventKey: `NEW_ORDER:${String(order._id)}`,
      });
      return res.status(201).json({ order: serializePosOrder(order), replayed: false });
    } catch (error) {
      if (error?.code === 11000) {
        try {
          const existing = await orders.findById(id || posOrderId(req.admin.id, key)).select('+idempotencyRequestHash').lean();
          if (existing) {
            if (existing.idempotencyRequestHash === requestHash) return res.status(200).json({ order: serializePosOrder(existing), replayed: true });
            return fail(res, 409, 'This idempotency key was already used for a different order request.');
          }
        } catch (lookupError) { return next(lookupError); }
      }
      return next(error);
    }
  });

  router.get('/orders', allRoles, async (req, res, next) => {
    const parsed = parseOrderHistoryQuery(req.query);
    if (parsed.error) return fail(res, 400, parsed.error);
    if (['STAFF', 'CASHIER'].includes(req.admin.role)) parsed.value.filter.cashierId = String(req.admin.id);
    try {
      const [found, total] = await Promise.all([
        orders.find(parsed.value.filter).sort({ createdAt: -1, _id: -1 }).skip((parsed.value.page - 1) * parsed.value.limit).limit(parsed.value.limit).lean(),
        orders.countDocuments(parsed.value.filter),
      ]);
      return res.json({ orders: found.map(serializePosOrder), page: parsed.value.page, limit: parsed.value.limit, total, pages: Math.ceil(total / parsed.value.limit) });
    } catch (error) { return next(error); }
  });

  router.get('/orders/:id', allRoles, async (req, res, next) => {
    try {
      const order = await orders.findOne({ channel: 'POS', $or: [{ _id: req.params.id }, { orderNumber: req.params.id }] }).lean();
      if (!order) return fail(res, 404, 'POS order not found.');
      if (['STAFF', 'CASHIER'].includes(req.admin.role) && order.cashierId !== String(req.admin.id)) return fail(res, 403, 'You can only view your own POS orders.');
      return res.json({ order: serializePosOrder(order) });
    } catch (error) { return next(error); }
  });

  router.post('/orders/:id/payments', csrf, allRoles, async (req, res, next) => {
    const idempotencyKey = req.get('Idempotency-Key');
    if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return fail(res, 400, 'An Idempotency-Key with 16 to 128 safe characters is required.');
    }

    let session;
    let result;
    try {
      session = await startSession();
      await session.withTransaction(async () => {
        const order = await queryWithSession(orders.findOne({ _id: req.params.id, channel: 'POS' }), session);
        if (!order) throw Object.assign(new Error('POS order not found.'), { paymentStatus: 404 });
        if (['STAFF', 'CASHIER'].includes(req.admin.role) && order.cashierId !== String(req.admin.id)) {
          throw Object.assign(new Error('You can only record payment for your own POS orders.'), { paymentStatus: 403 });
        }
        if (order.payment?.method !== 'CASH') {
          throw Object.assign(new Error('This POS order is not configured for cash payment.'), { paymentStatus: 409 });
        }

        const amountDueMinor = Number.isSafeInteger(order.pricing?.grandTotalMinor)
          ? order.pricing.grandTotalMinor
          : Number.isFinite(order.total) ? Math.round(order.total * 100) : NaN;
        const parsed = normalizeCashCapture({
          orderId: String(order._id),
          cashierSessionId: String(order.cashierSessionId || ''),
          cashierId: String(order.cashierId || ''),
          recordedBy: String(req.admin.id),
          recordedByRole: req.admin.role,
          amountDueMinor,
          amountReceivedMinor: req.body?.amountReceivedMinor,
          idempotencyKey,
        });
        if (parsed.error) throw Object.assign(new Error(parsed.error), { paymentStatus: 400 });

        const existing = await queryWithSession(paymentEntries.findOne({ idempotencyKey }), session);
        if (existing) {
          const sameRequest = existing.orderId === String(order._id)
            && existing.kind === 'CAPTURE'
            && existing.method === 'CASH'
            && existing.amountMinor === amountDueMinor
            && existing.amountReceivedMinor === parsed.value.amountReceivedMinor;
          if (!sameRequest || order.payment?.status !== 'PAID') {
            throw Object.assign(new Error('This payment key was already used for a different or incomplete payment.'), { paymentStatus: 409 });
          }
          result = { order, entry: existing, replayed: true };
          return;
        }

        if (order.payment?.status !== 'DUE') {
          throw Object.assign(new Error('This POS order is no longer due for payment.'), { paymentStatus: 409 });
        }

        const cashierSession = await queryWithSession(cashierSessions.findOne({
          _id: order.cashierSessionId,
          cashierId: order.cashierId,
          status: 'OPEN',
        }), session);
        if (!cashierSession) {
          throw Object.assign(new Error('The cashier shift linked to this order is not open.'), { paymentStatus: 409 });
        }
        if (resolveSessionMode(cashierSession) === 'SIMULATION') {
          throw Object.assign(new Error('Cannot record real cash payments during a Simulation Mode shift.'), { paymentStatus: 409 });
        }

        const entry = parsed.value;
        await paymentEntries.create([entry], { session });
        const historyEntry = {
          field: 'paymentStatus',
          previousStatus: 'DUE',
          newStatus: 'PAID',
          updatedBy: { id: String(req.admin.id), name: req.admin.name, email: req.admin.email, role: req.admin.role },
          note: '',
          updatedAt: new Date(),
        };
        const updated = await queryWithSession(orders.findOneAndUpdate(
          { _id: order._id, channel: 'POS', 'payment.status': 'DUE' },
          { $set: { 'payment.status': 'PAID' }, $push: { statusHistory: historyEntry } },
          { new: true, runValidators: true, session },
        ).select('+statusHistory'), session);
        if (!updated) throw Object.assign(new Error('Payment status changed concurrently. Refresh and try again.'), { paymentStatus: 409 });
        result = { order: updated, entry, replayed: false };
      });
    } catch (error) {
      if (error?.code === 11000) {
        try {
          const existing = await paymentEntries.findOne({ idempotencyKey }).lean();
          const order = await orders.findOne({ _id: req.params.id, channel: 'POS' }).lean();
          const amountDueMinor = Number.isSafeInteger(order?.pricing?.grandTotalMinor)
            ? order.pricing.grandTotalMinor
            : Number.isFinite(order?.total) ? Math.round(order.total * 100) : NaN;
          if (existing && order && existing.orderId === String(order._id)
            && existing.kind === 'CAPTURE' && existing.method === 'CASH'
            && existing.amountMinor === amountDueMinor
            && existing.amountReceivedMinor === req.body?.amountReceivedMinor
            && order.payment?.status === 'PAID') {
            return res.status(200).json({
              order: serializePosOrder(order),
              payment: { amountMinor: existing.amountMinor, amountReceivedMinor: existing.amountReceivedMinor, changeDueMinor: existing.changeDueMinor || 0 },
              replayed: true,
            });
          }
          return fail(res, 409, 'This payment key was already used or the order was settled concurrently. Refresh payment history.');
        } catch (lookupError) { return next(lookupError); }
      }
      if (Number.isInteger(error?.paymentStatus)) return fail(res, error.paymentStatus, error.message);
      return next(error);
    } finally {
      if (session) await session.endSession();
    }

    if (!result) return fail(res, 503, 'Payment was not recorded. Refresh payment history before retrying.');
    if (!result.replayed) {
      try {
        await notifyPaymentCaptured({
          category: 'PAYMENT_STATUS',
          title: 'POS cash payment recorded',
          message: `Cash payment for order ${result.order.orderNumber} was recorded.`,
          sourceType: 'ORDER',
          sourceId: String(result.order._id),
          eventKey: `POS_PAYMENT:${String(result.order._id)}:${result.entry._id}`,
        });
      } catch { /* Notification failure must not turn a committed payment into a retry error. */ }
    }
    return res.status(result.replayed ? 200 : 201).json({
      order: serializePosOrder(result.order),
      payment: {
        amountMinor: result.entry.amountMinor,
        amountReceivedMinor: result.entry.amountReceivedMinor,
        changeDueMinor: result.entry.changeDueMinor || 0,
      },
      replayed: result.replayed,
    });
  });

  router.get('/sessions/current', allRoles, async (req, res, next) => {
    try {
      const session = await cashierSessions.findOne({ cashierId: String(req.admin.id), status: 'OPEN' }).lean();
      const enriched = await enrichOpenSession(session, paymentEntries);
      return res.json({ session: serializeSession(enriched) });
    } catch (error) { return next(error); }
  });

  router.get('/sessions', allRoles, async (req, res, next) => {
    const limit = Number(req.query.limit || 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(res, 400, 'Session limit must be between 1 and 100.');
    const filter = ['STAFF', 'CASHIER'].includes(req.admin.role) ? { cashierId: String(req.admin.id) } : {};
    try {
      const sessions = await cashierSessions.find(filter).sort({ openedAt: -1 }).limit(limit).lean();
      const enriched = await Promise.all(sessions.map((session) => enrichOpenSession(session, paymentEntries)));
      return res.json({ sessions: enriched.map(serializeSession) });
    } catch (error) { return next(error); }
  });

  router.post('/sessions/open', csrf, allRoles, async (req, res, next) => {
    const rawMode = req.body?.mode;
    const mode = rawMode === undefined ? 'PHYSICAL' : (typeof rawMode === 'string' ? rawMode.trim().toUpperCase() : '');
    if (!shiftModes.has(mode)) return fail(res, 400, 'Shift mode must be PHYSICAL or SIMULATION.');
    const openingCashMinor = mode === 'SIMULATION' && req.body?.openingCashMinor === undefined ? 0 : req.body?.openingCashMinor;
    if (!Number.isSafeInteger(openingCashMinor) || openingCashMinor < 0) return fail(res, 400, 'Opening cash must be a non-negative integer amount in minor units.');
    try {
      if (!await checkOpenCashierIndex()) return fail(res, 503, 'Cashier session uniqueness is not installed; session opening is disabled until the POS migration is approved and applied.');
      const active = await cashierSessions.findOne({ cashierId: String(req.admin.id), status: 'OPEN' }).lean();
      if (active) return fail(res, 409, 'This cashier already has an open session.');
      const session = await cashierSessions.create({
        _id: randomUUID(),
        cashierId: String(req.admin.id),
        cashierName: cleanName(req.admin.name) || 'Admin',
        status: 'OPEN',
        mode,
        openingCashMinor,
        expectedCashMinor: openingCashMinor,
        openedAt: new Date(),
      });
      return res.status(201).json({ session: serializeSession(session) });
    } catch (error) {
      if (error?.code === 11000) return fail(res, 409, 'This cashier already has an open session.');
      return next(error);
    }
  });

  router.post('/sessions/:id/payouts', csrf, allRoles, async (req, res, next) => {
    const idempotencyKey = req.get('Idempotency-Key');
    if (typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
      return fail(res, 400, 'An Idempotency-Key with 16 to 128 safe characters is required.');
    }
    const amountMinor = req.body?.amountMinor;
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) {
      return fail(res, 400, 'Cash payout amount must be a positive integer amount in minor units.');
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason || reason.length > 240) {
      return fail(res, 400, 'Cash payout reason must be between 1 and 240 characters.');
    }
    try {
      const session = await cashierSessions.findById(req.params.id).lean();
      if (!session) return fail(res, 404, 'Cashier session not found.');
      if (['STAFF', 'CASHIER'].includes(req.admin.role) && session.cashierId !== String(req.admin.id)) {
        return fail(res, 403, 'You can only record payouts for your own cashier session.');
      }
      if (session.status !== 'OPEN') return fail(res, 409, 'Cashier session is not open.');
      if (resolveSessionMode(session) === 'SIMULATION') {
        return fail(res, 409, 'Cash payouts are only available in Physical Cash Mode.');
      }

      const existing = (session.cashPayouts || []).find((entry) => entry.idempotencyKey === idempotencyKey);
      if (existing) {
        if (existing.amountMinor !== amountMinor || existing.reason !== reason) {
          return fail(res, 409, 'This idempotency key was already used for a different cash payout.');
        }
        const enriched = await enrichOpenSession(session, paymentEntries);
        return res.status(200).json({ session: serializeSession(enriched), payout: serializePayout(existing), replayed: true });
      }

      const totals = await computeSessionTotals(session, paymentEntries);
      if (!Number.isSafeInteger(totals.expectedCashMinor) || amountMinor > totals.expectedCashMinor) {
        return fail(res, 409, 'Cash payout exceeds the expected cash currently in the drawer.');
      }

      const payout = {
        id: `PAYOUT-${randomUUID().slice(0, 8).toUpperCase()}`,
        idempotencyKey,
        amountMinor,
        reason,
        recordedBy: String(req.admin.id),
        recordedAt: new Date(),
      };
      const updated = await cashierSessions.findOneAndUpdate(
        {
          _id: String(session._id),
          status: 'OPEN',
          mode: { $ne: 'SIMULATION' },
          'cashPayouts.idempotencyKey': { $ne: idempotencyKey },
          ...(['STAFF', 'CASHIER'].includes(req.admin.role) ? { cashierId: String(req.admin.id) } : {}),
        },
        {
          $push: { cashPayouts: payout },
          $inc: { cashPayoutsMinor: amountMinor },
          $set: { expectedCashMinor: totals.expectedCashMinor - amountMinor },
        },
        { new: true, runValidators: true },
      ).lean();

      if (!updated) {
        const latest = await cashierSessions.findById(session._id).lean();
        const raced = (latest?.cashPayouts || []).find((entry) => entry.idempotencyKey === idempotencyKey);
        if (raced) {
          if (raced.amountMinor === amountMinor && raced.reason === reason) {
            const enriched = await enrichOpenSession(latest, paymentEntries);
            return res.status(200).json({ session: serializeSession(enriched), payout: serializePayout(raced), replayed: true });
          }
          return fail(res, 409, 'This idempotency key was already used for a different cash payout.');
        }
        return fail(res, 409, 'Cashier session changed while recording payout. Refresh and try again.');
      }

      const enriched = await enrichOpenSession(updated, paymentEntries);
      return res.status(201).json({ session: serializeSession(enriched), payout: serializePayout(payout), replayed: false });
    } catch (error) { return next(error); }
  });

  router.post('/sessions/:id/simulate-transaction', csrf, allRoles, async (req, res, next) => {
    const idempotencyKey = req.get('Idempotency-Key');
    if (typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
      return fail(res, 400, 'An Idempotency-Key with 16 to 128 safe characters is required.');
    }
    const parsed = normalizePosOrderInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    if (parsed.value.paymentMethod !== 'CASH') {
      return fail(res, 400, 'Simulation Mode only supports CASH drawer transactions.');
    }
    const hasCashReceived = req.body?.cashReceivedMinor !== undefined;
    if (hasCashReceived && (!Number.isSafeInteger(req.body.cashReceivedMinor) || req.body.cashReceivedMinor < 1)) {
      return fail(res, 400, 'Simulated cash received must be a positive whole minor-unit amount.');
    }
    const requestHash = posRequestHash({
      ...parsed.value,
      ...(hasCashReceived ? { cashReceivedMinor: req.body.cashReceivedMinor } : {}),
    });

    try {
      const session = await cashierSessions.findById(req.params.id).lean();
      if (!session) return fail(res, 404, 'Cashier session not found.');
      if (['STAFF', 'CASHIER'].includes(req.admin.role) && session.cashierId !== String(req.admin.id)) {
        return fail(res, 403, 'You can only simulate transactions in your own cashier session.');
      }
      if (session.status !== 'OPEN') return fail(res, 409, 'Cashier session is not open.');
      if (resolveSessionMode(session) !== 'SIMULATION') {
        return fail(res, 409, 'Simulated transactions are only available in Simulation Mode.');
      }

      const ids = parsed.value.items.map((item) => item.productId);
      const products = await menuItems.find({ _id: { $in: ids }, isActive: true }).lean();
      const priced = pricePosItems(parsed.value.items, products);
      if (priced.error) return fail(res, 409, priced.error);

      const amountReceivedMinor = hasCashReceived ? req.body.cashReceivedMinor : priced.value.grandTotalMinor;
      if (amountReceivedMinor < priced.value.grandTotalMinor) {
        return fail(res, 400, 'Simulated cash received is less than the order total.');
      }
      const changeDueMinor = amountReceivedMinor - priced.value.grandTotalMinor;
      const itemCount = parsed.value.items.reduce((sum, item) => sum + item.quantity, 0);

      const buildSimulatedOrder = (tx) => ({
        id: tx.id,
        simulationNumber: tx.id,
        fulfillment: parsed.value.fulfillment,
        customer: parsed.value.customer,
        items: priced.value.items,
        total: priced.value.total,
        pricing: {
          currency: priced.value.currency,
          subtotalMinor: priced.value.subtotalMinor,
          discountMinor: 0,
          taxMinor: 0,
          grandTotalMinor: priced.value.grandTotalMinor,
        },
        payment: {
          method: 'CASH',
          status: 'SIMULATED',
          amountMinor: tx.amountMinor,
          amountReceivedMinor,
          changeDueMinor,
        },
        recordedAt: tx.recordedAt,
      });

      const existing = (session.simulatedTransactions || []).find((entry) => entry.idempotencyKey === idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return fail(res, 409, 'This idempotency key was already used for a different simulated transaction.');
        }
        const enriched = await enrichOpenSession(session, paymentEntries);
        return res.status(200).json({
          session: serializeSession(enriched),
          transaction: serializeSimulatedTransaction(existing),
          simulatedOrder: buildSimulatedOrder(existing),
          replayed: true,
        });
      }

      const transaction = {
        id: `SIM-${randomUUID().slice(0, 8).toUpperCase()}`,
        idempotencyKey,
        requestHash,
        amountMinor: priced.value.grandTotalMinor,
        itemCount,
        recordedBy: String(req.admin.id),
        recordedAt: new Date(),
      };

      const nextExpectedCashMinor = (session.openingCashMinor || 0)
        + (session.simulatedCashSalesMinor || 0)
        + priced.value.grandTotalMinor
        - (session.cashPayoutsMinor || 0);

      const updated = await cashierSessions.findOneAndUpdate(
        {
          _id: String(session._id),
          status: 'OPEN',
          mode: 'SIMULATION',
          'simulatedTransactions.idempotencyKey': { $ne: idempotencyKey },
          ...(['STAFF', 'CASHIER'].includes(req.admin.role) ? { cashierId: String(req.admin.id) } : {}),
        },
        {
          $push: { simulatedTransactions: transaction },
          $inc: { simulatedCashSalesMinor: priced.value.grandTotalMinor },
          $set: { expectedCashMinor: nextExpectedCashMinor },
        },
        { new: true, runValidators: true },
      ).lean();

      if (!updated) {
        const latest = await cashierSessions.findById(session._id).lean();
        const raced = (latest?.simulatedTransactions || []).find((entry) => entry.idempotencyKey === idempotencyKey);
        if (raced) {
          if (raced.requestHash === requestHash) {
            const enriched = await enrichOpenSession(latest, paymentEntries);
            return res.status(200).json({
              session: serializeSession(enriched),
              transaction: serializeSimulatedTransaction(raced),
              simulatedOrder: buildSimulatedOrder(raced),
              replayed: true,
            });
          }
          return fail(res, 409, 'This idempotency key was already used for a different simulated transaction.');
        }
        return fail(res, 409, 'Cashier session changed while recording simulated transaction. Refresh and try again.');
      }

      const enriched = await enrichOpenSession(updated, paymentEntries);
      return res.status(201).json({
        session: serializeSession(enriched),
        transaction: serializeSimulatedTransaction(transaction),
        simulatedOrder: buildSimulatedOrder(transaction),
        replayed: false,
      });
    } catch (error) { return next(error); }
  });

  router.post('/sessions/:id/close', csrf, allRoles, async (req, res, next) => {
    const actualCashMinor = req.body?.actualCashMinor;
    if (!Number.isSafeInteger(actualCashMinor) || actualCashMinor < 0) return fail(res, 400, 'Counted cash must be a non-negative integer amount in minor units.');
    try {
      const session = await cashierSessions.findById(req.params.id).lean();
      if (!session) return fail(res, 404, 'Cashier session not found.');
      if (['STAFF', 'CASHIER'].includes(req.admin.role) && session.cashierId !== String(req.admin.id)) return fail(res, 403, 'You can only close your own cashier session.');
      if (session.status !== 'OPEN') return fail(res, 409, 'Cashier session is already closed.');
      const totals = await computeSessionTotals(session, paymentEntries);
      if (!Number.isSafeInteger(totals.expectedCashMinor) || totals.expectedCashMinor < 0) return fail(res, 409, 'Cash ledger totals are inconsistent with the opening balance. Reconcile the session before closing it.');
      const closedAt = new Date();
      const closed = await cashierSessions.findOneAndUpdate(
        { _id: String(session._id), status: 'OPEN', ...(['STAFF', 'CASHIER'].includes(req.admin.role) ? { cashierId: String(req.admin.id) } : {}) },
        {
          $set: {
            status: 'CLOSED',
            closedAt,
            cashSalesMinor: totals.cashSalesMinor,
            digitalSalesMinor: totals.digitalSalesMinor,
            refundTotalMinor: totals.refundTotalMinor,
            cashRefundsMinor: totals.cashRefundsMinor,
            cashPayoutsMinor: totals.cashPayoutsMinor,
            simulatedCashSalesMinor: totals.simulatedCashSalesMinor,
            expectedCashMinor: totals.expectedCashMinor,
            actualCashMinor,
            cashDifferenceMinor: actualCashMinor - totals.expectedCashMinor,
          },
        },
        { new: true, runValidators: true },
      ).lean();
      if (!closed) return fail(res, 409, 'Cashier session changed while closing. Refresh and try again.');
      return res.json({ session: serializeSession(closed) });
    } catch (error) { return next(error); }
  });

  return router;
}
