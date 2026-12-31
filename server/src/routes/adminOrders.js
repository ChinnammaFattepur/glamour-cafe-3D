import { Router } from 'express';
import mongoose from 'mongoose';
import { InventoryItem } from '../models/InventoryItem.js';
import { InventoryMovement } from '../models/InventoryMovement.js';
import { InventoryRecipe } from '../models/InventoryRecipe.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';
import { createAdminNotification } from '../services/notificationService.js';
import { parseAdminPagination } from '../utils/adminPagination.js';
import {
  ORDER_STATUSES,
  sanitizeOrderNote,
  transitionOrderStatus,
  VALID_STATUS_TRANSITIONS,
  validateStatusTransition,
  WORKFLOW_TARGET_STATUSES,
} from '../services/orderStatusService.js';

export { ORDER_STATUSES, WORKFLOW_TARGET_STATUSES, VALID_STATUS_TRANSITIONS, validateStatusTransition };
export const PAYMENT_STATUSES = ['DUE', 'PAID', 'REFUNDED'];
export const FULFILLMENT_TYPES = ['PICKUP', 'DELIVERY', 'TAKEAWAY', 'DINE_IN'];

export const VALID_PAYMENT_TRANSITIONS = Object.freeze({
  DUE: ['PAID'],
  PAID: ['REFUNDED'],
  REFUNDED: [],
});

const DATE_RANGES = new Set(['all', 'today', '7d', '30d', 'custom']);
const SORT_OPTIONS = Object.freeze({
  newest: { createdAt: -1, _id: 1 },
  oldest: { createdAt: 1, _id: 1 },
  'total-high': { total: -1, createdAt: -1, _id: 1 },
  'total-low': { total: 1, createdAt: -1, _id: 1 },
});

function fail(res, status, message) {
  return res.status(status).json({ message });
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeNote(note) {
  return sanitizeOrderNote(note);
}

export function validatePaymentTransition({ currentPaymentStatus, nextPaymentStatus, role }) {
  if (role !== 'OWNER') {
    return { statusCode: 403, error: 'Only owners can update payment status.' };
  }
  if (typeof nextPaymentStatus !== 'string' || !PAYMENT_STATUSES.includes(nextPaymentStatus)) {
    return { statusCode: 400, error: 'Choose a valid payment status (DUE, PAID, or REFUNDED).' };
  }
  if (currentPaymentStatus === nextPaymentStatus) {
    return { statusCode: 400, error: `Payment status is already ${currentPaymentStatus}.` };
  }
  const allowed = VALID_PAYMENT_TRANSITIONS[currentPaymentStatus] || [];
  if (!allowed.includes(nextPaymentStatus)) {
    return { statusCode: 400, error: `Cannot change payment status from ${currentPaymentStatus} to ${nextPaymentStatus}.` };
  }
  return { ok: true };
}

export function buildOrdersDateFilter({ dateRange = 'all', from, to } = {}, now = new Date()) {
  const range = String(dateRange || 'all').toLowerCase();
  if (!DATE_RANGES.has(range)) return { error: 'Date filter is invalid.' };
  if (range === 'all' && !from && !to) return { filter: null };

  let start = null;
  let end = null;

  if (range === 'today' || range === '7d' || range === '30d') {
    end = new Date(now);
    end.setUTCHours(23, 59, 59, 999);
    start = new Date(now);
    start.setUTCHours(0, 0, 0, 0);
    if (range === '7d') start.setUTCDate(start.getUTCDate() - 6);
    if (range === '30d') start.setUTCDate(start.getUTCDate() - 29);
  } else {
    if (from) {
      start = new Date(from);
      if (Number.isNaN(start.getTime())) return { error: 'Start date is invalid.' };
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(from))) start.setUTCHours(0, 0, 0, 0);
    }
    if (to) {
      end = new Date(to);
      if (Number.isNaN(end.getTime())) return { error: 'End date is invalid.' };
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(to))) end.setUTCHours(23, 59, 59, 999);
    }
    if (start && end && start > end) return { error: 'Start date must be before end date.' };
  }

  const createdAt = {};
  if (start) createdAt.$gte = start;
  if (end) createdAt.$lte = end;
  return { filter: Object.keys(createdAt).length ? createdAt : null };
}

