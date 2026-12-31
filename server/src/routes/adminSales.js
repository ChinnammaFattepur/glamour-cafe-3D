import { Router } from 'express';
import { Order } from '../models/Order.js';
import { requireAdmin, requirePermission } from '../middleware/adminAuth.js';

const MAX_PAGE = 1_000_000;
const MAX_LIMIT = 100;
const DAY_MS = 86_400_000;

function intParam(value, fallback, max) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 && number <= max ? number : null;
}

function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function salesDateRange(query, now = new Date()) {
  const period = query.period || '30d';
  let from;
  let to;
  if (period === 'custom') {
    from = dateValue(query.from);
    to = dateValue(query.to);
    if (!from || !to || from > to || (to - from) / DAY_MS > 365) return { error: 'Choose a valid date range of 366 days or fewer.' };
  } else if (period === '7d' || period === '30d') {
    to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    from = new Date(to.getTime() - (period === '7d' ? 6 : 29) * DAY_MS);
  } else if (period === 'year') {
    from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  } else return { error: 'The requested sales period is invalid.' };
  return { period, from, to, endExclusive: new Date(to.getTime() + DAY_MS), fromKey: from.toISOString().slice(0, 10), toKey: to.toISOString().slice(0, 10) };
}

function baseMatch(range) { return { createdAt: { $gte: range.from, $lt: range.endExclusive } }; }
function notCancelled() { return { status: { $ne: 'CANCELLED' } }; }
function paidCollected() { return { $and: [notCancelled(), { 'payment.status': 'PAID' }] }; }
function moneySum(condition) { return { $sum: { $cond: [condition, '$total', 0] } }; }

export function salesPipeline(range) {
  const match = baseMatch(range);
  const nonCancelled = notCancelled();
  const paid = paidCollected();
  const trendFormat = range.period === 'year' ? '%Y-%m' : '%Y-%m-%d';
  return [
    { $match: match },
    { $facet: {
      summary: [{ $group: { _id: null,
        orderCount: { $sum: 1 },
        cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
        nonCancelledOrders: { $sum: { $cond: [nonCancelled, 1, 0] } },
        orderValue: moneySum(nonCancelled),
        collectedRevenue: moneySum(paid),
        unpaidOrderValue: moneySum({ $and: [nonCancelled, { $eq: ['$payment.status', 'DUE'] }] }),
        refundedOrderValue: moneySum({ $and: [nonCancelled, { $eq: ['$payment.status', 'REFUNDED'] }] }),
      } }, { $project: { _id: 0 } }],
      trend: [{ $match: nonCancelled }, { $group: { _id: { $dateToString: { format: trendFormat, date: '$createdAt', timezone: 'UTC' } }, orderValue: moneySum({ $literal: true }), collectedRevenue: moneySum({ $eq: ['$payment.status', 'PAID'] }), orderCount: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      payments: [{ $match: paid }, { $group: { _id: '$payment.method', amount: { $sum: '$total' }, orders: { $sum: 1 } } }, { $sort: { amount: -1, _id: 1 } }],
      topItems: [{ $match: paid }, { $unwind: '$items' }, { $group: { _id: '$items.productId', name: { $first: '$items.name' }, quantity: { $sum: '$items.quantity' }, collectedValue: { $sum: { $multiply: ['$items.quantity', '$items.unitPrice'] } } } }, { $sort: { quantity: -1, _id: 1 } }, { $limit: 5 }],
      rows: [{ $sort: { createdAt: -1, _id: 1 } }, { $skip: (range.page - 1) * range.limit }, { $limit: range.limit }, { $project: { _id: 1, orderNumber: 1, 'customer.name': 1, total: 1, status: 1, fulfillment: 1, 'payment.method': 1, 'payment.status': 1, items: { $map: { input: '$items', as: 'item', in: { name: '$$item.name', quantity: '$$item.quantity' } } }, createdAt: 1 } }],
      rowCount: [{ $count: 'value' }],
    } },
  ];
}

export function createAdminSalesRouter({ OrderModel = Order, authenticate = requireAdmin, now = () => new Date() } = {}) {
  const router = Router();
  router.use(authenticate, requirePermission('reports:read'));
  router.get('/', async (req, res) => {
    const range = salesDateRange(req.query, now());
    const page = intParam(req.query.page, 1, MAX_PAGE);
    const limit = intParam(req.query.limit, 10, MAX_LIMIT);
    if (range.error || !page || !limit) return res.status(400).json({ message: range.error || 'Sales pagination parameters are invalid.' });
    range.page = page;
    range.limit = limit;
    try {
      const [result = {}] = await OrderModel.aggregate(salesPipeline(range));
      const summary = result.summary?.[0] || {};
      const orders = summary.nonCancelledOrders || 0;
      return res.json({
        range: { period: range.period, from: range.fromKey, to: range.toKey, timeZone: 'UTC' },
        summary: { orderCount: summary.orderCount || 0, nonCancelledOrders: orders, cancelledOrders: summary.cancelledOrders || 0, orderValue: summary.orderValue || 0, collectedRevenue: summary.collectedRevenue || 0, averageOrderValue: orders ? (summary.orderValue || 0) / orders : 0, unpaidOrderValue: summary.unpaidOrderValue || 0, refundedOrderValue: summary.refundedOrderValue || 0, customerCount: null },
        trend: result.trend || [],
        paymentMethods: (result.payments || []).map((row) => ({ method: row._id, amount: row.amount, orders: row.orders })),
        topItems: (result.topItems || []).map((row) => ({ productId: row._id, name: row.name, quantity: row.quantity, collectedValue: row.collectedValue })),
        orders: result.rows || [],
        pagination: { page, limit, total: result.rowCount?.[0]?.value || 0, pages: Math.max(1, Math.ceil((result.rowCount?.[0]?.value || 0) / limit)) },
        metricNotes: { collectedRevenue: 'Based on orders currently marked PAID, excluding cancelled orders.', orderValue: 'Value of non-cancelled orders, including unpaid and refunded orders.', refunds: 'Fully refunded orders are reported separately; partial refund amounts are not represented by the stored order model.', customerCount: 'Unavailable because orders do not contain a stable customer account identity.' },
      });
    } catch {
      return res.status(500).json({ message: 'Sales data could not be loaded.' });
    }
  });
  return router;
}
