import { Router } from 'express';
import { CashierSession } from '../models/CashierSession.js';
import { InventoryItem } from '../models/InventoryItem.js';
import { InventoryMovement } from '../models/InventoryMovement.js';
import { InventoryRecipe } from '../models/InventoryRecipe.js';
import { MenuCategory } from '../models/MenuCategory.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { PaymentLedgerEntry } from '../models/PaymentLedgerEntry.js';
import { parseAdminPagination } from '../utils/adminPagination.js';
import { permissionsForRole } from '../auth/rolePermissions.js';
import { requireAdmin } from '../middleware/adminAuth.js';

const periods = new Set(['today', '7d', 'month', '30d', 'year', 'custom']);
const reportTypes = new Set(['sales', 'orders', 'payments', 'customers', 'inventory', 'menu-performance']);
const PENDING_STATUSES = ['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY'];
const formatterCache = new Map();

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;
const minorToMajor = (minor) => roundMoney((Number(minor) || 0) / 100);
const orderAmountExpr = () => ({ $ifNull: [{ $divide: ['$pricing.grandTotalMinor', 100] }, '$total'] });
const itemAmountExpr = () => ({ $ifNull: [{ $divide: ['$items.lineTotalMinor', 100] }, { $multiply: ['$items.unitPrice', '$items.quantity'] }] });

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
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function shiftDateKey(key, days) {
  const date = new Date(`${key}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateKeyToInstant(key, timeZone) {
  if (timeZone === 'UTC') return new Date(`${key}T00:00:00.000Z`);
  const [year, month, day] = key.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  let instant = target;
  for (let i = 0; i < 4; i += 1) {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
    const actualWallTime = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const delta = target - actualWallTime;
    if (delta === 0) break;
    instant += delta;
  }
  return new Date(instant);
}

export function reportDateRange({ period = '30d', from, to } = {}, now = new Date(), timeZone = 'UTC') {
  if (!periods.has(period)) return { error: 'Choose a supported report period.' };
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    return { error: 'The configured business timezone is invalid.' };
  }

  const today = dateParts(now, timeZone);
  let startKey;
  let endKey;

  if (period === 'custom' || (from !== undefined && to !== undefined)) {
    startKey = parseDateKey(from);
    endKey = parseDateKey(to);
    if (!startKey || !endKey) return { error: 'Report date range is invalid.' };
  } else {
    endKey = to ? parseDateKey(to) : today;
    if (!endKey) return { error: 'Report date range is invalid.' };
    if (from) {
      startKey = parseDateKey(from);
      if (!startKey) return { error: 'Report date range is invalid.' };
    } else if (period === 'today') {
      startKey = endKey;
    } else if (period === '7d') {
      startKey = shiftDateKey(endKey, -6);
    } else if (period === 'month') {
      startKey = `${endKey.slice(0, 7)}-01`;
    } else if (period === '30d') {
      startKey = shiftDateKey(endKey, -29);
    } else {
      startKey = `${endKey.slice(0, 4)}-01-01`;
    }
  }

  const start = dateKeyToInstant(startKey, timeZone);
  const endExclusive = dateKeyToInstant(shiftDateKey(endKey, 1), timeZone);
  const end = new Date(endExclusive.getTime() - 1);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return { error: 'Report date range is invalid.' };
  }

  const dayCount = Math.round((new Date(`${endKey}T00:00:00Z`) - new Date(`${startKey}T00:00:00Z`)) / 86400000) + 1;
  if (dayCount > 366 || end.getTime() - start.getTime() > 366 * 24 * 60 * 60 * 1000) {
    return { error: 'Report date range cannot exceed one year.' };
  }
  return { start, end, endExclusive, startKey, endKey, dayCount, timeZone, period };
}

async function runQuery(query) {
  let current = query;
  if (typeof current?.lean === 'function') current = current.lean();
  return current;
}

function stockStatusOf(item) {
  if ((item.quantityOnHand || 0) === 0) return 'OUT_OF_STOCK';
  if ((item.quantityOnHand || 0) <= (item.minimumQuantity || 0)) return 'LOW_STOCK';
  return 'IN_STOCK';
}

function buildTrendSeries(trendRows, { startKey, endKey, dayCount, period }) {
  const monthly = period === 'year' || dayCount > 62;
  const byBucket = new Map((trendRows || []).map((row) => [row._id, row]));
  const series = [];
  if (monthly) {
    let cursor = startKey.slice(0, 7);
    const last = endKey.slice(0, 7);
    while (cursor <= last) {
      const row = byBucket.get(cursor) || {};
      series.push({
        date: cursor,
        revenue: roundMoney(row.collectedRevenue),
        collectedRevenue: roundMoney(row.collectedRevenue),
        grossOrderValue: roundMoney(row.grossOrderValue),
        orders: row.orders || 0,
        cancelledOrders: row.cancelledOrders || 0,
      });
      const [year, month] = cursor.split('-').map(Number);
      cursor = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    }
    return series;
  }
  for (let cursor = startKey; cursor <= endKey; cursor = shiftDateKey(cursor, 1)) {
    const row = byBucket.get(cursor) || {};
    series.push({
      date: cursor,
      revenue: roundMoney(row.collectedRevenue),
      collectedRevenue: roundMoney(row.collectedRevenue),
      grossOrderValue: roundMoney(row.grossOrderValue),
      orders: row.orders || 0,
      cancelledOrders: row.cancelledOrders || 0,
    });
  }
  return series;
}

export function createAdminReportsRouter({
  inventoryItems = InventoryItem,
  inventoryMovements = InventoryMovement,
  inventoryRecipes = InventoryRecipe,
  paymentEntries = PaymentLedgerEntry,
  cashierSessions = CashierSession,
  authenticate = requireAdmin,
  orderModel = Order,
  menuItems = MenuItem,
  menuCategories = MenuCategory,
  timeZone = process.env.BUSINESS_TIMEZONE || 'Asia/Kolkata',
  now = () => new Date(),
} = {}) {
  const router = Router();
  router.use(authenticate);

  router.get('/summary', async (req, res, next) => {
    const type = String(req.query.type || 'sales');
    if (!reportTypes.has(type)) return res.status(400).json({ message: 'Report type is invalid.' });
    const permissions = req.admin?.permissions || permissionsForRole(req.admin?.role);
    const canReadReport = permissions.includes('*') || permissions.includes('reports:read');
    const canReadInventory = permissions.includes('*') || permissions.includes('reports:inventory');
    if (!(type === 'inventory' ? canReadReport || canReadInventory : canReadReport)) {
      return res.status(403).json({ code: 'FORBIDDEN', message: 'You do not have permission to access this resource.' });
    }
    const range = reportDateRange(req.query, now(), timeZone);
    if (range.error) return res.status(400).json({ message: range.error });
    const { start, end, endExclusive, startKey, endKey, dayCount, period } = range;
    const pagination = parseAdminPagination(req.query, { defaultLimit: 25, maxLimit: 100 });
    if (!pagination) return res.status(400).json({ message: 'Page or limit is invalid.' });
    const { page, limit, skip } = pagination;

    const allMatch = { createdAt: { $gte: start, $lt: endExclusive } };
    const nonCancelledExpr = { $ne: ['$status', 'CANCELLED'] };
    const paidNonCancelledExpr = { $and: [nonCancelledExpr, { $eq: ['$payment.status', 'PAID'] }] };
    const dueNonCancelledExpr = { $and: [nonCancelledExpr, { $eq: ['$payment.status', 'DUE'] }] };
    const refundedExpr = { $eq: ['$payment.status', 'REFUNDED'] };
    const amtExpr = orderAmountExpr();
    const lineAmtExpr = itemAmountExpr();
    const groupFormat = period === 'year' || dayCount > 62 ? '%Y-%m' : '%Y-%m-%d';

    const canQueryLedger = (paymentEntries !== PaymentLedgerEntry || orderModel === Order) && typeof paymentEntries?.aggregate === 'function';
    const canQuerySessions = (cashierSessions !== CashierSession || orderModel === Order) && typeof cashierSessions?.find === 'function';
    const canQueryMovements = (inventoryMovements !== InventoryMovement || orderModel === Order) && typeof inventoryMovements?.aggregate === 'function';
    const canQueryRecipes = (inventoryRecipes !== InventoryRecipe || orderModel === Order) && typeof inventoryRecipes?.countDocuments === 'function';

    try {
      const [
        summaryRows,
        trendRows,
        categoryRows,
        productRows,
        fulfillmentRows,
        channelRows,
        orderMethodRows,
        duplicateOrderRows,
        orders,
        totalAllOrders,
        menuCount,
        categoryCount,
        inventoryCounts,
        inventoryList,
        movementResult,
        recipeCount,
        ledgerResult,
        sessionList,
      ] = await Promise.all([
        orderModel.aggregate([
          { $match: allMatch },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              nonCancelledOrders: { $sum: { $cond: [nonCancelledExpr, 1, 0] } },
              completedOrders: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
              pendingOrders: { $sum: { $cond: [{ $in: ['$status', PENDING_STATUSES] }, 1, 0] } },
              cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
              paidOrders: { $sum: { $cond: [paidNonCancelledExpr, 1, 0] } },
              dueOrders: { $sum: { $cond: [dueNonCancelledExpr, 1, 0] } },
              refundedOrders: { $sum: { $cond: [refundedExpr, 1, 0] } },
              grossOrderValue: { $sum: { $cond: [nonCancelledExpr, amtExpr, 0] } },
              collectedRevenue: { $sum: { $cond: [paidNonCancelledExpr, amtExpr, 0] } },
              outstandingDue: { $sum: { $cond: [dueNonCancelledExpr, amtExpr, 0] } },
              refundedAmount: { $sum: { $cond: [refundedExpr, amtExpr, 0] } },
              cancelledOrderValue: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, amtExpr, 0] } },
              paidCancelledCount: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'CANCELLED'] }, { $eq: ['$payment.status', 'PAID'] }] }, 1, 0] } },
              paidCancelledAmount: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'CANCELLED'] }, { $eq: ['$payment.status', 'PAID'] }] }, amtExpr, 0] } },
              posPaidOrderValue: { $sum: { $cond: [{ $and: [paidNonCancelledExpr, { $eq: [{ $ifNull: ['$channel', 'ONLINE'] }, 'POS'] }] }, amtExpr, 0] } },
              onlinePaidOrderValue: { $sum: { $cond: [{ $and: [paidNonCancelledExpr, { $ne: [{ $ifNull: ['$channel', 'ONLINE'] }, 'POS'] }] }, amtExpr, 0] } },
            },
          },
        ]),
        orderModel.aggregate([
          { $match: allMatch },
          {
            $group: {
              _id: { $dateToString: { format: groupFormat, date: '$createdAt', timezone: timeZone } },
              orders: { $sum: 1 },
              cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
              grossOrderValue: { $sum: { $cond: [nonCancelledExpr, amtExpr, 0] } },
              collectedRevenue: { $sum: { $cond: [paidNonCancelledExpr, amtExpr, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        orderModel.aggregate([
          { $match: { ...allMatch, status: { $ne: 'CANCELLED' } } },
          { $unwind: '$items' },
          { $lookup: { from: 'menu', localField: 'items.productId', foreignField: '_id', as: 'menuItem' } },
          { $unwind: { path: '$menuItem', preserveNullAndEmptyArrays: true } },
          { $lookup: { from: 'menu_categories', localField: 'menuItem.categoryId', foreignField: '_id', as: 'category' } },
          {
            $group: {
              _id: { $ifNull: [{ $arrayElemAt: ['$category.name', 0] }, 'Uncategorized'] },
              orderValue: { $sum: lineAmtExpr },
              revenue: { $sum: { $cond: [{ $eq: ['$payment.status', 'PAID'] }, lineAmtExpr, 0] } },
              units: { $sum: '$items.quantity' },
              paidUnits: { $sum: { $cond: [{ $eq: ['$payment.status', 'PAID'] }, '$items.quantity', 0] } },
            },
          },
          { $sort: { revenue: -1, orderValue: -1, _id: 1 } },
        ]),
        orderModel.aggregate([
          { $match: { ...allMatch, status: { $ne: 'CANCELLED' } } },
          { $unwind: '$items' },
          { $lookup: { from: 'menu', localField: 'items.productId', foreignField: '_id', as: 'menuItem' } },
          { $unwind: { path: '$menuItem', preserveNullAndEmptyArrays: true } },
          { $lookup: { from: 'menu_categories', localField: 'menuItem.categoryId', foreignField: '_id', as: 'category' } },
          {
            $group: {
              _id: '$items.productId',
              name: { $first: '$items.name' },
              categoryName: { $first: { $ifNull: [{ $arrayElemAt: ['$category.name', 0] }, 'Uncategorized'] } },
              units: { $sum: '$items.quantity' },
              paidUnits: { $sum: { $cond: [{ $eq: ['$payment.status', 'PAID'] }, '$items.quantity', 0] } },
              orderValue: { $sum: lineAmtExpr },
              revenue: { $sum: { $cond: [{ $eq: ['$payment.status', 'PAID'] }, lineAmtExpr, 0] } },
            },
          },
          { $sort: { units: -1, revenue: -1, orderValue: -1, _id: 1 } },
          { $limit: 100 },
        ]),
        orderModel.aggregate([
          { $match: allMatch },
          {
            $group: {
              _id: '$fulfillment',
              count: { $sum: 1 },
              completedCount: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
              cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
              orderValue: { $sum: { $cond: [nonCancelledExpr, amtExpr, 0] } },
              collectedRevenue: { $sum: { $cond: [paidNonCancelledExpr, amtExpr, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        orderModel.aggregate([
          { $match: allMatch },
          {
            $group: {
              _id: { $ifNull: ['$channel', 'ONLINE'] },
              count: { $sum: 1 },
              completedCount: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
              cancelledCount: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
              orderValue: { $sum: { $cond: [nonCancelledExpr, amtExpr, 0] } },
              collectedRevenue: { $sum: { $cond: [paidNonCancelledExpr, amtExpr, 0] } },
              dueAmount: { $sum: { $cond: [dueNonCancelledExpr, amtExpr, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        orderModel.aggregate([
          { $match: { ...allMatch, status: { $ne: 'CANCELLED' } } },
          {
            $group: {
              _id: { channel: { $ifNull: ['$channel', 'ONLINE'] }, method: '$payment.method', status: '$payment.status' },
              count: { $sum: 1 },
              amount: { $sum: amtExpr },
            },
          },
          { $sort: { '_id.channel': 1, '_id.method': 1 } },
        ]),
        orderModel.aggregate([
          { $match: allMatch },
          { $group: { _id: '$orderNumber', count: { $sum: 1 } } },
          { $match: { count: { $gt: 1 } } },
          { $count: 'count' },
        ]),
        orderModel.find(allMatch).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit)
          .select('_id orderNumber customer.name channel fulfillment items total pricing payment.status payment.method status createdAt').lean(),
        orderModel.countDocuments(allMatch),
        menuItems.countDocuments(),
        menuCategories.countDocuments(),
        type === 'inventory'
          ? Promise.all([
            inventoryItems.countDocuments(),
            inventoryItems.countDocuments({ quantityOnHand: 0 }),
            inventoryItems.countDocuments({ $expr: { $and: [{ $gt: ['$quantityOnHand', 0] }, { $lte: ['$quantityOnHand', '$minimumQuantity'] }] } }),
            inventoryItems.countDocuments({ isActive: true }),
            inventoryItems.countDocuments({ isActive: false }),
          ])
          : Promise.resolve(null),
        type === 'inventory' && typeof inventoryItems.find === 'function'
          ? runQuery(inventoryItems.find({}).sort({ quantityOnHand: 1, nameKey: 1, _id: 1 }).limit(100))
          : Promise.resolve(null),
        type === 'inventory' && canQueryMovements
          ? Promise.all([
            inventoryMovements.aggregate([
              { $match: { occurredAt: { $gte: start, $lt: endExclusive } } },
              { $group: { _id: '$kind', count: { $sum: 1 }, totalDelta: { $sum: '$deltaBaseUnits' } } },
            ]),
            inventoryMovements.aggregate([
              { $match: { occurredAt: { $gte: start, $lt: endExclusive }, kind: { $in: ['POS_CONSUMPTION', 'ORDER_CONSUMPTION'] } } },
              { $group: { _id: '$inventoryItemId', totalConsumedBaseUnits: { $sum: { $abs: '$deltaBaseUnits' } }, movementCount: { $sum: 1 } } },
              { $sort: { totalConsumedBaseUnits: -1, _id: 1 } },
              { $limit: 50 },
            ]),
            typeof inventoryMovements.find === 'function'
              ? runQuery(inventoryMovements.find({ occurredAt: { $gte: start, $lt: endExclusive } }).sort({ occurredAt: -1, _id: -1 }).limit(50))
              : Promise.resolve([]),
          ])
          : Promise.resolve(null),
        type === 'inventory' && canQueryRecipes
          ? inventoryRecipes.countDocuments({ isActive: true })
          : Promise.resolve(null),
        canQueryLedger
          ? Promise.all([
            paymentEntries.aggregate([
              { $match: { occurredAt: { $gte: start, $lt: endExclusive } } },
              { $group: { _id: { kind: '$kind', method: '$method' }, count: { $sum: 1 }, amountMinor: { $sum: '$amountMinor' } } },
            ]),
            paymentEntries.aggregate([
              { $match: { occurredAt: { $gte: start, $lt: endExclusive } } },
              { $group: { _id: '$idempotencyKey', count: { $sum: 1 } } },
              { $match: { count: { $gt: 1 } } },
              { $count: 'count' },
            ]),
            typeof paymentEntries.find === 'function'
              ? runQuery(paymentEntries.find({ occurredAt: { $gte: start, $lt: endExclusive } }).sort({ occurredAt: -1, _id: -1 }).limit(25))
              : Promise.resolve([]),
          ])
          : Promise.resolve(null),
        (type === 'payments' || type === 'sales') && canQuerySessions
          ? runQuery(cashierSessions.find({ openedAt: { $gte: start, $lt: endExclusive } }).sort({ openedAt: -1 }).limit(50))
          : Promise.resolve(null),
      ]);

      const rawSummary = summaryRows?.[0] || {};
      const totalOrdersAll = rawSummary.totalOrders || 0;
      const nonCancelledOrders = rawSummary.nonCancelledOrders || 0;
      const paidOrders = rawSummary.paidOrders || 0;
      const grossOrderValue = roundMoney(rawSummary.grossOrderValue);
      const collectedRevenue = roundMoney(rawSummary.collectedRevenue);
      const outstandingDue = roundMoney(rawSummary.outstandingDue);
      const refundedAmount = roundMoney(rawSummary.refundedAmount);
      const cancelledOrderValue = roundMoney(rawSummary.cancelledOrderValue);
      const averageOrderValue = nonCancelledOrders > 0 ? roundMoney(grossOrderValue / nonCancelledOrders) : 0;
      const paidAverageOrderValue = paidOrders > 0 ? roundMoney(collectedRevenue / paidOrders) : 0;

      const totalPaidCategoryRevenue = (categoryRows || []).reduce((sum, row) => sum + (row.revenue || 0), 0);
      const totalOrderCategoryValue = (categoryRows || []).reduce((sum, row) => sum + (row.orderValue || 0), 0);
      const categories = (categoryRows || []).map((row) => {
        const rev = roundMoney(row.revenue);
        const orderVal = roundMoney(row.orderValue);
        return {
          name: row._id,
          revenue: rev,
          orderValue: orderVal,
          units: row.units || 0,
          paidUnits: row.paidUnits || 0,
          share: totalPaidCategoryRevenue > 0
            ? Number(((rev / totalPaidCategoryRevenue) * 100).toFixed(1))
            : totalOrderCategoryValue > 0
              ? Number(((orderVal / totalOrderCategoryValue) * 100).toFixed(1))
              : 0,
        };
      });

      const products = (productRows || []).map((row) => ({
        id: row._id,
        name: row.name,
        categoryName: row.categoryName || 'Uncategorized',
        units: row.units || 0,
        paidUnits: row.paidUnits || 0,
        orderValue: roundMoney(row.orderValue),
        revenue: roundMoney(row.revenue),
        averageUnitPrice: row.units > 0 ? roundMoney(row.orderValue / row.units) : 0,
      }));
      const topItems = products.slice(0, 10);

      const fulfillmentMap = new Map((fulfillmentRows || []).map((row) => [row._id, row]));
      const channelMap = new Map((channelRows || []).map((row) => [row._id, row]));
      const ordersBreakdown = {
        totalOrders: totalOrdersAll,
        nonCancelledOrders,
        completedOrders: rawSummary.completedOrders || 0,
        pendingOrders: rawSummary.pendingOrders || 0,
        cancelledOrders: rawSummary.cancelledOrders || 0,
        cancelledOrderValue,
        fulfillment: ['PICKUP', 'DELIVERY', 'TAKEAWAY', 'DINE_IN'].map((key) => {
          const row = fulfillmentMap.get(key) || {};
          return {
            type: key,
            count: row.count || 0,
            completedCount: row.completedCount || 0,
            cancelledCount: row.cancelledCount || 0,
            orderValue: roundMoney(row.orderValue),
            collectedRevenue: roundMoney(row.collectedRevenue),
          };
        }),
        pickupVsDelivery: {
          pickup: fulfillmentMap.get('PICKUP')?.count || 0,
          delivery: fulfillmentMap.get('DELIVERY')?.count || 0,
          takeaway: fulfillmentMap.get('TAKEAWAY')?.count || 0,
          dineIn: fulfillmentMap.get('DINE_IN')?.count || 0,
        },
        channels: ['POS', 'ONLINE'].map((key) => {
          const row = channelMap.get(key) || {};
          return {
            channel: key,
            count: row.count || 0,
            completedCount: row.completedCount || 0,
            cancelledCount: row.cancelledCount || 0,
            orderValue: roundMoney(row.orderValue),
            collectedRevenue: roundMoney(row.collectedRevenue),
            dueAmount: roundMoney(row.dueAmount),
          };
        }),
      };

      const ledgerBuckets = ledgerResult?.[0] || [];
      const findBucket = (kind, method) => ledgerBuckets.find((b) => b._id?.kind === kind && b._id?.method === method) || { count: 0, amountMinor: 0 };
      const cashCap = findBucket('CAPTURE', 'CASH');
      const upiCap = findBucket('CAPTURE', 'UPI');
      const cardCap = findBucket('CAPTURE', 'CARD');
      const ledgerRefundEntries = ledgerBuckets.filter((b) => b._id?.kind === 'REFUND' || b._id?.kind === 'REVERSAL');
      const ledgerRefundMinor = ledgerRefundEntries.reduce((sum, b) => sum + (b.amountMinor || 0), 0);
      const ledgerRefundCount = ledgerRefundEntries.reduce((sum, b) => sum + (b.count || 0), 0);
      const ledgerCashRefundMinor = ledgerRefundEntries.filter((b) => b._id?.method === 'CASH').reduce((sum, b) => sum + (b.amountMinor || 0), 0);
      const ledgerGrossMinor = (cashCap.amountMinor || 0) + (upiCap.amountMinor || 0) + (cardCap.amountMinor || 0);
      const netCashCollected = minorToMajor((cashCap.amountMinor || 0) - ledgerCashRefundMinor);
      const netLedgerCollected = minorToMajor(ledgerGrossMinor - ledgerRefundMinor);
      const posPaidOrderValue = roundMoney(rawSummary.posPaidOrderValue);
      const onlinePaidOrderValue = roundMoney(rawSummary.onlinePaidOrderValue);
      const liveSessions = (sessionList || []).filter((s) => s.mode !== 'SIMULATION');
      const closedSessions = liveSessions.filter((s) => s.status === 'CLOSED');
      const openSessionsCount = liveSessions.filter((s) => s.status === 'OPEN').length;
      const closedSessionExpectedMinor = closedSessions.reduce((sum, s) => sum + (s.expectedCashMinor || 0), 0);
      const closedSessionActualMinor = closedSessions.reduce((sum, s) => sum + (s.actualCashMinor || 0), 0);
      const closedSessionVarianceMinor = closedSessions.reduce((sum, s) => sum + (s.cashDifferenceMinor || 0), 0);

      const paymentsReport = {
        available: canQueryLedger || (orderMethodRows || []).length >= 0,
        ledgerBacked: canQueryLedger,
        cashCollections: {
          grossAmount: minorToMajor(cashCap.amountMinor),
          netAmount: netCashCollected,
          count: cashCap.count || 0,
          verifiedRecordsExist: (cashCap.count || 0) > 0,
        },
        upiCollections: {
          amount: minorToMajor(upiCap.amountMinor),
          count: upiCap.count || 0,
          verifiedRecordsExist: (upiCap.count || 0) > 0,
        },
        onlineCardCollections: {
          amount: minorToMajor(cardCap.amountMinor),
          count: cardCap.count || 0,
          verifiedRecordsExist: (cardCap.count || 0) > 0,
          onlineMarkedPaidTotal: onlinePaidOrderValue,
        },
        outstandingPayments: {
          amount: outstandingDue,
          count: rawSummary.dueOrders || 0,
          byChannel: ordersBreakdown.channels.map((ch) => ({ channel: ch.channel, dueAmount: ch.dueAmount })),
        },
        paymentFailures: {
          available: false,
          count: null,
          reason: 'Failed payment attempts are not persisted in the current order or ledger schema.',
        },
        refunds: {
          ledgerAmount: minorToMajor(ledgerRefundMinor),
          ledgerCount: ledgerRefundCount,
          orderRefundedAmount: refundedAmount,
          orderRefundedCount: rawSummary.refundedOrders || 0,
        },
        reconciliation: {
          netLedgerCollected,
          posPaidOrderValue,
          posLedgerVariance: canQueryLedger ? roundMoney(netLedgerCollected - posPaidOrderValue) : null,
          onlinePaidOrderValue,
          paidCancelledCount: rawSummary.paidCancelledCount || 0,
          paidCancelledAmount: roundMoney(rawSummary.paidCancelledAmount),
          duplicateOrderNumbers: duplicateOrderRows?.[0]?.count || 0,
          duplicateLedgerKeys: ledgerResult?.[1]?.[0]?.count || 0,
          cashierSessions: canQuerySessions ? {
            openCount: openSessionsCount,
            closedCount: closedSessions.length,
            expectedCash: minorToMajor(closedSessionExpectedMinor),
            actualCash: minorToMajor(closedSessionActualMinor),
            cashVariance: minorToMajor(closedSessionVarianceMinor),
          } : null,
        },
        orderMethods: (orderMethodRows || []).map((row) => ({
          channel: row._id?.channel || 'ONLINE',
          method: row._id?.method || 'UNKNOWN',
          status: row._id?.status || 'DUE',
          count: row.count || 0,
          amount: roundMoney(row.amount),
        })),
        recentLedgerEntries: (ledgerResult?.[2] || []).map((entry) => ({
          id: String(entry._id),
          orderId: entry.orderId,
          cashierSessionId: entry.cashierSessionId,
          kind: entry.kind,
          method: entry.method,
          amount: minorToMajor(entry.amountMinor),
          amountReceived: entry.amountReceivedMinor ? minorToMajor(entry.amountReceivedMinor) : null,
          changeDue: entry.changeDueMinor ? minorToMajor(entry.changeDueMinor) : 0,
          providerReference: entry.providerReference || '',
          recordedByRole: entry.recordedByRole,
          occurredAt: entry.occurredAt,
        })),
      };

      let inventoryReport = null;
      if (type === 'inventory') {
        const itemsList = (inventoryList || []).map((item) => ({
          id: String(item._id),
          name: item.name,
          category: item.category || 'Other',
          baseUnit: item.baseUnit,
          quantityOnHand: item.quantityOnHand,
          minimumQuantity: item.minimumQuantity,
          stockStatus: stockStatusOf(item),
          isActive: item.isActive !== false,
        }));
        const itemLookup = new Map(itemsList.map((item) => [item.id, item]));
        const movementBuckets = movementResult?.[0] || [];
        const bucketMap = new Map(movementBuckets.map((b) => [b._id, b]));
        const summarizeKind = (kind) => ({
          count: bucketMap.get(kind)?.count || 0,
          totalDelta: bucketMap.get(kind)?.totalDelta || 0,
        });
        inventoryReport = {
          items: itemsList,
          lowStockItems: itemsList.filter((item) => item.stockStatus === 'LOW_STOCK'),
          outOfStockItems: itemsList.filter((item) => item.stockStatus === 'OUT_OF_STOCK'),
          activeRecipeCount: recipeCount ?? 0,
          movementSummary: {
            available: canQueryMovements,
            stockIn: summarizeKind('STOCK_IN'),
            stockOut: summarizeKind('STOCK_OUT'),
            correction: summarizeKind('CORRECTION'),
            posConsumption: summarizeKind('POS_CONSUMPTION'),
            orderConsumption: summarizeKind('ORDER_CONSUMPTION'),
            reversal: summarizeKind('REVERSAL'),
          },
          recipeConsumption: (movementResult?.[1] || []).map((row) => ({
            inventoryItemId: row._id,
            itemName: itemLookup.get(row._id)?.name || row._id,
            baseUnit: itemLookup.get(row._id)?.baseUnit || 'units',
            totalConsumedBaseUnits: row.totalConsumedBaseUnits || 0,
            movementCount: row.movementCount || 0,
          })),
          movements: (movementResult?.[2] || []).map((mv) => ({
            id: String(mv._id),
            inventoryItemId: mv.inventoryItemId,
            itemName: itemLookup.get(mv.inventoryItemId)?.name || mv.inventoryItemId,
            baseUnit: itemLookup.get(mv.inventoryItemId)?.baseUnit || 'units',
            kind: mv.kind,
            deltaBaseUnits: mv.deltaBaseUnits,
            balanceAfterBaseUnits: mv.balanceAfterBaseUnits,
            referenceType: mv.referenceType,
            referenceId: mv.referenceId || '',
            reason: mv.reason,
            recordedByRole: mv.recordedByRole,
            occurredAt: mv.occurredAt,
          })),
        };
      }

      return res.json({
        period: { key: period, from: start.toISOString(), to: end.toISOString(), fromKey: startKey, endKey, timeZone },
        currency: 'INR',
        availability: {
          customers: { available: false, reason: 'No customer records collection is configured; customer counts are not inferred from orders.' },
          inventory: inventoryCounts ? {
            available: true,
            itemCount: inventoryCounts[0],
            outOfStock: inventoryCounts[1],
            lowStock: inventoryCounts[2],
            activeItems: inventoryCounts[3],
            inactiveItems: inventoryCounts[4],
            empty: inventoryCounts[0] === 0,
          } : { available: false, reason: 'Select the inventory report to load inventory records.' },
          conversion: { available: false, reason: 'Visitor or session records are not configured.' },
          menu: { available: menuCount > 0, itemCount: menuCount, categoryCount },
          payments: { available: canQueryLedger, failuresTracked: false },
        },
        summary: {
          totalRevenue: collectedRevenue,
          collectedRevenue,
          grossOrderValue,
          outstandingDue,
          refundedAmount,
          cancelledOrderValue,
          totalOrders: totalOrdersAll,
          nonCancelledOrders,
          paidOrders,
          averageOrderValue,
          paidAverageOrderValue,
          totalCustomers: null,
          orderConversion: null,
        },
        ordersBreakdown,
        paymentsReport,
        ...(inventoryReport ? { inventoryReport } : {}),
        trend: buildTrendSeries(trendRows, { startKey, endKey, dayCount, period }),
        categories,
        topItems,
        products,
        orders: (orders || []).map((order) => ({
          id: order.orderNumber,
          customer: order.customer?.name || 'Not provided',
          item: (order.items || []).map((item) => `${item.name} × ${item.quantity}`).join(', '),
          amount: Number.isSafeInteger(order.pricing?.grandTotalMinor) ? minorToMajor(order.pricing.grandTotalMinor) : roundMoney(order.total),
          channel: order.channel || 'ONLINE',
          fulfillment: order.fulfillment,
          status: order.status,
          paymentStatus: order.payment?.status || 'DUE',
          paymentMethod: order.payment?.method || '',
          createdAt: order.createdAt,
        })),
        pagination: { page, limit, total: totalAllOrders, pages: Math.max(1, Math.ceil(totalAllOrders / limit)) },
        reportType: type,
      });
    } catch (error) {
      return next(error);
    }
  });
  return router;
}
