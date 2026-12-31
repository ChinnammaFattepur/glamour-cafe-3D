import { Router } from 'express';
import mongoose from 'mongoose';
import { InventoryItem } from '../models/InventoryItem.js';
import { InventoryMovement } from '../models/InventoryMovement.js';
import { InventoryRecipe } from '../models/InventoryRecipe.js';
import { Order } from '../models/Order.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';
import { createAdminNotification } from '../services/notificationService.js';
import { KITCHEN_TARGET_STATUSES, transitionOrderStatus } from '../services/orderStatusService.js';
import { parseAdminPagination } from '../utils/adminPagination.js';

const ACTIVE_KITCHEN_STATUSES = ['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY'];
const KITCHEN_STAGES = new Set(['ALL', 'INCOMING', 'PREPARING', 'READY']);
const CHANNEL_FILTERS = new Set(['ALL', 'POS', 'ONLINE']);
const FULFILLMENT_FILTERS = new Set(['ALL', 'PICKUP', 'DELIVERY', 'TAKEAWAY', 'DINE_IN']);
const PRIORITY_VALUES = new Set(['NORMAL', 'HIGH']);

function fail(res, status, message) {
  return res.status(status).json({ message });
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toTimestamp(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function findHistoryTime(history, targetStatuses) {
  if (!Array.isArray(history)) return null;
  for (const entry of history) {
    if ((entry.field || 'status') === 'status' && targetStatuses.has(entry.newStatus)) {
      const ts = toTimestamp(entry.updatedAt);
      if (ts) return ts;
    }
  }
  return null;
}

export function serializeKitchenTicket(doc, referenceNow = new Date()) {
  const raw = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
  const history = Array.isArray(raw.statusHistory) ? raw.statusHistory : [];
  const createdAt = toTimestamp(raw.createdAt) || referenceNow;
  const prepStartedAt = toTimestamp(raw.kitchen?.startedAt) || findHistoryTime(history, new Set(['PREPARING']));
  const readyAt = toTimestamp(raw.kitchen?.readyAt) || findHistoryTime(history, new Set(['READY']));
  const completedAt = toTimestamp(raw.kitchen?.completedAt) || findHistoryTime(history, new Set(['COMPLETED']));

  const endWaitAt = prepStartedAt || readyAt || completedAt || referenceNow;
  const waitElapsedSeconds = Math.max(0, Math.floor((endWaitAt.getTime() - createdAt.getTime()) / 1000));
  const endPrepAt = readyAt || completedAt || referenceNow;
  const prepElapsedSeconds = prepStartedAt
    ? Math.max(0, Math.floor((endPrepAt.getTime() - prepStartedAt.getTime()) / 1000))
    : 0;
  const endTotalAt = completedAt || referenceNow;
  const totalElapsedSeconds = Math.max(0, Math.floor((endTotalAt.getTime() - createdAt.getTime()) / 1000));

  const stage = raw.status === 'PREPARING'
    ? 'PREPARING'
    : raw.status === 'READY'
      ? 'READY'
      : raw.status === 'COMPLETED'
        ? 'COMPLETED'
        : 'INCOMING';

  return {
    id: String(raw._id),
    orderNumber: raw.orderNumber,
    channel: raw.channel === 'POS' ? 'POS' : 'ONLINE',
    fulfillment: raw.fulfillment,
    customerName: raw.customer?.name || 'Guest',
    items: (raw.items || []).map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
    })),
    itemCount: (raw.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
    specialInstructions: raw.specialInstructions || '',
    priority: raw.priority === 'HIGH' ? 'HIGH' : 'NORMAL',
    status: raw.status,
    stage,
    createdAt: createdAt.toISOString(),
    updatedAt: (toTimestamp(raw.updatedAt) || createdAt).toISOString(),
    prepStartedAt: prepStartedAt ? prepStartedAt.toISOString() : null,
    readyAt: readyAt ? readyAt.toISOString() : null,
    completedAt: completedAt ? completedAt.toISOString() : null,
    waitElapsedSeconds,
    prepElapsedSeconds,
    totalElapsedSeconds,
  };
}

export function sortKitchenTickets(tickets) {
  return [...tickets].sort((a, b) => {
    const aHigh = a.priority === 'HIGH' ? 0 : 1;
    const bHigh = b.priority === 'HIGH' ? 0 : 1;
    if (aHigh !== bHigh) return aHigh - bHigh;
    const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return String(a.id).localeCompare(String(b.id));
  });
}

