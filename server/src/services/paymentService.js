import { createHash } from 'node:crypto';

const paymentKinds = new Set(['CAPTURE', 'REFUND', 'REVERSAL']);
const paymentMethods = new Set(['CASH', 'UPI', 'CARD']);
const roles = new Set(['OWNER', 'MANAGER', 'STAFF', 'CASHIER', 'KITCHEN']);
const idempotencyPattern = /^[A-Za-z0-9._:-]{16,128}$/;
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function paymentLedgerEntryId(orderId, idempotencyKey) {
  if (typeof orderId !== 'string' || !orderId.trim() || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
    throw new TypeError('A valid order ID and idempotency key are required.');
  }
  const digest = createHash('sha256').update(`${orderId.trim()}\0${idempotencyKey}`).digest('hex');
  return `PAY-${digest}`;
}

export function normalizeCashCapture({
  orderId,
  cashierSessionId,
  cashierId,
  recordedBy,
  recordedByRole,
  amountDueMinor,
  amountReceivedMinor,
  idempotencyKey,
}) {
  if (!Number.isSafeInteger(amountDueMinor) || amountDueMinor < 1) return { error: 'The saved order total is invalid for payment capture.' };
  if (!Number.isSafeInteger(amountReceivedMinor) || amountReceivedMinor < 1) return { error: 'Cash received must be a positive whole minor-unit amount.' };
  if (amountReceivedMinor < amountDueMinor) return { error: 'Cash received is less than the order total.' };
  const ledger = normalizePaymentLedgerInput({
    orderId,
    cashierSessionId,
    cashierId,
    recordedBy,
    recordedByRole,
    kind: 'CAPTURE',
    method: 'CASH',
    amountMinor: amountDueMinor,
    amountReceivedMinor,
    changeDueMinor: amountReceivedMinor - amountDueMinor,
    idempotencyKey,
  });
  if (ledger.error) return ledger;
  return {
    value: {
      ...ledger.value,
      amountReceivedMinor,
      changeDueMinor: amountReceivedMinor - amountDueMinor,
    },
  };
}

/** Validate a provider-verified or manually reconciled ledger event; this does not process a payment. */
export function normalizePaymentLedgerInput(body) {
  if (!isPlainObject(body)) return { error: 'Payment entry details are required.' };
  for (const field of ['orderId', 'cashierSessionId', 'cashierId', 'recordedBy']) {
    if (typeof body[field] !== 'string' || !body[field].trim() || body[field].trim().length > 80) {
      return { error: `${field} is invalid.` };
    }
  }
  if (!paymentKinds.has(body.kind)) return { error: 'Payment entry kind is invalid.' };
  if (!paymentMethods.has(body.method)) return { error: 'Payment method is invalid.' };
  if (!Number.isSafeInteger(body.amountMinor) || body.amountMinor < 1) return { error: 'Payment amount must be a positive whole minor-unit amount.' };
  if (body.currency !== undefined && body.currency !== 'INR') return { error: 'Payment currency is not supported.' };
  if (!idempotencyPattern.test(body.idempotencyKey || '')) return { error: 'An Idempotency-Key with 16 to 128 safe characters is required.' };
  if (!roles.has(body.recordedByRole)) return { error: 'Payment actor role is invalid.' };
  const providerReference = typeof body.providerReference === 'string' ? body.providerReference.trim() : '';
  if (providerReference.length > 120) return { error: 'Provider transaction reference is too long.' };
  if (['UPI', 'CARD'].includes(body.method) && !providerReference) return { error: 'A verified provider transaction reference is required for digital payments.' };
  const reversesEntryId = typeof body.reversesEntryId === 'string' ? body.reversesEntryId.trim() : '';
  if (['REFUND', 'REVERSAL'].includes(body.kind) && !reversesEntryId) return { error: 'A refund or reversal must reference the original ledger entry.' };
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (['REFUND', 'REVERSAL'].includes(body.kind) && (!reason || reason.length > 240)) {
    return { error: 'A refund or reversal reason of 1 to 240 characters is required.' };
  }
  const occurredAt = body.occurredAt === undefined ? new Date() : new Date(body.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) return { error: 'Payment event time is invalid.' };
  return {
    value: {
      _id: paymentLedgerEntryId(body.orderId, body.idempotencyKey),
      orderId: body.orderId.trim(),
      cashierSessionId: body.cashierSessionId.trim(),
      cashierId: body.cashierId.trim(),
      kind: body.kind,
      method: body.method,
      amountMinor: body.amountMinor,
      currency: 'INR',
      idempotencyKey: body.idempotencyKey,
      recordedBy: body.recordedBy.trim(),
      recordedByRole: body.recordedByRole,
      providerReference,
      reversesEntryId: reversesEntryId || null,
      reason,
      occurredAt,
    },
  };
}
