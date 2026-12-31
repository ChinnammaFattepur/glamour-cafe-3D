import { Router } from 'express';
import { Order } from '../models/Order.js';
import { requireAdmin, requirePermission } from '../middleware/adminAuth.js';

const MAX_PAGE = 1_000_000;
const MAX_LIMIT = 100;
const EMPTY_SUMMARY = Object.freeze({ identifiedCustomers: 0, returningCustomers: 0, identifiedOrders: 0, collectedSpend: 0 });

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function positiveInteger(value, fallback, maximum) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= maximum ? parsed : null;
}

function searchStages(search) {
  if (!search) return [];
  const alternatives = [{ name: { $regex: escapeRegex(search), $options: 'i' } }];
  const digits = search.replace(/\D/g, '');
  if (digits) alternatives.push({ _id: { $regex: escapeRegex(digits) } });
  return [{ $match: { $or: alternatives } }];
}

function customerGroupStages() {
  return [
    { $match: { isIdentifiable: true } },
    { $sort: { createdAt: -1, _id: 1 } },
    { $group: {
      _id: '$customerKey',
      name: { $first: '$customer.name' },
      phone: { $first: '$customer.phone' },
      totalOrders: { $sum: 1 },
      collectedSpend: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $ne: ['$status', 'CANCELLED'] }] }, '$total', 0] } },
      refundedOrderValue: { $sum: { $cond: [{ $eq: ['$payment.status', 'REFUNDED'] }, '$total', 0] } },
      firstOrderAt: { $min: '$createdAt' },
      lastOrderAt: { $max: '$createdAt' },
    } },
  ];
}

function customerProjection() {
  return { $project: { _id: 0, id: '$_id', name: 1, phone: 1, totalOrders: 1, collectedSpend: 1, refundedOrderValue: 1, firstOrderAt: 1, lastOrderAt: 1 } };
}

function customerListPipeline({ search, page, limit }) {
  const filter = searchStages(search);
  const group = customerGroupStages();
  return [
    { $addFields: {
      customerKey: { $regexReplace: { input: { $convert: { input: '$customer.phone', to: 'string', onError: '', onNull: '' } }, regex: '[^0-9]', replacement: '' } },
      'customer.name': { $ifNull: ['$customer.name', ''] },
    } },
    { $addFields: { isIdentifiable: { $regexMatch: { input: '$customerKey', regex: '^\\d{8,15}$' } } } },
    { $facet: {
      identified: [
        ...group,
        { $facet: {
          items: [...filter, { $sort: { lastOrderAt: -1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, customerProjection()],
          total: [...filter, { $count: 'value' }],
          summary: [{ $group: {
            _id: null,
            identifiedCustomers: { $sum: 1 },
            returningCustomers: { $sum: { $cond: [{ $gt: ['$totalOrders', 1] }, 1, 0] } },
            identifiedOrders: { $sum: '$totalOrders' },
            collectedSpend: { $sum: '$collectedSpend' },
          } }, { $project: { _id: 0 } }],
          topCustomers: [{ $sort: { collectedSpend: -1, lastOrderAt: -1, _id: 1 } }, { $limit: 3 }, customerProjection()],
        } },
      ],
      unidentified: [{ $match: { isIdentifiable: false } }, { $count: 'value' }],
    } },
  ];
}

function phonePattern(customerId) {
  const digits = String(customerId ?? '').replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(digits)) return null;
  return new RegExp(`^\\D*${digits.split('').map(escapeRegex).join('\\D*')}\\D*$`);
}

function safeOrder(order) {
  return {
    id: String(order._id),
    orderNumber: order.orderNumber,
    items: (order.items || []).map((item) => ({ name: item.name, quantity: item.quantity, unitPrice: item.unitPrice })),
    total: order.total,
    fulfillment: order.fulfillment,
    status: order.status,
    paymentMethod: order.payment?.method ?? null,
    paymentStatus: order.payment?.status ?? 'DUE',
    createdAt: order.createdAt,
  };
}

export function createAdminCustomersRouter({ OrderModel = Order, authenticate = requireAdmin } = {}) {
  const router = Router();
  router.use(authenticate, requirePermission('customers:read'));

  router.get('/', async (req, res) => {
    const page = positiveInteger(req.query.page, 1, MAX_PAGE);
    const limit = positiveInteger(req.query.limit, 10, MAX_LIMIT);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (!page || !limit || search.length > 100) return res.status(400).json({ message: 'Customer search or pagination parameters are invalid.' });

    try {
      const [result = {}] = await OrderModel.aggregate(customerListPipeline({ search, page, limit }));
      const identified = result.identified?.[0] || {};
      const total = identified.total?.[0]?.value || 0;
      return res.json({
        customers: identified.items || [],
        topCustomers: identified.topCustomers || [],
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
        summary: { ...EMPTY_SUMMARY, ...(identified.summary?.[0] || {}), unidentifiedOrders: result.unidentified?.[0]?.value || 0 },
        availability: { email: false, customerStatus: false, loyaltyMembership: false },
        searchFields: ['name', 'phone'],
      });
    } catch {
      return res.status(500).json({ message: 'Customer data could not be loaded.' });
    }
  });

  router.get('/:customerId/orders', async (req, res) => {
    const page = positiveInteger(req.query.page, 1, MAX_PAGE);
    const limit = positiveInteger(req.query.limit, 10, MAX_LIMIT);
    const phone = phonePattern(req.params.customerId);
    if (!phone || !page || !limit) return res.status(400).json({ message: 'Customer history parameters are invalid.' });

    const filter = { 'customer.phone': phone };
    try {
      const [orders, total, [summary = {}]] = await Promise.all([
        OrderModel.find(filter).sort({ createdAt: -1, _id: 1 }).skip((page - 1) * limit).limit(limit)
          .select('_id orderNumber customer.name customer.phone items.name items.quantity items.unitPrice total fulfillment status payment.method payment.status createdAt').lean(),
        OrderModel.countDocuments(filter),
        OrderModel.aggregate([
          { $match: filter },
          { $sort: { createdAt: -1, _id: 1 } },
          { $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            collectedSpend: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'PAID'] }, { $ne: ['$status', 'CANCELLED'] }] }, '$total', 0] } },
            refundedOrderValue: { $sum: { $cond: [{ $and: [{ $eq: ['$payment.status', 'REFUNDED'] }, { $ne: ['$status', 'CANCELLED'] }] }, '$total', 0] } },
            firstOrderAt: { $min: '$createdAt' },
            lastOrderAt: { $max: '$createdAt' },
            customerName: { $first: '$customer.name' },
            customerPhone: { $first: '$customer.phone' },
          } },
        ]),
      ]);
      if (!total) return res.status(404).json({ message: 'Customer history was not found.' });
      return res.json({
        customer: { id: req.params.customerId, name: summary.customerName || '', phone: summary.customerPhone || '', emailAvailable: false, statusAvailable: false },
        summary: { totalOrders: summary.totalOrders || 0, collectedSpend: summary.collectedSpend || 0, refundedOrderValue: summary.refundedOrderValue || 0, firstOrderAt: summary.firstOrderAt || null, lastOrderAt: summary.lastOrderAt || null },
        orders: orders.map(safeOrder),
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch {
      return res.status(500).json({ message: 'Customer history could not be loaded.' });
    }
  });

  return router;
}

export { customerListPipeline, phonePattern, positiveInteger };