async function runQuery(query) {
  let current = query;
  if (typeof current?.select === 'function') current = current.select('+statusHistory');
  if (typeof current?.lean === 'function') current = current.lean();
  return current;
}

export function createAdminKitchenRouter({
  allowedOrigins = ['http://localhost:5173'],
  authenticate = requireAdmin,
  orderModel = Order,
  inventoryItems = InventoryItem,
  inventoryRecipes = InventoryRecipe,
  inventoryMovements = InventoryMovement,
  notifyOrderStatus = createAdminNotification,
  startSession = () => mongoose.startSession(),
  now = () => new Date(),
} = {}) {
  const router = Router();
  const csrf = requireAdminCsrf(allowedOrigins);
  const readKitchen = requirePermission('kitchen:read');
  const updateKitchenStatus = requirePermission('kitchen:status');
  const manageKitchenPriority = requirePermission('kitchen:priority');
  const readKitchenHistory = requirePermission('kitchen:history');

  router.use(authenticate);

  router.get('/queue', readKitchen, async (req, res, next) => {
    const stageFilter = String(req.query.stage || 'ALL').toUpperCase();
    const channelFilter = String(req.query.channel || 'ALL').toUpperCase();
    const fulfillmentFilter = String(req.query.fulfillment || 'ALL').toUpperCase();
    const priorityFilter = String(req.query.priority || 'ALL').toUpperCase();

    if (!KITCHEN_STAGES.has(stageFilter)) return fail(res, 400, 'Kitchen stage filter is invalid.');
    if (!CHANNEL_FILTERS.has(channelFilter)) return fail(res, 400, 'Kitchen channel filter is invalid.');
    if (!FULFILLMENT_FILTERS.has(fulfillmentFilter)) return fail(res, 400, 'Kitchen fulfillment filter is invalid.');
    if (priorityFilter !== 'ALL' && !PRIORITY_VALUES.has(priorityFilter)) {
      return fail(res, 400, 'Kitchen priority filter is invalid.');
    }

    const filter = { status: { $in: ACTIVE_KITCHEN_STATUSES } };
    if (channelFilter === 'POS') filter.channel = 'POS';
    else if (channelFilter === 'ONLINE') filter.channel = { $in: ['ONLINE', null] };
    if (fulfillmentFilter !== 'ALL') filter.fulfillment = fulfillmentFilter;

    try {
      const currentTime = now();
      const rawOrders = await runQuery(
        orderModel.find(filter).sort({ createdAt: 1, _id: 1 }).limit(150),
      );
      const serialized = sortKitchenTickets((rawOrders || []).map((doc) => serializeKitchenTicket(doc, currentTime)));

      const counts = {
        all: serialized.length,
        incoming: serialized.filter((t) => t.stage === 'INCOMING').length,
        received: serialized.filter((t) => t.status === 'RECEIVED').length,
        confirmed: serialized.filter((t) => t.status === 'CONFIRMED' || t.status === 'ACCEPTED').length,
        preparing: serialized.filter((t) => t.stage === 'PREPARING').length,
        ready: serialized.filter((t) => t.stage === 'READY').length,
        highPriority: serialized.filter((t) => t.priority === 'HIGH').length,
      };

      const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80).toLowerCase() : '';
      const orderSearch = search.replace(/^#+/, '').trim();
      const tickets = serialized.filter((ticket) => {
        if (stageFilter !== 'ALL' && ticket.stage !== stageFilter) return false;
        if (priorityFilter !== 'ALL' && ticket.priority !== priorityFilter) return false;
        if (search) {
          const matchesOrder = ticket.orderNumber?.toLowerCase().includes(orderSearch || search);
          const matchesItem = (ticket.items || []).some((item) => item.name?.toLowerCase().includes(search));
          const matchesCustomer = req.admin.role !== 'KITCHEN' && ticket.customerName?.toLowerCase().includes(search);
          if (!matchesOrder && !matchesItem && !matchesCustomer) return false;
        }
        return true;
      });

      return res.json({
        tickets,
        counts,
        serverTime: currentTime.toISOString(),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/history', readKitchenHistory, async (req, res, next) => {
    const pagination = parseAdminPagination(req.query, { defaultLimit: 12, maxLimit: 50 });
    if (!pagination) return fail(res, 400, 'Page or limit is invalid.');
    const channelFilter = String(req.query.channel || 'ALL').toUpperCase();
    if (!CHANNEL_FILTERS.has(channelFilter)) return fail(res, 400, 'Kitchen channel filter is invalid.');

    const filter = { status: 'COMPLETED' };
    if (channelFilter === 'POS') filter.channel = 'POS';
    else if (channelFilter === 'ONLINE') filter.channel = { $in: ['ONLINE', null] };

    if (req.query.search) {
      const search = String(req.query.search).trim().slice(0, 80);
      if (search) {
        const pattern = { $regex: escapeRegex(search), $options: 'i' };
        const orderNumberSearch = search.replace(/^#+/, '').trim();
        const orderNumberPattern = orderNumberSearch
          ? { $regex: escapeRegex(orderNumberSearch), $options: 'i' }
          : pattern;
        filter.$or = [{ orderNumber: orderNumberPattern }, { 'customer.name': pattern }, { 'items.name': pattern }];
      }
    }

    try {
      const currentTime = now();
      const [docs, total] = await Promise.all([
        runQuery(
          orderModel.find(filter)
            .sort({ 'kitchen.completedAt': -1, updatedAt: -1, createdAt: -1, _id: 1 })
            .skip(pagination.skip)
            .limit(pagination.limit),
        ),
        orderModel.countDocuments(filter),
      ]);

      return res.json({
        orders: (docs || []).map((doc) => serializeKitchenTicket(doc, currentTime)),
        pagination: {
          page: pagination.page,
          limit: pagination.limit,
          total,
          pages: Math.max(1, Math.ceil(total / pagination.limit)),
        },
        serverTime: currentTime.toISOString(),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/orders/:id/status', csrf, updateKitchenStatus, async (req, res, next) => {
    const nextStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : '';
    if (nextStatus === 'CANCELLED') {
      return fail(res, 403, 'Orders cannot be cancelled from Kitchen Display. Use Orders Management.');
    }
    if (!KITCHEN_TARGET_STATUSES.includes(nextStatus)) {
      return fail(res, 400, 'Choose a valid kitchen status (CONFIRMED, PREPARING, READY, or COMPLETED).');
    }

    try {
      const currentTime = now();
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
        allowCancel: false,
        now: () => currentTime,
      });
      if (!outcome.ok) return fail(res, outcome.statusCode, outcome.error);
      return res.json({ ticket: serializeKitchenTicket(outcome.order, currentTime) });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/orders/:id/priority', csrf, manageKitchenPriority, async (req, res, next) => {
    const nextPriority = typeof req.body?.priority === 'string' ? req.body.priority.trim().toUpperCase() : '';
    if (!PRIORITY_VALUES.has(nextPriority)) {
      return fail(res, 400, 'Priority must be NORMAL or HIGH.');
    }

    try {
      const currentTime = now();
      const existing = await runQuery(orderModel.findById(req.params.id));
      if (!existing) return fail(res, 404, 'Order not found.');
      if (!ACTIVE_KITCHEN_STATUSES.includes(existing.status)) {
        return fail(res, 409, 'Only active kitchen orders can change priority.');
      }
      const currentPriority = existing.priority === 'HIGH' ? 'HIGH' : 'NORMAL';
      if (currentPriority === nextPriority) {
        return res.json({ ticket: serializeKitchenTicket(existing, currentTime) });
      }

      const historyEntry = {
        field: 'priority',
        previousStatus: currentPriority,
        newStatus: nextPriority,
        updatedBy: {
          id: req.admin.id,
          name: req.admin.name,
          email: req.admin.email,
          role: req.admin.role,
        },
        note: '',
        updatedAt: currentTime,
      };

      const updated = await runQuery(
        orderModel.findOneAndUpdate(
          { _id: existing._id, status: { $in: ACTIVE_KITCHEN_STATUSES } },
          { $set: { priority: nextPriority }, $push: { statusHistory: historyEntry } },
          { new: true, runValidators: true },
        ),
      );
      if (!updated) {
        return fail(res, 409, 'Order state changed concurrently. Refresh and try again.');
      }
      return res.json({ ticket: serializeKitchenTicket(updated, currentTime) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
