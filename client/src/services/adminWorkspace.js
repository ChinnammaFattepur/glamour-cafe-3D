import { notifyAdminSessionExpired } from './adminAuth.js';

const apiBase = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

async function request(path, { method = 'GET', body, query, signal } = {}) {
  const url = new URL(`${apiBase}${path}`, window.location.origin);
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  });
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'include',
      ...(signal ? { signal } : {}),
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-Glamour-Admin': '1' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('The admin service could not be reached. Check your connection and try again.');
  }
  if (response.status === 204) return null;
  if (response.status === 401) notifyAdminSessionExpired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || 'The admin request could not be completed.');
  return data;
}

export const getStaff = (query) => request('/admin/workspace/staff', { query });
export const getStaffMember = (id) => request(`/admin/workspace/staff/${encodeURIComponent(id)}`);
export const getStaffStats = () => request('/admin/workspace/staff/stats');
export const getStaffRoles = () => request('/admin/workspace/staff/roles');
export const getStaffAttendance = () => request('/admin/workspace/staff/attendance');
export const createStaffMember = (staff) => request('/admin/workspace/staff', { method: 'POST', body: staff });
export const updateStaffMember = (id, staff) => request(`/admin/workspace/staff/${encodeURIComponent(id)}`, { method: 'PATCH', body: staff });
export const deleteStaffMember = (id) => request(`/admin/workspace/staff/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const updateStaffAttendance = (id, attendance) => request(`/admin/workspace/staff/${encodeURIComponent(id)}/attendance`, { method: 'PATCH', body: attendance });
export const getCafeSettings = () => request('/admin/workspace/settings');
export const updateCafeSettings = (section, settings) => request(`/admin/workspace/settings/${section}`, { method: 'PATCH', body: settings });
export const getAdminReport = (query) => request('/admin/reports/summary', { query });
export const getAdminDashboardSummary = (query, signal) => request('/admin/dashboard/summary', { query, signal });
export const getAdminCustomers = (query, signal) => request('/admin/customers', { query, signal });
export const getAdminCustomerOrders = (customerId, query, signal) => request(`/admin/customers/${encodeURIComponent(customerId)}/orders`, { query, signal });
export const getAdminSalesReport = (query, signal) => request('/admin/sales', { query, signal });
export const getAdminNotifications = (query, signal) => request('/admin/notifications', { query, signal });
export const getAdminUnreadNotificationCount = (signal) => request('/admin/notifications/unread-count', { signal });
export const markAdminNotificationRead = (id) => request(`/admin/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' });
export const markAllAdminNotificationsRead = () => request('/admin/notifications/read-all', { method: 'PATCH' });
export const createAdminNotification = (notification) => request('/admin/notifications', { method: 'POST', body: notification });
export const getContactEnquiries = (query) => request('/admin/contact', { query });
export const getContactEnquiry = (id) => request(`/admin/contact/${encodeURIComponent(id)}`);
export const updateContactEnquiryStatus = (id, status) => request(`/admin/contact/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
