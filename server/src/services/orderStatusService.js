import { consumeOrderInventory, OrderInventoryError } from './orderInventoryService.js';

export const ORDER_STATUSES = ['RECEIVED', 'CONFIRMED', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'];
export const WORKFLOW_TARGET_STATUSES = ['RECEIVED', 'CONFIRMED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'];
export const KITCHEN_TARGET_STATUSES = ['CONFIRMED', 'PREPARING', 'READY', 'COMPLETED'];

export const VALID_STATUS_TRANSITIONS = Object.freeze({
  RECEIVED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
});

export function sanitizeOrderNote(note, label = 'Audit note') {
  if (note === undefined || note === null) return { value: '' };
  if (typeof note !== 'string') return { error: `${label} must be text.` };
  const trimmed = note.trim();
  if (trimmed.length > 240) return { error: `${label} must not exceed 240 characters.` };
  return { value: trimmed };
}

export function validateStatusTransition({ currentStatus, nextStatus, role, allowCancel = true }) {
  if (typeof nextStatus !== 'string' || !WORKFLOW_TARGET_STATUSES.includes(nextStatus)) {
    return { statusCode: 400, error: 'Choose a valid order status.' };
  }
  if (nextStatus === 'CANCELLED') {
    if (!allowCancel) {
      return { statusCode: 403, error: 'Orders cannot be cancelled from Kitchen Display. Use Orders Management.' };
    }
    if (!['OWNER', 'MANAGER'].includes(role)) {
      return { statusCode: 403, error: 'Only owners and managers can cancel orders.' };
    }
  }
  if (currentStatus === nextStatus) {
    return { statusCode: 400, error: `Order is already marked as ${currentStatus}.` };
  }
  const allowed = VALID_STATUS_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    const operationalNext = allowed.filter((status) => status !== 'CANCELLED');
    const hint = operationalNext.length ? ` Next allowed status: ${operationalNext.join(', ')}.` : '';
    return { statusCode: 400, error: `Cannot change order status from ${currentStatus} to ${nextStatus}.${hint}` };
  }
  return { ok: true };
}

function kitchenTimingPatch(nextStatus, at) {
  if (nextStatus === 'PREPARING') return { 'kitchen.startedAt': at };
  if (nextStatus === 'READY') return { 'kitchen.readyAt': at };
  if (nextStatus === 'COMPLETED') return { 'kitchen.completedAt': at };
  return {};
}

export async function transitionOrderStatus({
  orderModel,
  inventoryItems,
  inventoryRecipes,
  inventoryMovements,
  notifyOrderStatus,
  startSession,
  orderId,
  nextStatus,
  note,
  admin,
  allowCancel = true,
  beforeCommit,
  now = () => new Date(),
}) {
  const noteResult = sanitizeOrderNote(note);
  if (noteResult.error) return { ok: false, statusCode: 400, error: noteResult.error };

  const existing = await orderModel.findById(orderId).select('+statusHistory').lean();
  if (!existing) return { ok: false, statusCode: 404, error: 'Order not found.' };

  const check = validateStatusTransition({
    currentStatus: existing.status,
    nextStatus,
    role: admin.role,
    allowCancel,
  });
  if (!check.ok) return { ok: false, statusCode: check.statusCode, error: check.error };

  if (typeof beforeCommit === 'function') {
    await beforeCommit(existing);
  }

  const transitionedAt = now();
  const historyEntry = {
    field: 'status',
    previousStatus: existing.status,
    newStatus: nextStatus,
    updatedBy: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: admin.role,
    },
    note: noteResult.value,
    updatedAt: transitionedAt,
  };

  let updated;
  if (nextStatus === 'PREPARING') {
    const session = await startSession();
    try {
      await session.withTransaction(async () => {
        let currentQuery = orderModel.findById(existing._id);
        if (typeof currentQuery?.session === 'function') currentQuery = currentQuery.session(session);
        const current = await currentQuery.select('+statusHistory').lean();
        if (!current) throw new OrderInventoryError('ORDER_CHANGED', 'Order status changed concurrently. Refresh and try again.');

        const currentCheck = validateStatusTransition({
          currentStatus: current.status,
          nextStatus,
          role: admin.role,
          allowCancel,
        });
        if (!currentCheck.ok) throw new OrderInventoryError('ORDER_CHANGED', 'Order status changed concurrently. Refresh and try again.');

        await consumeOrderInventory({
          order: current,
          inventoryItems,
          inventoryRecipes,
          inventoryMovements,
          session,
          recordedBy: admin.id,
          recordedByRole: admin.role,
        });

        const setFields = {
          status: nextStatus,
          ...(current.kitchen?.startedAt ? {} : kitchenTimingPatch(nextStatus, transitionedAt)),
        };
        let updateQuery = orderModel.findOneAndUpdate(
          { _id: current._id, status: current.status },
          {
            $set: setFields,
            $push: { statusHistory: { ...historyEntry, previousStatus: current.status } },
          },
          { new: true, runValidators: true, session },
        );
        if (typeof updateQuery?.session === 'function') updateQuery = updateQuery.session(session);
        updated = await updateQuery.select('+statusHistory').lean();
        if (!updated) throw new OrderInventoryError('ORDER_CHANGED', 'Order status changed concurrently. Refresh and try again.');
      });
    } catch (error) {
      if (error instanceof OrderInventoryError) {
        return { ok: false, statusCode: 409, error: error.message };
      }
      throw error;
    } finally {
      await session.endSession();
    }
  } else {
    const setFields = {
      status: nextStatus,
      ...kitchenTimingPatch(nextStatus, transitionedAt),
    };
    updated = await orderModel.findOneAndUpdate(
      { _id: existing._id, status: existing.status },
      { $set: setFields, $push: { statusHistory: historyEntry } },
      { new: true, runValidators: true },
    ).select('+statusHistory').lean();
  }

  if (!updated) {
    return { ok: false, statusCode: 409, error: 'Order status changed concurrently. Refresh and try again.' };
  }

  if (typeof notifyOrderStatus === 'function') {
    await notifyOrderStatus({
      category: 'ORDER_STATUS',
      title: 'Order status updated',
      message: `Order ${updated.orderNumber} changed from ${existing.status} to ${nextStatus}.`,
      sourceType: 'ORDER',
      sourceId: String(updated._id),
      eventKey: `ORDER_STATUS:${String(updated._id)}:${existing.status}:${nextStatus}`,
    });
  }

  return { ok: true, existing, order: updated };
}
