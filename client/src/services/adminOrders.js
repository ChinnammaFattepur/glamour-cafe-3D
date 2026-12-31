import { notifyAdminSessionExpired } from './adminAuth.js';

const apiBase = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');

async function request(path, { method = 'GET', body, query } = {}) {
  const url = new URL(`${apiBase}/admin/orders${path}`, window.location.origin);
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });

  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'include',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-Glamour-Admin': '1' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('The orders service could not be reached. Check your connection and try again.');
  }

  if (response.status === 204) return null;
  if (response.status === 401) notifyAdminSessionExpired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'The orders request could not be completed.');
  }
  return data;
}

export const getAdminOrders = async (query) => {
  const data = await request('', { query });
  if (!Array.isArray(data?.orders)) throw new Error('The orders response was invalid.');
  return data;
};
export const getAdminOrder = async (id) => {
  const data = await request(`/${encodeURIComponent(id)}`);
  if (!data?.order?.id) throw new Error('The order details response was invalid.');
  return data;
};
export const updateOrderStatus = async (id, payload) => {
  const data = await request(`/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: payload });
  if (!data?.order?.id) throw new Error('The order update response was invalid.');
  return data;
};
export const updateOrderPayment = async (id, payload) => {
  const data = await request(`/${encodeURIComponent(id)}/payment`, { method: 'PATCH', body: payload });
  if (!data?.order?.id) throw new Error('The payment update response was invalid.');
  return data;
};
