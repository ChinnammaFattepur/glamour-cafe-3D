import { AdminNotification } from '../models/AdminNotification.js';

export async function createAdminNotification(input, NotificationModel = AdminNotification) {
  if (!input?.eventKey || !input?.title || !input?.message) return null;
  if (!['NEW_ORDER', 'ORDER_STATUS', 'LOW_STOCK', 'OUT_OF_STOCK', 'PAYMENT_STATUS', 'ADMIN'].includes(input.category)) return null;
  if (!['ORDER', 'INVENTORY', 'ADMIN'].includes(input.sourceType)) return null;
  if (typeof input.sourceId !== 'string' || !input.sourceId.trim()) return null;
  try {
    return await NotificationModel.findOneAndUpdate(
      { eventKey: input.eventKey },
      { $setOnInsert: {
        category: input.category,
        title: input.title,
        message: input.message,
        recipientId: input.recipientId || null,
        readBy: [],
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        eventKey: input.eventKey,
      } },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
    ).lean();
  } catch (error) {
    // Notification delivery must not reverse or fail a verified application event.
    if (error?.code !== 11000) console.warn('Admin notification could not be persisted.');
    return null;
  }
}
