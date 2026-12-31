import mongoose from 'mongoose';

const safeNonzeroInteger = (value) => Number.isSafeInteger(value) && value !== 0;
const safeNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
const inventoryMovementSchema = new mongoose.Schema({
  _id: { type: String, required: true, maxlength: 80 },
  inventoryItemId: { type: String, required: true, trim: true, maxlength: 80 },
  kind: { type: String, required: true, enum: ['STOCK_IN', 'STOCK_OUT', 'CORRECTION', 'POS_CONSUMPTION', 'ORDER_CONSUMPTION', 'REVERSAL'] },
  deltaBaseUnits: { type: Number, required: true, validate: safeNonzeroInteger },
  balanceAfterBaseUnits: { type: Number, required: true, min: 0, validate: safeNonnegativeInteger },
  idempotencyKey: { type: String, required: true, trim: true, minlength: 16, maxlength: 128 },
  requestHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  referenceType: { type: String, required: true, enum: ['MANUAL', 'POS_ORDER', 'ORDER'] },
  referenceId: { type: String, trim: true, maxlength: 100, default: '' },
  reason: { type: String, required: true, trim: true, maxlength: 240 },
  recordedBy: { type: String, required: true, trim: true, maxlength: 80 },
  recordedByRole: { type: String, required: true, enum: ['OWNER', 'MANAGER', 'STAFF', 'CASHIER', 'KITCHEN'] },
  occurredAt: { type: Date, required: true, default: Date.now },
}, { collection: 'inventory_movements', timestamps: true, versionKey: false, autoIndex: false });

inventoryMovementSchema.index({ inventoryItemId: 1, idempotencyKey: 1 }, { unique: true, name: 'inventory_movement_idempotency' });
inventoryMovementSchema.index({ inventoryItemId: 1, occurredAt: -1, _id: -1 }, { name: 'inventory_movement_history' });

export const InventoryMovement = mongoose.models.InventoryMovement || mongoose.model('InventoryMovement', inventoryMovementSchema);
