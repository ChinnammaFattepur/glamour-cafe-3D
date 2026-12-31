import mongoose from 'mongoose';

const adminNotificationSchema = new mongoose.Schema({
  _id: { type: String, required: true, maxlength: 80 },
  category: {
    type: String,
    required: true,
    enum: ['NEW_ORDER', 'ORDER_STATUS', 'LOW_STOCK', 'OUT_OF_STOCK', 'PAYMENT_STATUS', 'ADMIN'],
  },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  message: { type: String, required: true, trim: true, maxlength: 300 },
  recipientId: { type: String, default: null, trim: true, maxlength: 80 },
  readBy: [{ type: String, maxlength: 80 }],
  sourceType: { type: String, required: true, enum: ['ORDER', 'INVENTORY', 'ADMIN'] },
  sourceId: { type: String, required: true, trim: true, maxlength: 100 },
  eventKey: { type: String, required: true, trim: true, maxlength: 180 },
}, { collection: 'admin_notifications', timestamps: true, versionKey: false });

adminNotificationSchema.index({ eventKey: 1 }, { unique: true, name: 'admin_notification_unique_event' });
adminNotificationSchema.index({ recipientId: 1, createdAt: -1, _id: -1 }, { name: 'admin_notification_recipient_history' });
adminNotificationSchema.index({ category: 1, createdAt: -1 }, { name: 'admin_notification_category_history' });

export const AdminNotification = mongoose.models.AdminNotification || mongoose.model('AdminNotification', adminNotificationSchema);
