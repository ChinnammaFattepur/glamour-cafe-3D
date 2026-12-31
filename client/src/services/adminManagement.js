import { notifyAdminSessionExpired } from './adminAuth.js';

const apiBase = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

async function request(path, { method = 'GET', body, query } = {}) {
  const url = new URL(`${apiBase}/admin/management${path}`, window.location.origin);
  Object.entries(query || {}).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value)); });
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
    throw new Error('The admin service could not be reached. Check your connection and try again.');
  }
  if (response.status === 204) return null;
  if (response.status === 401) notifyAdminSessionExpired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'The management request could not be completed.');
  return data;
}

export const getAdminMenu = (query) => request('/menu', { query });
export const createMenuItem = (item) => request('/menu', { method: 'POST', body: item });
export const updateMenuItem = (id, changes) => request(`/menu/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes });
export const deleteMenuItem = (id) => request(`/menu/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const getAdminCategories = () => request('/categories');
export const createCategory = (category) => request('/categories', { method: 'POST', body: category });
export const updateCategory = (id, changes) => request(`/categories/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes });
export const deleteCategory = (id) => request(`/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
