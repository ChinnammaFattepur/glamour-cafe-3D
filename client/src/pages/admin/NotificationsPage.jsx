import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, CircleAlert, Package, ReceiptIndianRupee, RefreshCw, ShoppingCart } from 'lucide-react';
import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  createAdminNotification,
} from '../../services/adminWorkspace.js';
import '../../styles/admin-notifications.css';
import { clearUnreadCount, createNotificationPoller, decrementUnreadCount, mergeNotifications, NOTIFICATION_POLL_INTERVAL_MS } from '../../services/notificationPolling.js';
import { hasPermission } from '../../auth/permissions.js';

const categoryIcons = {
  NEW_ORDER: ShoppingCart,
  ORDER_STATUS: RefreshCw,
  LOW_STOCK: CircleAlert,
  OUT_OF_STOCK: Package,
  PAYMENT_STATUS: ReceiptIndianRupee,
  ADMIN: Bell,
};

function displayDate(value) {
  return value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function NotificationsPage({ admin }) {
  const [category, setCategory] = useState('ALL');
  const [read, setRead] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createForm, setCreateForm] = useState({ title: '', message: '' });
  const [refreshing, setRefreshing] = useState(false);
  const pollRunRef = useRef(null);
  const [manualRefresh, setManualRefresh] = useState(0);

  async function load({ signal, background = false } = {}) {
    if (!background) setLoading(true);
    else setRefreshing(true);
    if (!background) setError('');
    try {
      const next = await getAdminNotifications({ category, read, page, limit: 20 }, signal);
      setData((current) => ({
        ...next,
        notifications: mergeNotifications([], next.notifications || []),
      }));
      setError('');
    } catch (loadError) {
      if (loadError?.name !== 'AbortError') {
        if (!background) setData(null);
        setError(loadError.message);
      }
    } finally {
      if (!background) setLoading(false);
      else setRefreshing(false);
    }
  }

  useEffect(() => {
    const poller = createNotificationPoller({
      intervalMs: NOTIFICATION_POLL_INTERVAL_MS,
      documentRef: document,
      refresh: (signal) => load({ signal, background: true }),
    });
    pollRunRef.current = poller;
    load();
    return () => {
      pollRunRef.current = null;
      poller.stop();
    };
  }, [category, read, page, manualRefresh]);

  async function markRead(id) {
    setBusyId(id);
    try {
      await markAdminNotificationRead(id);
      const target = data?.notifications?.find((item) => item.id === id);
      setData((current) => current ? ({
        ...current,
        unreadCount: decrementUnreadCount(current.unreadCount, target),
        notifications: read === 'unread'
          ? current.notifications.filter((item) => item.id !== id)
          : current.notifications.map((item) => item.id === id ? { ...item, isRead: true } : item),
      }) : current);
      window.dispatchEvent(new Event('glamour:notifications-changed'));
    } catch (markError) {
      setError(markError.message);
    } finally {
      setBusyId('');
    }
  }

  async function markAllRead() {
    setBusyId('all');
    setError('');
    try {
      await markAllAdminNotificationsRead();
      setData((current) => current ? ({
        ...current,
        unreadCount: clearUnreadCount(),
        notifications: read === 'unread' ? [] : current.notifications.map((item) => ({ ...item, isRead: true })),
      }) : current);
      window.dispatchEvent(new Event('glamour:notifications-changed'));
    } catch (markError) {
      setError(markError.message);
    } finally {
      setBusyId('');
    }
  }

  async function submitAlert(event) {
    event.preventDefault();
    setCreateError('');
    if (!createForm.title.trim() || !createForm.message.trim()) {
      setCreateError('Enter a title and message.');
      return;
    }
    setCreateBusy(true);
    try {
      await createAdminNotification(createForm);
      setCreateForm({ title: '', message: '' });
      setCreateOpen(false);
      setPage(1);
      await load();
    } catch (createErrorValue) {
      setCreateError(createErrorValue.message);
    } finally {
      setCreateBusy(false);
    }
  }

  const notifications = data?.notifications || [];
  const pages = data?.pagination?.pages || 1;

  return <div className="notifications-page">
    <header className="notifications-heading">
      <div className="notifications-heading-icon"><Bell size={30} /></div>
      <div><h1>Notifications & Alerts</h1><p>Verified order, payment and inventory events</p></div>
      <div className="notifications-heading-actions">
        <button type="button" className="notifications-refresh" disabled={refreshing} onClick={() => { setManualRefresh((value) => value + 1); }}><RefreshCw size={16} />{refreshing ? 'Refreshing…' : 'Refresh'}</button>
        {hasPermission(admin, 'notifications:manage') && <button type="button" className="notifications-create-alert" onClick={() => setCreateOpen(true)}>Create alert</button>}
        <button type="button" className="notifications-mark-all" disabled={busyId === 'all' || !data?.unreadCount} onClick={markAllRead}><CheckCheck size={17} />{busyId === 'all' ? 'Marking…' : 'Mark all as read'}</button>
      </div>
    </header>

    <div className="notifications-filters">
      <label>Category<select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}><option value="ALL">All categories</option><option value="NEW_ORDER">New orders</option><option value="ORDER_STATUS">Order updates</option><option value="LOW_STOCK">Low stock</option><option value="OUT_OF_STOCK">Out of stock</option><option value="PAYMENT_STATUS">Payment updates</option><option value="ADMIN">Administrative</option></select></label>
      <label>Status<select value={read} onChange={(event) => { setRead(event.target.value); setPage(1); }}><option value="all">All notifications</option><option value="unread">Unread</option><option value="read">Read</option></select></label>
    </div>

    {loading ? <p className="notifications-state" role="status">Loading notifications…</p> : error ? <div className="notifications-state notifications-error" role="alert"><p>{error}</p><button type="button" onClick={load}>Retry</button></div> : notifications.length ? <div className="notifications-list">
      {notifications.map((item) => {
        const Icon = categoryIcons[item.category] || Bell;
        return <article className={`notification-item ${item.isRead ? '' : 'is-unread'}`} key={item.id}>
          <span className="notification-item-icon"><Icon size={20} /></span>
          <div className="notification-item-copy"><div><strong>{item.title}</strong><time>{displayDate(item.createdAt)}</time></div><p>{item.message}</p></div>
          {!item.isRead && <button type="button" className="notification-read-button" disabled={busyId === item.id} onClick={() => markRead(item.id)}>{busyId === item.id ? 'Saving…' : 'Mark read'}</button>}
        </article>;
      })}
    </div> : <p className="notifications-state">No notifications match this filter.</p>}

    {!loading && !error && notifications.length > 0 && <div className="notifications-pagination"><span>{data?.pagination?.total || 0} notifications</span><div><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>{page} / {pages}</span><button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>}
    {createOpen && <div className="notifications-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !createBusy) setCreateOpen(false); }}><form className="notifications-modal" onSubmit={submitAlert}><h2>Create administrative alert</h2><label>Title<input maxLength={120} value={createForm.title} onChange={(event) => setCreateForm((current) => ({ ...current, title: event.target.value }))} /></label><label>Message<textarea maxLength={300} rows={4} value={createForm.message} onChange={(event) => setCreateForm((current) => ({ ...current, message: event.target.value }))} /></label>{createError && <p role="alert" className="notifications-modal-error">{createError}</p>}<div><button type="button" disabled={createBusy} onClick={() => setCreateOpen(false)}>Cancel</button><button type="submit" disabled={createBusy}>{createBusy ? 'Creating…' : 'Create alert'}</button></div></form></div>}
  </div>;
}