export function buildOrdersQuery(query = {}, now = new Date()) {
  const pagination = parseAdminPagination(query, { defaultLimit: 10, maxLimit: 50 });
  if (!pagination) return { error: 'Page or limit is invalid.' };
  const { page, limit, skip } = pagination;
  const sortKey = String(query.sort || 'newest');
  if (!Object.hasOwn(SORT_OPTIONS, sortKey)) {
    return { error: 'Sort option is invalid.' };
  }

  const baseFilter = {};

  if (query.fulfillment && String(query.fulfillment).toUpperCase() !== 'ALL') {
    const fulfillment = String(query.fulfillment).toUpperCase();
    if (!FULFILLMENT_TYPES.includes(fulfillment)) return { error: 'Fulfillment filter is invalid.' };
    baseFilter.fulfillment = fulfillment;
  }

  if (query.paymentStatus && String(query.paymentStatus).toUpperCase() !== 'ALL') {
    const paymentStatus = String(query.paymentStatus).toUpperCase();
    if (!PAYMENT_STATUSES.includes(paymentStatus)) return { error: 'Payment status filter is invalid.' };
    baseFilter['payment.status'] = paymentStatus;
  }

  const dateParsed = buildOrdersDateFilter({
    dateRange: query.dateRange || 'all',
    from: query.from,
    to: query.to,
  }, now);
  if (dateParsed.error) return { error: dateParsed.error };
  if (dateParsed.filter) baseFilter.createdAt = dateParsed.filter;

  if (query.search) {
    const search = String(query.search).trim().slice(0, 100);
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
      baseFilter.$or = [
        { orderNumber: orderNumberPattern },
        { 'customer.name': pattern },
        ...phoneAlternatives,
        { 'items.name': pattern },
      ];
    }
  }

  const filter = { ...baseFilter };
  if (query.status && String(query.status).toUpperCase() !== 'ALL') {
    const status = String(query.status).toUpperCase();
    if (!ORDER_STATUSES.includes(status)) return { error: 'Order status filter is invalid.' };
    filter.status = status === 'CONFIRMED' ? { $in: ['CONFIRMED', 'ACCEPTED'] } : status;
  }

  return {
    filter,
    baseFilter,
    dateFilter: dateParsed.filter ? { createdAt: dateParsed.filter } : {},
    page,
    limit,
    skip,
    sort: SORT_OPTIONS[sortKey],
  };
}

export function serializeAdminOrder(doc, imageByProductId = new Map()) {
  const raw = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const items = Array.isArray(raw.items) ? raw.items.map((item) => ({
    productId: item.productId,
    name: item.name,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    image: imageByProductId.get(item.productId) || '',
  })) : [];

  const history = Array.isArray(raw.statusHistory) ? raw.statusHistory.map((entry) => ({
    field: entry.field || 'status',
    previousStatus: entry.previousStatus,
    newStatus: entry.newStatus,
    updatedBy: entry.updatedBy,
    note: entry.note || '',
    updatedAt: entry.updatedAt instanceof Date ? entry.updatedAt.toISOString() : entry.updatedAt,
  })) : [];

  return {
    id: String(raw._id),
    orderNumber: raw.orderNumber,
    channel: raw.channel || 'ONLINE',
    customer: {
      name: raw.customer?.name || '',
      phone: raw.customer?.phone || '',
    },
    fulfillment: raw.fulfillment,
    ...(raw.tableId ? { tableId: raw.tableId } : {}),
    ...(raw.cashierId ? { cashierId: raw.cashierId } : {}),
    ...(raw.cashierName ? { cashierName: raw.cashierName } : {}),
    ...(raw.cashierSessionId ? { cashierSessionId: raw.cashierSessionId } : {}),
    ...(raw.address ? { address: raw.address } : {}),
    items,
    total: raw.total,
    ...(raw.pricing ? { pricing: raw.pricing } : {}),
    specialInstructions: raw.specialInstructions || '',
    priority: raw.priority === 'HIGH' ? 'HIGH' : 'NORMAL',
    ...(raw.kitchen ? { kitchen: raw.kitchen } : {}),
    payment: {
      method: raw.payment?.method || 'PAY_AT_CAFE',
      status: raw.payment?.status || 'DUE',
    },
    status: raw.status,
    statusHistory: history,
    createdAt: raw.createdAt instanceof Date ? raw.createdAt.toISOString() : raw.createdAt,
    updatedAt: raw.updatedAt instanceof Date ? raw.updatedAt.toISOString() : raw.updatedAt,
  };
}

