import { Router } from 'express';
import { Order } from '../models/Order.js';
import { requireAdmin, requirePermission } from '../middleware/adminAuth.js';
import { safeErrorDetails } from '../utils/safeErrorDetails.js';

const RANGE_NAMES = new Set(['today', 'yesterday', 'last7', 'last30', 'thisMonth', 'previousMonth', 'custom']);
const PENDING = ['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY'];
const formatterCache = new Map();

function dateParts(date, timeZone) {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatterCache.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return date.toISOString().slice(0, 10) === value ? value : null;
}

function shiftDateKey(key, days) {
  const date = new Date(`${key}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateKeyToInstant(key, timeZone) {
  const [year, month, day] = key.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  let instant = target;
  for (let i = 0; i < 4; i += 1) {
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
    const actualWallTime = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const delta = target - actualWallTime;
    if (delta === 0) break;
    instant += delta;
  }
  return new Date(instant);
}

function rangeFromKeys(startKey, endKey, timeZone, range) {
  return {
    startKey,
    endKey,
    start: dateKeyToInstant(startKey, timeZone),
    endExclusive: dateKeyToInstant(shiftDateKey(endKey, 1), timeZone),
    range,
  };
}

export function dashboardDateRange({ range = 'today', from, to } = {}, now = new Date(), timeZone = process.env.BUSINESS_TIMEZONE || 'Asia/Kolkata') {
  if (!RANGE_NAMES.has(range)) return { error: 'Choose a supported dashboard date range.' };
  try { new Intl.DateTimeFormat('en', { timeZone }); }
  catch { return { error: 'The configured business timezone is invalid.' }; }

  const today = dateParts(now, timeZone);
  let startKey;
  let endKey;
  if (range === 'custom') {
    startKey = parseDateKey(from);
    endKey = parseDateKey(to);
    if (!startKey || !endKey || startKey > endKey) return { error: 'Choose valid custom start and end dates.' };
  } else if (range === 'today') startKey = endKey = today;
  else if (range === 'yesterday') startKey = endKey = shiftDateKey(today, -1);
  else if (range === 'last7') { startKey = shiftDateKey(today, -6); endKey = today; }
  else if (range === 'last30') { startKey = shiftDateKey(today, -29); endKey = today; }
  else if (range === 'thisMonth') { startKey = `${today.slice(0, 7)}-01`; endKey = today; }
  else {
    const [year, month] = today.split('-').map(Number);
    const firstThisMonth = `${today.slice(0, 7)}-01`;
    endKey = shiftDateKey(firstThisMonth, -1);
    const firstPreviousMonthDate = new Date(Date.UTC(year, month - 2, 1));
    startKey = firstPreviousMonthDate.toISOString().slice(0, 10);
  }

  const dayCount = Math.round((new Date(`${endKey}T00:00:00Z`) - new Date(`${startKey}T00:00:00Z`)) / 86400000) + 1;
  if (dayCount > 366) return { error: 'Dashboard date range cannot exceed 366 days.' };
  const current = rangeFromKeys(startKey, endKey, timeZone, range);
  const previousEnd = shiftDateKey(startKey, -1);
  let previousStart = shiftDateKey(previousEnd, -(dayCount - 1));
  if (range === 'previousMonth') {
    const [year, month] = startKey.split('-').map(Number);
    previousStart = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  }
  const previous = rangeFromKeys(previousStart, previousEnd, timeZone, 'comparison');
  return { current, previous, timeZone, dayCount };
}

const emptySummary = () => ({ totalOrders: 0, orderValue: 0, collectedRevenue: 0, pendingOrders: 0, completedOrders: 0, cancelledOrders: 0, refundedOrders: 0, refundedOrderValue: 0, paidCancelledOrderValue: 0, paidOrders: 0 });
const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

function summaryPipeline(match, withStatuses = false) {
  return [
    { $match: match },
    { $group: {
      _id: null,
      totalOrders: { $sum: 1 },
      orderValue: { $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, '$total', 0] } },
      collectedRevenue: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $ne: ['$status', 'CANCELLED'] }] }, '$total', 0] } },
      pendingOrders: { $sum: { $cond: [{ $in: ['$status', PENDING] }, 1, 0] } },
      completedOrders: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
      cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
      refundedOrders: { $sum: { $cond: [{ $eq: ['$payment.status', 'REFUNDED'] }, 1, 0] } },
      refundedOrderValue: { $sum: { $cond: [{ $eq: ['$payment.status', 'REFUNDED'] }, '$total', 0] } },
      paidCancelledOrderValue: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $eq: ['$status', 'CANCELLED'] }] }, '$total', 0] } },
      paidOrders: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $ne: ['$status', 'CANCELLED'] }] }, 1, 0] } },
    } },
    ...(withStatuses ? [{ $project: { _id: 0 } }] : []),
  ];
}

export function createAdminDashboardRouter({ OrderModel = Order, authenticate = requireAdmin, timeZone = process.env.BUSINESS_TIMEZONE || 'Asia/Kolkata', log = console.error } = {}) {
  const router = Router();
  router.use(authenticate, requirePermission('dashboard:read'));
  router.get('/summary', async (req, res) => {
    const range = dashboardDateRange(req.query, new Date(), timeZone);
    if (range.error) return res.status(400).json({ error: range.error });
    const requestedLimit = Number(req.query.limit || 8);
    if (!Number.isInteger(requestedLimit) || requestedLimit < 5 || requestedLimit > 20) return res.status(400).json({ error: 'Recent order limit must be between 5 and 20.' });
    const { current, previous, dayCount } = range;
    const currentMatch = { createdAt: { $gte: current.start, $lt: current.endExclusive } };
    const previousMatch = { createdAt: { $gte: previous.start, $lt: previous.endExclusive } };
    const paidMatch = { ...currentMatch, 'payment.status': 'PAID', status: { $ne: 'CANCELLED' } };
    const groupFormat = dayCount > 62 ? '%Y-%m' : '%Y-%m-%d';

    try {
      const [facets = {}] = await OrderModel.aggregate([
        { $match: { createdAt: { $gte: previous.start, $lt: current.endExclusive } } },
        { $facet: {
          summary: summaryPipeline(currentMatch, true),
          comparison: summaryPipeline(previousMatch, true),
          statuses: [{ $match: currentMatch }, { $group: { _id: '$status', count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
          channels: [{ $match: currentMatch }, { $group: { _id: { $ifNull: ['$channel', 'ONLINE'] }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
          fulfillment: [{ $match: currentMatch }, { $group: { _id: '$fulfillment', count: { $sum: 1 }, orderValue: { $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, '$total', 0] } }, collectedRevenue: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $ne: ['$status', 'CANCELLED'] }] }, '$total', 0] } } } }, { $sort: { _id: 1 } }],
          payments: [{ $match: paidMatch }, { $group: { _id: '$payment.method', count: { $sum: 1 }, collectedRevenue: { $sum: '$total' } } }, { $sort: { _id: 1 } }],
          trend: [{ $match: currentMatch }, { $group: { _id: { $dateToString: { format: groupFormat, date: '$createdAt', timezone: timeZone } }, orderValue: { $sum: { $cond: [{ $ne: ['$status', 'CANCELLED'] }, '$total', 0] } }, collectedRevenue: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $ne: ['$status', 'CANCELLED'] }] }, '$total', 0] } }, orders: { $sum: 1 } } }, { $sort: { _id: 1 } }],
          topProducts: [{ $match: paidMatch }, { $unwind: '$items' }, { $group: { _id: { productId: '$items.productId', name: '$items.name' }, units: { $sum: '$items.quantity' }, sales: { $sum: { $multiply: ['$items.unitPrice', '$items.quantity'] } } } }, { $sort: { units: -1, sales: -1 } }, { $limit: 5 }, { $lookup: { from: 'menu', localField: '_id.productId', foreignField: '_id', as: 'product' } }, { $set: { image: { $arrayElemAt: ['$product.image', 0] } } }, { $project: { _id: 0, productId: '$_id.productId', name: '$_id.name', units: 1, sales: 1, image: 1 } }],
          categories: [{ $match: paidMatch }, { $unwind: '$items' }, { $lookup: { from: 'menu', localField: 'items.productId', foreignField: '_id', as: 'product' } }, { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } }, { $lookup: { from: 'menu_categories', localField: 'product.categoryId', foreignField: '_id', as: 'category' } }, { $unwind: { path: '$category', preserveNullAndEmptyArrays: true } }, { $group: { _id: { $ifNull: ['$category.name', 'Uncategorized'] }, units: { $sum: '$items.quantity' }, sales: { $sum: { $multiply: ['$items.unitPrice', '$items.quantity'] } } } }, { $sort: { sales: -1 } }],
        } },
      ]);

      const recentOrders = await OrderModel.find(currentMatch).sort({ createdAt: -1 }).limit(requestedLimit).select('orderNumber customer.name fulfillment items.name total payment.method payment.status status createdAt').lean();
      const summary = { ...emptySummary(), ...(facets.summary?.[0] || {}) };
      const comparison = { ...emptySummary(), ...(facets.comparison?.[0] || {}) };
      const bucketByKey = new Map((facets.trend || []).map((row) => [row._id, row]));
      const trend = [];
      if (dayCount > 62) {
        const firstMonth = current.startKey.slice(0, 7);
        const lastMonth = current.endKey.slice(0, 7);
        for (let cursor = firstMonth; cursor <= lastMonth;) {
          const row = bucketByKey.get(cursor) || {};
          trend.push({ date: cursor, orders: row.orders || 0, orderValue: roundMoney(row.orderValue), collectedRevenue: roundMoney(row.collectedRevenue) });
          const [year, month] = cursor.split('-').map(Number);
          cursor = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
        }
      } else {
        for (let cursor = current.startKey; cursor <= current.endKey; cursor = shiftDateKey(cursor, 1)) {
          const row = bucketByKey.get(cursor) || {};
          trend.push({ date: cursor, orders: row.orders || 0, orderValue: roundMoney(row.orderValue), collectedRevenue: roundMoney(row.collectedRevenue) });
        }
      }
      const currency = 'INR';
      return res.json({
        range: { name: current.range, from: current.startKey, to: current.endKey, timeZone, comparisonFrom: previous.startKey, comparisonTo: previous.endKey },
        summary: { ...summary, orderValue: roundMoney(summary.orderValue), collectedRevenue: roundMoney(summary.collectedRevenue), refundedOrderValue: roundMoney(summary.refundedOrderValue), paidCancelledOrderValue: roundMoney(summary.paidCancelledOrderValue), averageOrderValue: summary.totalOrders - summary.cancelledOrders > 0 ? roundMoney(summary.orderValue / (summary.totalOrders - summary.cancelledOrders)) : 0, currency },
        comparison: { ...comparison, orderValue: roundMoney(comparison.orderValue), collectedRevenue: roundMoney(comparison.collectedRevenue), currency },
        statuses: facets.statuses || [], fulfillment: facets.fulfillment || [], payments: facets.payments || [], trend,
        topProducts: (facets.topProducts || []).map((product) => ({ ...product, sales: roundMoney(product.sales) })),
        categories: (facets.categories || []).map((category) => ({ name: category._id, units: category.units, sales: roundMoney(category.sales) })),
        channels: (facets.channels || []).map((channel) => ({ name: channel._id, count: channel.count })),
        recentOrders: recentOrders.map((order) => ({ ...order, orderValue: order.total, firstItem: order.items?.[0]?.name || '', itemCount: order.items?.length || 0 })),
        availability: { channelAnalytics: true, customerAnalytics: false, inventoryAnalytics: false, partialRefunds: false, categoryAttribution: 'current-menu-category' },
        notes: ['Collected revenue includes PAID, non-cancelled orders only. DUE orders are excluded.', 'Refund status is tracked only as a full-order REFUNDED state; partial refund amounts are not stored.', 'Customer and inventory analytics are unavailable in the current data model.', 'Category attribution uses the current product category because order items do not snapshot category.'],
      });
    } catch (error) {
      log('Admin dashboard summary failed.', safeErrorDetails(error));
      return res.status(500).json({ error: 'Dashboard data could not be loaded.' });
    }
  });
  return router;
}
