const requestsByFetch = new WeakMap();

export class HomepageDataError extends Error {
  constructor(message, { kind, status = 0, retryable = true } = {}) {
    super(message);
    this.name = 'HomepageDataError';
    this.kind = kind;
    this.status = status;
    this.retryable = retryable;
  }
}

function requestMap(fetchImpl) {
  let requests = requestsByFetch.get(fetchImpl);
  if (!requests) {
    requests = new Map();
    requestsByFetch.set(fetchImpl, requests);
  }
  return requests;
}

function validProduct(product) {
  return Boolean(product && typeof product.id === 'string' && product.id &&
    typeof product.name === 'string' && product.name.trim() &&
    typeof product.description === 'string' &&
    typeof product.price === 'number' && Number.isFinite(product.price) && product.price >= 0 &&
    (product.categoryId == null || typeof product.categoryId === 'string') &&
    (product.categoryName === undefined || typeof product.categoryName === 'string') &&
    (product.gallery === undefined || (Array.isArray(product.gallery) && product.gallery.every((image) => typeof image === 'string'))));
}

async function requestJson(path, fetchImpl) {
  let response;
  let data;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timeout;
  try {
    response = await Promise.race([
      (async () => {
        const result = await fetchImpl(path, { headers: { Accept: 'application/json' }, ...(controller ? { signal: controller.signal } : {}) });
        const body = await result.json().catch(() => null);
        return { response: result, data: body };
      })(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller?.abort();
          reject(new Error('Homepage API request timed out.'));
        }, 5000);
      }),
    ]);
    data = response.data;
    response = response.response;
  } catch {
    throw new HomepageDataError('The cafe service could not be reached. Check your connection and try again.', {
      kind: 'network',
      retryable: true,
    });
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }

  if (!response.ok) {
    const retryable = data?.retryable === false
      ? false
      : data?.retryable === true || response.status === 408 || response.status === 429 || response.status >= 500;
    const message = data?.code === 'MENU_DATA_UNAVAILABLE'
      ? 'Menu data is temporarily unavailable. Please try again later.'
      : response.status >= 500
        ? 'Featured creations could not be loaded right now. Please try again.'
        : data?.message || 'The cafe menu request could not be completed.';
    throw new HomepageDataError(message, { kind: 'http', status: response.status, retryable });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HomepageDataError('The cafe returned an invalid menu response.', { kind: 'response', status: response.status });
  }
  return data;
}

function requestOnce(path, fetchImpl, { maxRetries = 0, waitImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)) } = {}) {
  const requests = requestMap(fetchImpl);
  if (requests.has(path)) return requests.get(path);

  const request = (async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await requestJson(path, fetchImpl);
      } catch (error) {
        if (!error?.retryable || attempt >= maxRetries) throw error;
        await waitImpl(250 * (2 ** attempt));
      }
    }
  })();
  requests.set(path, request);
  request.finally(() => {
    if (requests.get(path) === request) requests.delete(path);
  }).catch(() => {});
  return request;
}

function normalizeApiBase(value) {
  const base = typeof value === 'string' && value.trim() ? value.trim() : '/api';
  return base.replace(/\/+$/, '');
}

export async function fetchFeaturedProducts({ fetchImpl = globalThis.fetch, apiBase = '/api', waitImpl } = {}) {
  const data = await requestOnce(`${normalizeApiBase(apiBase)}/products/featured`, fetchImpl, { maxRetries: 3, waitImpl });
  if (!Array.isArray(data.products) || !data.products.every(validProduct) ||
    data.products.some((product) => typeof product.isFeatured !== 'boolean' || product.isAvailable !== true)) {
    throw new HomepageDataError('The featured creations response is invalid.', { kind: 'response' });
  }
  return data.products;
}

export async function fetchActiveMenu({ fetchImpl = globalThis.fetch, apiBase = '/api' } = {}) {
  const data = await requestOnce(`${normalizeApiBase(apiBase)}/menu`, fetchImpl);
  if (!Array.isArray(data.menu) || !data.menu.every(validProduct)) {
    throw new HomepageDataError('The active menu response is invalid.', { kind: 'response' });
  }
  return data.menu;
}
