import mongoose from 'mongoose';

const paymentLedgerEntrySchema = new mongoose.Schema({
  _id: { type: String, required: true },
  orderId: { type: String, required: true, trim: true },
  cashierSessionId: { type: String, required: true, trim: true },
  cashierId: { type: String, required: true, trim: true, maxlength: 80 },
  kind: { type: String, required: true, enum: ['CAPTURE', 'REFUND', 'REVERSAL'] },
  method: { type: String, required: true, enum: ['CASH', 'UPI', 'CARD'] },
  amountMinor: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  amountReceivedMinor: { type: Number, min: 1, validate: Number.isSafeInteger },
  changeDueMinor: { type: Number, min: 0, validate: Number.isSafeInteger, default: 0 },
  currency: { type: String, required: true, enum: ['INR'], default: 'INR' },
  idempotencyKey: { type: String, required: true, trim: true, minlength: 16, maxlength: 128 },
  recordedBy: { type: String, required: true, trim: true, maxlength: 80 },
  recordedByRole: { type: String, required: true, enum: ['OWNER', 'MANAGER', 'STAFF', 'CASHIER', 'KITCHEN'] },
  providerReference: { type: String, trim: true, maxlength: 120, default: '' },
  reversesEntryId: { type: String, trim: true, maxlength: 80, default: null },
  reason: { type: String, trim: true, maxlength: 240, default: '' },
  occurredAt: { type: Date, required: true, default: Date.now },
}, { collection: 'payment_ledger_entries', timestamps: true, versionKey: false, autoIndex: false });

// Indexes are installed by the guarded POS migration; entries have no update API.
export const PaymentLedgerEntry = mongoose.models.PaymentLedgerEntry || mongoose.model('PaymentLedgerEntry', paymentLedgerEntrySchema);
