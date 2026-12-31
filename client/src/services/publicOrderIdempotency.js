const storageKey = 'glamour-cafe-pending-online-order-key-v1';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let inMemoryKey = null;

function browserSessionStorage() {
  try { return globalThis.sessionStorage; } catch { return null; }
}

export function isPublicOrderIdempotencyKey(value) {
  return typeof value === 'string' && uuidPattern.test(value);
}

export function getOrCreatePublicOrderIdempotencyKey({ storage = browserSessionStorage(), createKey = () => globalThis.crypto.randomUUID() } = {}) {
  if (isPublicOrderIdempotencyKey(inMemoryKey)) return inMemoryKey;
  try {
    const existing = storage?.getItem(storageKey);
    if (isPublicOrderIdempotencyKey(existing)) {
      inMemoryKey = existing;
      return existing;
    }
  } catch { /* Storage may be unavailable; the in-memory attempt still works. */ }

  const key = createKey();
  if (!isPublicOrderIdempotencyKey(key)) throw new Error('Could not create a secure checkout key.');
  inMemoryKey = key;
  try { storage?.setItem(storageKey, key); } catch { /* The caller retains the key for in-page retries. */ }
  return key;
}

export function clearPublicOrderIdempotencyKey({ storage = browserSessionStorage() } = {}) {
  inMemoryKey = null;
  try { storage?.removeItem(storageKey); } catch { /* Clearing unavailable storage is safe to ignore. */ }
}
