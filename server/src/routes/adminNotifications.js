import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { AdminNotification } from '../models/AdminNotification.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';

const categories = new Set(['ALL', 'NEW_ORDER', 'ORDER_STATUS', 'LOW_STOCK', 'OUT_OF_STOCK', 'PAYMENT_STATUS', 'ADMIN']);

export function serializeNotification(notification, adminId) {
  return {
    id: String(notification._id),
    category: notification.category,
    title: notification.title,
    message: notification.message,
    sourceType: notification.sourceType,
    sourceId: notification.sourceId,
    isRead: (notification.readBy || []).includes(String(adminId)),
    createdAt: notification.createdAt,
  };
}

export function createAdminNotificationsRouter({
  NotificationModel = AdminNotification,
  allowedOrigins = ['http://localhost:5173'],
  authenticate = requireAdmin,
} = {}) {
  const router = Router();
  const csrf = requireAdminCsrf(allowedOrigins);
  router.use(authenticate);
  const readNotifications = requirePermission('notifications:read');
  const manageNotifications = requirePermission('notifications:manage');

  router.get('/', readNotifications, async (req, res, next) => {
    try {
      const page = req.query.page === undefined ? 1 : Number(req.query.page);
      const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
      if (!Number.isInteger(page) || page < 1 || page > 1_000_000) return res.status(400).json({ message: 'Notification pagination parameters are invalid.' });
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) return res.status(400).json({ message: 'Notification pagination parameters are invalid.' });
      const category = typeof req.query.category === 'string' ? req.query.category.trim().toUpperCase() : 'ALL';
      const read = typeof req.query.read === 'string' ? req.query.read.trim().toLowerCase() : 'all';
      if (!categories.has(category)) return res.status(400).json({ message: 'Notification category is invalid.' });
      if (!['all', 'read', 'unread'].includes(read)) return res.status(400).json({ message: 'Notification read filter is invalid.' });
      const adminId = String(req.admin.id);
      const filter = { $or: [{ recipientId: null }, { recipientId: adminId }] };
      if (category !== 'ALL') filter.category = category;
      if (read === 'read') filter.readBy = adminId;
      if (read === 'unread') filter.readBy = { $ne: adminId };
      const [items, total, unread] = await Promise.all([
        NotificationModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        NotificationModel.countDocuments(filter),
        NotificationModel.countDocuments({ $or: [{ recipientId: null }, { recipientId: adminId }], readBy: { $ne: adminId } }),
      ]);
      return res.json({
        notifications: items.map((item) => serializeNotification(item, adminId)),
        unreadCount: unread,
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch (error) { return next(error); }
  });

  router.post('/', csrf, manageNotifications, async (req, res, next) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!title || title.length > 120) return res.status(400).json({ message: 'Administrative alert title must contain 1 to 120 characters.' });
    if (!message || message.length > 300) return res.status(400).json({ message: 'Administrative alert message must contain 1 to 300 characters.' });
    try {
      const id = randomUUID();
      const notification = await NotificationModel.create({
        _id: id,
        category: 'ADMIN',
        title,
        message,
        recipientId: null,
        readBy: [],
        sourceType: 'ADMIN',
        sourceId: String(req.admin.id),
        eventKey: `ADMIN:${id}`,
      });
      return res.status(201).json({ notification: serializeNotification(notification, req.admin.id) });
    } catch (error) { return next(error); }
  });

  router.get('/unread-count', readNotifications, async (req, res, next) => {
    try {
      const adminId = String(req.admin.id);
      const unreadCount = await NotificationModel.countDocuments({
        $or: [{ recipientId: null }, { recipientId: adminId }],
        readBy: { $ne: adminId },
      });
      return res.json({ unreadCount });
    } catch (error) { return next(error); }
  });

  router.patch('/read-all', csrf, readNotifications, async (req, res, next) => {
    try {
      const adminId = String(req.admin.id);
      await NotificationModel.updateMany(
        { $or: [{ recipientId: null }, { recipientId: adminId }], readBy: { $ne: adminId } },
        { $addToSet: { readBy: adminId } },
      );
      return res.json({ unreadCount: 0 });
    } catch (error) { return next(error); }
  });

  router.patch('/:id/read', csrf, readNotifications, async (req, res, next) => {
    try {
      const adminId = String(req.admin.id);
      const notification = await NotificationModel.findOneAndUpdate(
        { _id: req.params.id, $or: [{ recipientId: null }, { recipientId: adminId }] },
        { $addToSet: { readBy: adminId } },
        { new: true },
      ).lean();
      if (!notification) return res.status(404).json({ message: 'Notification not found.' });
      return res.json({ notification: serializeNotification(notification, adminId) });
    } catch (error) { return next(error); }
  });

  return router;
}
