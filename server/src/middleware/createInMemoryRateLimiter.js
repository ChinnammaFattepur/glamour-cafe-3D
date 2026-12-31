export function createInMemoryRateLimiter({ max, windowMs, message, now = Date.now, keyGenerator = req => req.ip || req.socket?.remoteAddress || 'unknown', maxEntries = 10000 }) {
  if (!Number.isSafeInteger(max) || max < 1) throw new TypeError('Rate limit max must be a positive safe integer.');
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new TypeError('Rate limit windowMs must be a positive safe integer.');
  if (typeof message !== 'string' || !message) throw new TypeError('Rate limit message is required.');
  const attempts = new Map();

  return (req, res, next) => {
    const currentTime = now();
    const requestedKey = keyGenerator(req);
    const key = typeof requestedKey === 'string' && requestedKey ? requestedKey : 'unknown';
    let previous = attempts.get(key);

    if (!previous && attempts.size >= maxEntries) {
      for (const [attemptKey, entry] of attempts) {
        if (currentTime - entry.startedAt >= windowMs) attempts.delete(attemptKey);
      }
      previous = attempts.get(key);
      if (!previous && attempts.size >= maxEntries) {
        res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
        return res.status(429).json({ message });
      }
    }

    if (!previous || currentTime - previous.startedAt >= windowMs) {
      attempts.set(key, { startedAt: currentTime, count: 1 });
      return next();
    }

    if (previous.count >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (currentTime - previous.startedAt)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({ message });
    }

    attempts.set(key, { ...previous, count: previous.count + 1 });
    return next();
  };
}