async function loadProductImageMap(orders, menuModel = MenuItem) {
  const productIds = [...new Set(orders.flatMap((order) => (order.items || []).map((item) => item.productId)))];
  if (!productIds.length) return new Map();
  const menuRecords = await menuModel.find({ _id: { $in: productIds } }).select('_id image').lean();
  return new Map(menuRecords.map((item) => [item._id, item.image || '']));
}

export function createAdminOrdersRouter({
  allowedOrigins,
  authenticate = requireAdmin,
  menuItems = MenuItem,
  notifyOrderStatus = createAdminNotification,
  orderModel = Order,
  inventoryItems = InventoryItem,
  inventoryRecipes = InventoryRecipe,
  inventoryMovements = InventoryMovement,
  startSession = () => mongoose.startSession(),
} = {}) {
  const router = Router();
  const csrf = requireAdminCsrf(allowedOrigins);
  const readOrders = requirePermission('orders:read');
  const updateOrderStatus = requirePermission('orders:status');
  const manageOrderPayment = requirePermission('orders:payment:manage');

  router.use(authenticate);

  router.get('/', readOrders, async (req, res, next) => {
    const parsed = buildOrdersQuery(req.query);
    if (parsed.error) return fail(res, 400, parsed.error);

    try {
      const { filter, baseFilter, dateFilter, page, limit, skip, sort } = parsed;
      if (req.admin.role === 'CASHIER') {
        const ownership = { channel: 'POS', cashierId: String(req.admin.id) };
        Object.assign(filter, ownership);
        Object.assign(baseFilter, ownership);
        Object.assign(dateFilter, ownership);
      }
      const [orders, total, statusBuckets, summaryBuckets] = await Promise.all([
        orderModel.find(filter)
          .select('+statusHistory')
          .sort(sort)
          .skip(skip)
          .limit(limit)
          .lean(),
        orderModel.countDocuments(filter),
        orderModel.aggregate([
          { $match: baseFilter },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        orderModel.aggregate([
          { $match: dateFilter },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              totalRevenue: {
                $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, '$total', 0] },
              },
              nonCancelledOrders: {
                $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, 1, 0] },
              },
              activeOrders: {
                $sum: {
                  $cond: [{ $in: ['$status', ['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY']] }, 1, 0],
                },
              },
              completedOrders: {
                $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] },
              },
              cancelledOrders: {
                $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] },
              },
              dueOrders: {
                $sum: {
                  $cond: [
                    { $and: [{ $eq: ['$payment.status', 'DUE'] }, { $ne: ['$status', 'CANCELLED'] }] },
                    1,
                    0,
                  ],
                },
              },
              paidRevenue: {
                $sum: { $cond: [{ $eq: ['$payment.status', 'PAID'] }, '$total', 0] },
              },
            },
          },
        ]),
      ]);

      const imageByProductId = await loadProductImageMap(orders, menuItems);

      const rawCounts = Object.fromEntries(statusBuckets.map((bucket) => [bucket._id, bucket.count]));
      const statusCounts = {
        ALL: Object.values(rawCounts).reduce((sum, count) => sum + count, 0),
        RECEIVED: rawCounts.RECEIVED || 0,
        CONFIRMED: (rawCounts.CONFIRMED || 0) + (rawCounts.ACCEPTED || 0),
        PREPARING: rawCounts.PREPARING || 0,
        READY: rawCounts.READY || 0,
        COMPLETED: rawCounts.COMPLETED || 0,
        CANCELLED: rawCounts.CANCELLED || 0,
      };

      const agg = summaryBuckets[0] || {};
      const totalOrders = agg.totalOrders || 0;
      const nonCancelledOrders = agg.nonCancelledOrders || 0;
      const totalRevenue = agg.totalRevenue || 0;

      return res.json({
        orders: orders.map((order) => serializeAdminOrder(order, imageByProductId)),
        pagination: {
          page,
          limit,
          total,
          pages: Math.max(1, Math.ceil(total / limit)),
        },
        statusCounts,
        summary: {
          totalOrders,
          totalRevenue,
          averageOrderValue: nonCancelledOrders ? Math.round(totalRevenue / nonCancelledOrders) : 0,
          activeOrders: agg.activeOrders || 0,
          completedOrders: agg.completedOrders || 0,
          cancelledOrders: agg.cancelledOrders || 0,
          dueOrders: agg.dueOrders || 0,
          paidRevenue: agg.paidRevenue || 0,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id', readOrders, async (req, res, next) => {
    try {
      const query = req.admin.role === 'CASHIER'
        ? orderModel.findOne({ _id: req.params.id, channel: 'POS', cashierId: String(req.admin.id) })
        : orderModel.findById(req.params.id);
      const order = await query.select('+statusHistory').lean();
      if (!order) return fail(res, 404, 'Order not found.');
      const imageByProductId = await loadProductImageMap([order], menuItems);
      return res.json({ order: serializeAdminOrder(order, imageByProductId) });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/:id/status', csrf, updateOrderStatus, async (req, res, next) => {
    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : '';
    try {
      if (req.admin.role === 'CASHIER') {
        const owned = await orderModel.exists({ _id: req.params.id, channel: 'POS', cashierId: String(req.admin.id) });
        if (!owned) return fail(res, 403, 'Cashiers can only update their own POS orders.');
        if (nextStatus === 'CANCELLED') return fail(res, 403, 'Cashiers cannot cancel orders. Ask a manager for assistance.');
      }
      let imageByProductId;
      const outcome = await transitionOrderStatus({
        orderModel,
        inventoryItems,
        inventoryRecipes,
        inventoryMovements,
        notifyOrderStatus,
        startSession,
        orderId: req.params.id,
        nextStatus,
        note: req.body?.note,
        admin: req.admin,
        allowCancel: true,
        beforeCommit: async (existing) => {
          imageByProductId = await loadProductImageMap([existing], menuItems);
        },
      });
      if (!outcome.ok) return fail(res, outcome.statusCode, outcome.error);
      return res.json({ order: serializeAdminOrder(outcome.order, imageByProductId) });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/:id/payment', csrf, manageOrderPayment, async (req, res, next) => {
    const nextPaymentStatus = typeof req.body?.paymentStatus === 'string' ? req.body.paymentStatus.trim().toUpperCase() : '';
    const noteResult = sanitizeNote(req.body?.note);
    if (noteResult.error) return fail(res, 400, noteResult.error);

    try {
      const existing = await orderModel.findById(req.params.id).select('+statusHistory').lean();
      if (!existing) return fail(res, 404, 'Order not found.');
      if (existing.channel === 'POS') return fail(res, 409, 'POS payment settlement requires a recorded payment ledger entry and is not enabled yet.');

      const currentPaymentStatus = existing.payment?.status || 'DUE';
      const check = validatePaymentTransition({
        currentPaymentStatus,
        nextPaymentStatus,
        role: req.admin.role,
      });
      if (!check.ok) return fail(res, check.statusCode, check.error);
      const imageByProductId = await loadProductImageMap([existing], menuItems);

      const historyEntry = {
        field: 'paymentStatus',
        previousStatus: currentPaymentStatus,
        newStatus: nextPaymentStatus,
        updatedBy: {
          id: req.admin.id,
          name: req.admin.name,
          email: req.admin.email,
          role: req.admin.role,
        },
        note: noteResult.value,
        updatedAt: new Date(),
      };

      const updated = await orderModel.findOneAndUpdate(
        { _id: existing._id, 'payment.status': currentPaymentStatus },
        { $set: { 'payment.status': nextPaymentStatus }, $push: { statusHistory: historyEntry } },
        { new: true, runValidators: true },
      ).select('+statusHistory').lean();

      if (!updated) {
        return fail(res, 409, 'Payment status changed concurrently. Refresh and try again.');
      }

      await createAdminNotification({
        category: 'PAYMENT_STATUS',
        title: 'Payment status updated',
        message: `Payment for order ${updated.orderNumber} changed from ${currentPaymentStatus} to ${nextPaymentStatus}.`,
        sourceType: 'ORDER',
        sourceId: String(updated._id),
        eventKey: `PAYMENT_STATUS:${String(updated._id)}:${currentPaymentStatus}:${nextPaymentStatus}`,
      });
      return res.json({ order: serializeAdminOrder(updated, imageByProductId) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
