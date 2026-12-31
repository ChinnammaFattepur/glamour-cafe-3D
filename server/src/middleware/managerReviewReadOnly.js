export function managerReviewReadOnlyEnabled(env = process.env) {
  return String(env.MANAGER_REVIEW_READ_ONLY ?? '').trim().toLowerCase() === 'true';
}

export function createManagerReviewReadOnlyGuard(enabled = managerReviewReadOnlyEnabled()) {
  return (req, res, next) => {
    if (!enabled) return next();
    const method = String(req.method || '').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();

    // A real admin must be able to authenticate for review. The login handler
    // skips its normal lastLoginAt persistence while this mode is enabled.
    if (method === 'POST' && req.path === '/api/admin/auth/login') return next();

    return res.status(403).json({
      code: 'MANAGER_REVIEW_READ_ONLY',
      message: 'Read-only manager-review mode is enabled. Changes are disabled.',
    });
  };
}
