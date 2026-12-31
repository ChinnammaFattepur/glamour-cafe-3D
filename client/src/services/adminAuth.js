const apiBase = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

export const ADMIN_SESSION_EXPIRED_EVENT = 'glamour:admin-session-expired';

export function notifyAdminSessionExpired() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ADMIN_SESSION_EXPIRED_EVENT));
}

export class AdminAuthError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'AdminAuthError';
    this.status = status;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}/admin/auth${path}`, {
      method,
      credentials: 'include',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-Glamour-Admin': '1' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new AdminAuthError('The admin service could not be reached. Try again shortly.');
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = response.status === 401
      ? 'Email or password is incorrect.'
      : response.status === 429
        ? 'Too many sign-in attempts. Try again later.'
        : response.status >= 500
          ? 'The admin service is temporarily unavailable.'
          : 'The admin request could not be completed.';
    throw new AdminAuthError(data.message || fallback, response.status);
  }
  return data;
}

export async function loginAdmin(email, password) {
  const data = await request('/login', { method: 'POST', body: { email, password } });
  if (!data?.admin?.id) throw new AdminAuthError('The admin sign-in response was invalid.');
  return data.admin;
}

export async function getAdminSession() {
  const data = await request('/session');
  if (!data?.admin?.id) throw new AdminAuthError('The admin session response was invalid.');
  return data.admin;
}

export async function logoutAdmin() {
  await request('/logout', { method: 'POST' });
}
