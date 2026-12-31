import { notifyAdminSessionExpired } from './adminAuth.js';

const apiBase = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

async function request(path, { method = 'GET', body, headers = {}, signal } = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}/admin/pos${path}`, {
      method,
      credentials: 'include',
      signal,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-Glamour-Admin': '1' } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('The POS service could not be reached. Check your connection and try again.');
  }
  if (response.status === 401) notifyAdminSessionExpired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || 'The POS request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export function getPosMenu({ search = '', categoryId = '', signal } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (categoryId) params.set('categoryId', categoryId);
  return request(`/menu${params.size ? `?${params}` : ''}`, { signal });
}

export const getCurrentPosSession = () => request('/sessions/current');
export const openPosSession = (openingCashMinor, mode = 'PHYSICAL') => request('/sessions/open', {
  method: 'POST',
  body: { openingCashMinor, mode },
});
export const closePosSession = (id, actualCashMinor) => request(`/sessions/${encodeURIComponent(id)}/close`, {
  method: 'POST',
  body: { actualCashMinor },
});
export const recordPosCashPayout = (sessionId, { amountMinor, reason }, idempotencyKey) => request(
  `/sessions/${encodeURIComponent(sessionId)}/payouts`,
  {
    method: 'POST',
    body: { amountMinor, reason },
    headers: { 'Idempotency-Key': idempotencyKey },
  },
);
export const createPosSimulatedTransaction = (sessionId, body, idempotencyKey) => request(
  `/sessions/${encodeURIComponent(sessionId)}/simulate-transaction`,
  {
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': idempotencyKey },
  },
);
export const previewPosCheckout = (body, signal) => request('/checkout', { method: 'POST', body, signal });
export const createPosOrder = (body, idempotencyKey) => request('/orders', { method: 'POST', body, headers: { 'Idempotency-Key': idempotencyKey } });
export const capturePosPayment = (orderId, amountReceivedMinor, idempotencyKey) => request(`/orders/${encodeURIComponent(orderId)}/payments`, {
  method: 'POST',
  body: { amountReceivedMinor },
  headers: { 'Idempotency-Key': idempotencyKey },
});
export const getPosOrder = (orderId) => request(`/orders/${encodeURIComponent(orderId)}`);
