import mongoose from 'mongoose';

const orderItemSchema = new mongoose.Schema({
  productId: { type: String, required: true },
  name: { type: String, required: true },
  unitPrice: { type: Number, required: true, min: 0 },
  lineTotalMinor: { type: Number, min: 0, validate: Number.isSafeInteger },
  quantity: { type: Number, required: true, min: 1, max: 20 },
}, { _id: false });

const orderPricingSchema = new mongoose.Schema({
  currency: { type: String, required: true, enum: ['INR'], default: 'INR' },
  subtotalMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  discountMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
  taxMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
  grandTotalMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
}, { _id: false });

const orderStatusHistorySchema = new mongoose.Schema({
  field: { type: String, required: true, enum: ['status', 'paymentStatus', 'priority'], default: 'status' },
  previousStatus: { type: String, required: true },
  newStatus: { type: String, required: true },
  updatedBy: {
    id: { type: String, required: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    role: { type: String, required: true, enum: ['OWNER', 'MANAGER', 'STAFF', 'CASHIER', 'KITCHEN'] },
  },
  note: { type: String, trim: true, maxlength: 240, default: '' },
  updatedAt: { type: Date, required: true, default: Date.now },
}, { _id: false });

const orderSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  orderNumber: { type: String, required: true, unique: true, index: true },
  customer: {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, trim: true, maxlength: 20, default: '' },
  },
  channel: { type: String, enum: ['ONLINE', 'POS'], default: 'ONLINE' },
  fulfillment: { type: String, required: true, enum: ['PICKUP', 'DELIVERY', 'TAKEAWAY', 'DINE_IN'] },
  address: { type: String, trim: true, maxlength: 500 },
  tableId: { type: String, trim: true, maxlength: 80, default: null },
  cashierId: { type: String, trim: true, maxlength: 80, default: null },
  cashierName: { type: String, trim: true, maxlength: 80, default: null },
  cashierSessionId: { type: String, trim: true, maxlength: 80, default: null },
  items: { type: [orderItemSchema], required: true, validate: [(items) => items.length > 0 && items.length <= 30, 'Order must contain 1 to 30 lines.'] },
  total: { type: Number, required: true, min: 0 },
  pricing: { type: orderPricingSchema, default: undefined },
  idempotencyRequestHash: { type: String, select: false, default: undefined },
  payment: {
    method: { type: String, required: true, enum: ['PAY_AT_CAFE', 'CASH_ON_DELIVERY', 'CASH', 'UPI', 'CARD'] },
    status: { type: String, required: true, enum: ['DUE', 'PAID', 'REFUNDED'], default: 'DUE' },
  },
  specialInstructions: { type: String, trim: true, maxlength: 240, default: '' },
  priority: { type: String, enum: ['NORMAL', 'HIGH'], default: 'NORMAL' },
  kitchen: {
    startedAt: { type: Date, default: null },
    readyAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  status: { type: String, required: true, enum: ['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'], default: 'RECEIVED' },
  statusHistory: { type: [orderStatusHistorySchema], default: [], select: false },
}, { collection: 'orders', timestamps: true, versionKey: false });

orderSchema.index({ createdAt: -1 }, { name: 'orders_created_at_desc' });

export const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);
