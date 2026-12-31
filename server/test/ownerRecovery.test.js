import test from 'node:test';
import assert from 'node:assert/strict';
import { AdminUser } from '../src/models/AdminUser.js';
import {
  applyOwnerPasswordRecovery,
  inspectOwnerRecoveryState,
  ownerRecoveryPasswordError,
} from '../src/auth/ownerRecovery.js';

test('OWNER recovery requires a strong password', () => {
  assert.match(ownerRecoveryPasswordError('short1!A'), /16 and 1024/);
  assert.match(ownerRecoveryPasswordError('longpasswordwithoutdigits'), /at least three/);
  assert.equal(ownerRecoveryPasswordError('A secure 16-char pass!'), '');
});

test('OWNER recovery is available only for exactly one active unused OWNER', async () => {
  const makeModel = (owners) => ({
    find(filter) {
      assert.deepEqual(filter, { role: 'OWNER', isActive: true });
      return { select(selection) {
        assert.equal(selection, '_id +ownerRecoveryUsedAt');
        return { lean: async () => owners };
      } };
    },
  });

  assert.deepEqual(await inspectOwnerRecoveryState(makeModel([{ _id: 'hidden', ownerRecoveryUsedAt: null }])), {
    activeOwnerCount: 1, recoveryAvailable: true, recoveryAlreadyUsed: false,
  });
  assert.deepEqual(await inspectOwnerRecoveryState(makeModel([])), {
    activeOwnerCount: 0, recoveryAvailable: false, recoveryAlreadyUsed: false,
  });
  assert.deepEqual(await inspectOwnerRecoveryState(makeModel([{ _id: 'hidden', ownerRecoveryUsedAt: new Date() }])), {
    activeOwnerCount: 1, recoveryAvailable: false, recoveryAlreadyUsed: true,
  });
  assert.deepEqual(await inspectOwnerRecoveryState(makeModel([{ _id: 'one' }, { _id: 'two' }])), {
    activeOwnerCount: 2, recoveryAvailable: false, recoveryAlreadyUsed: false,
  });
});

test('OWNER recovery atomically updates only the active OWNER once and invalidates sessions', async () => {
  const recoveredAt = new Date('2026-12-28T12:00:00.000Z');
  let captured;
  const model = {
    async findOneAndUpdate(...args) {
      captured = args;
      return { _id: 'owner-id' };
    },
  };

  assert.equal(await applyOwnerPasswordRecovery(model, 'opaque-test-hash', recoveredAt), true);
  assert.deepEqual(captured[0], { role: 'OWNER', isActive: true, ownerRecoveryUsedAt: null });
  assert.deepEqual(captured[1], {
    $set: { passwordHash: 'opaque-test-hash', ownerRecoveryUsedAt: recoveredAt },
    $inc: { sessionVersion: 1 },
  });
  assert.equal(captured[2].runValidators, true);
  assert.equal(captured[1].$set.role, undefined);

  model.findOneAndUpdate = async () => null;
  assert.equal(await applyOwnerPasswordRecovery(model, 'opaque-test-hash', recoveredAt), false);
  assert.equal(AdminUser.schema.path('ownerRecoveryUsedAt').options.select, false);
});
