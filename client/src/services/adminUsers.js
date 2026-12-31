import { notifyAdminSessionExpired } from './adminAuth.js';

const apiBase = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

async function adminUserRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}/admin/users${path}`, {
      credentials: 'include',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), 'X-Glamour-Admin': '1', ...options.headers },
    });
  } catch {
    throw new Error('The admin service could not be reached. Check your connection and try again.');
  }
  if (response.status === 401) notifyAdminSessionExpired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Account management could not be completed.');
  return data;
}

export async function getAdminUsers() {
  const data = await adminUserRequest('/');
  return Array.isArray(data.accounts) ? data.accounts : [];
}

export async function getAdminRoles() {
  const data = await adminUserRequest('/roles');
  return Array.isArray(data.roles) ? data.roles : [];
}

export async function createAdminRole(name) {
  const data = await adminUserRequest('/roles', { method: 'POST', body: JSON.stringify({ name }) });
  return data.role;
}

export async function updateAdminUser(id, updates) {
  const data = await adminUserRequest(`/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: JSON.stringify(updates),
  });
  return data.account;
}

export async function createAdminUser(account) {
  const data = await adminUserRequest('/', { method: 'POST', body: JSON.stringify(account) });
  return data.admin;
}
