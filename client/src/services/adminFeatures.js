import { notifyAdminSessionExpired } from './adminAuth.js';

const apiBase = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

async function request(path, { method = 'GET', body, query, idempotencyKey } = {}) {
  const url = new URL(`${apiBase}/admin${path}`, window.location.origin);
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  });
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'include',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-Glamour-Admin': '1' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('The admin service could not be reached. Check your connection and try again.');
  }
  if (response.status === 401) notifyAdminSessionExpired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'The admin request could not be completed.');
  return data;
}

const encode = (value) => encodeURIComponent(String(value));

export async function getOrderReceipt(orderId) {
  const data = await request(`/orders/${encode(orderId)}/receipt`);
  if (!data?.receipt?.orderNumber || !Array.isArray(data.receipt.items)) throw new Error('The receipt response was invalid.');
  return data.receipt;
}

export async function getOrderPaymentHistory(orderId, query = {}) {
  const data = await request(`/orders/${encode(orderId)}/payments`, { query });
  if (!Array.isArray(data?.payments) || !Number.isInteger(data.total)) throw new Error('The payment history response was invalid.');
  return data;
}

export async function getInventoryItems(query = {}) {
  const data = await request('/inventory/items', { query });
  if (!Array.isArray(data?.items) || !Number.isInteger(data.total)) throw new Error('The inventory response was invalid.');
  return data;
}

export async function getInventoryItem(id) {
  const data = await request(`/inventory/items/${encode(id)}`);
  if (!data?.item?.id) throw new Error('The inventory item response was invalid.');
  return data.item;
}

export async function createInventoryItem(item) {
  const data = await request('/inventory/items', { method: 'POST', body: item });
  if (!data?.item?.id) throw new Error('The inventory item response was invalid.');
  return data.item;
}

export async function updateInventoryItem(id, item) {
  const data = await request(`/inventory/items/${encode(id)}`, { method: 'PATCH', body: item });
  if (!data?.item?.id) throw new Error('The inventory item response was invalid.');
  return data.item;
}

export async function createInventoryAdjustment(id, adjustment, idempotencyKey) {
  const data = await request(`/inventory/items/${encode(id)}/adjustments`, { method: 'POST', body: adjustment, idempotencyKey });
  if (!data?.item?.id || !data?.movement?.id) throw new Error('The stock adjustment response was invalid.');
  return data;
}

export async function getInventoryMovements(id, query = {}) {
  const data = await request(`/inventory/items/${encode(id)}/movements`, { query });
  if (!Array.isArray(data?.movements) || !Number.isInteger(data.total)) throw new Error('The movement history response was invalid.');
  return data;
}

export async function getInventoryRecipes() {
  const data = await request('/inventory/recipes');
  if (!Array.isArray(data?.recipes)) throw new Error('The recipe response was invalid.');
  return data.recipes;
}

export async function getInventoryRecipe(menuProductId) {
  const data = await request(`/inventory/recipes/${encode(menuProductId)}`);
  if (!data?.recipe?.menuProductId) throw new Error('The recipe response was invalid.');
  return data.recipe;
}

export async function saveInventoryRecipe(menuProductId, ingredients) {
  const data = await request(`/inventory/recipes/${encode(menuProductId)}`, { method: 'PUT', body: { ingredients } });
  if (!data?.recipe?.menuProductId) throw new Error('The recipe response was invalid.');
  return data.recipe;
}
