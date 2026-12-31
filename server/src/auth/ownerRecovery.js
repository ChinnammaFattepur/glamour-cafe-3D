export function ownerRecoveryPasswordError(password) {
  if (typeof password !== 'string' || password.length < 16 || password.length > 1024) {
    return 'Use a password between 16 and 1024 characters.';
  }
  const strengthChecks = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/];
  if (strengthChecks.filter((check) => check.test(password)).length < 3) {
    return 'Use at least three of: lowercase letters, uppercase letters, numbers, and symbols.';
  }
  return '';
}

export async function inspectOwnerRecoveryState(adminUsers) {
  const owners = await adminUsers.find({ role: 'OWNER', isActive: true })
    .select('_id +ownerRecoveryUsedAt')
    .lean();
  return {
    activeOwnerCount: owners.length,
    recoveryAvailable: owners.length === 1 && !owners[0].ownerRecoveryUsedAt,
    recoveryAlreadyUsed: owners.length === 1 && Boolean(owners[0].ownerRecoveryUsedAt),
  };
}

export async function applyOwnerPasswordRecovery(adminUsers, passwordHash, recoveredAt = new Date()) {
  if (typeof passwordHash !== 'string' || !passwordHash) throw new Error('A password hash is required.');
  const owner = await adminUsers.findOneAndUpdate(
    { role: 'OWNER', isActive: true, ownerRecoveryUsedAt: null },
    {
      $set: { passwordHash, ownerRecoveryUsedAt: recoveredAt },
      $inc: { sessionVersion: 1 },
    },
    { new: false, runValidators: true, projection: { _id: 1 } },
  );
  return Boolean(owner);
}
