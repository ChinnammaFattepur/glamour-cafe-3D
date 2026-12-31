import mongoose from 'mongoose';

const safeMinorUnits = (value) => Number.isSafeInteger(value) && value >= 0;
const simulatedTransactionSchema = new mongoose.Schema({
  id: { type: String, required: true, trim: true, maxlength: 80 },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
  requestHash: { type: String, required: true, trim: true, maxlength: 64 },
  amountMinor: { type: Number, required: true, min: 0, validate: safeMinorUnits },
  itemCount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  recordedBy: { type: String, required: true, trim: true, maxlength: 80 },
  recordedAt: { type: Date, required: true, default: Date.now },
}, { _id: false });
const cashPayoutSchema = new mongoose.Schema({
  id: { type: String, required: true, trim: true, maxlength: 80 },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
  amountMinor: { type: Number, required: true, min: 1, validate: safeMinorUnits },
  reason: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 },
  recordedBy: { type: String, required: true, trim: true, maxlength: 80 },
  recordedAt: { type: Date, required: true, default: Date.now },
}, { _id: false });

const cashierSessionSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  cashierId: { type: String, required: true, trim: true, maxlength: 80 },
  cashierName: { type: String, required: true, trim: true, maxlength: 80 },
  status: { type: String, required: true, enum: ['OPEN', 'CLOSED'], default: 'OPEN' },
  // Deliberately optional so historical shifts remain identifiable as LEGACY.
  mode: { type: String, enum: ['PHYSICAL', 'SIMULATION'] },
  openingCashMinor: { type: Number, required: true, min: 0, validate: safeMinorUnits },
  openedAt: { type: Date, required: true, default: Date.now },
  closedAt: { type: Date, default: null },
  cashSalesMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  digitalSalesMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  refundTotalMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  cashRefundsMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  cashPayoutsMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  cashPayouts: { type: [cashPayoutSchema], default: [] },
  simulatedCashSalesMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  simulatedTransactions: { type: [simulatedTransactionSchema], default: [] },
  expectedCashMinor: { type: Number, required: true, default: 0, min: 0, validate: safeMinorUnits },
  actualCashMinor: { type: Number, default: null, min: 0, validate: (value) => value === null || safeMinorUnits(value) },
  cashDifferenceMinor: { type: Number, default: null, validate: (value) => value === null || Number.isSafeInteger(value) },
}, { collection: 'pos_cashier_sessions', timestamps: true, versionKey: false, autoIndex: false });

// The partial unique index is created only by the guarded POS migration.
export const CashierSession = mongoose.models.CashierSession || mongoose.model('CashierSession', cashierSessionSchema);
