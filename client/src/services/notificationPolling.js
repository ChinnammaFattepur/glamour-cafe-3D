export const NOTIFICATION_POLL_INTERVAL_MS = 30_000;

export function mergeNotifications(existing = [], incoming = []) {
  const byId = new Map();
  for (const notification of incoming) if (notification?.id) byId.set(String(notification.id), notification);
  for (const notification of existing) {
    const id = notification?.id ? String(notification.id) : '';
    if (id && !byId.has(id)) byId.set(id, notification);
  }
  return [...byId.values()];
}

export function decrementUnreadCount(current, notification) {
  if (!notification || notification.isRead) return current;
  return Math.max(0, Number(current || 0) - 1);
}

export function clearUnreadCount() {
  return 0;
}

export function createNotificationPoller({
  intervalMs = NOTIFICATION_POLL_INTERVAL_MS,
  refresh,
  documentRef,
  setTimeoutRef = globalThis.setTimeout,
  clearTimeoutRef = globalThis.clearTimeout,
  visibilityEvent = 'visibilitychange',
} = {}) {
  if (typeof refresh !== 'function') throw new TypeError('Notification polling requires a refresh function.');
  let intervalId = null;
  let disposed = false;
  let running = false;
  let controller = null;
  let refreshVersion = 0;

  const isVisible = () => {
    if (!documentRef) return true;
    return documentRef.visibilityState === 'visible';
  };
  const run = async (options = {}) => {
    const force = options.force === true;
    if (disposed || running || (!force && !isVisible())) return null;
    running = true;
    const version = ++refreshVersion;
    controller = typeof AbortController === 'function' ? new AbortController() : null;
    try {
      if (!disposed && version === refreshVersion) return await refresh(controller?.signal);
      return null;
    } finally {
      running = false;
      controller = null;
    }
  };
  const onVisibilityChange = async () => {
    if (isVisible()) await run({ force: true });
  };
  const start = () => {
    if (disposed || intervalId) return;
    intervalId = setTimeoutRef(function tick() {
      if (!disposed) {
        run();
        intervalId = setTimeoutRef(tick, intervalMs);
      }
    }, intervalMs);
    if (documentRef?.addEventListener) documentRef.addEventListener(visibilityEvent, onVisibilityChange);
  };
  const stop = () => {
    disposed = true;
    if (intervalId) clearTimeoutRef(intervalId);
    intervalId = null;
    if (documentRef?.removeEventListener) documentRef.removeEventListener(visibilityEvent, onVisibilityChange);
    controller?.abort();
  };

  start();
  return { start, stop, run, refresh: run };
}
