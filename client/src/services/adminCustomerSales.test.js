import test from 'node:test';
import assert from 'node:assert/strict';
import { getAdminCustomerOrders, getAdminCustomers, getAdminSalesReport, getAdminNotifications, getAdminUnreadNotificationCount, markAdminNotificationRead, markAllAdminNotificationsRead, createAdminNotification } from './adminWorkspace.js';
import { clearUnreadCount, createNotificationPoller, decrementUnreadCount, mergeNotifications } from './notificationPolling.js';

const response = (body, status = 200) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

async function withFetch(run) {
  const previousFetch = globalThis.fetch;
  const previousWindow = globalThis.window;
  const calls = [];
  globalThis.window = { location: { origin: 'http://test.local' }, dispatchEvent() {} };
  globalThis.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    return response({ ok: true });
  };
  try { await run(calls); }
  finally { globalThis.fetch = previousFetch; globalThis.window = previousWindow; }
}

test('customer and sales services use the protected admin API and encode query values', async () => {
  await withFetch(async (calls) => {
    await getAdminCustomers({ page: 2, search: 'A & B' });
    await getAdminCustomerOrders('91/234', { page: 3 });
    await getAdminSalesReport({ period: 'custom', from: '2024-01-01', to: '2024-01-31' });
    assert.equal(calls[0].url.pathname, '/api/admin/customers');
    assert.equal(calls[0].url.searchParams.get('search'), 'A & B');
    assert.match(calls[1].url.pathname, /91%2F234\/orders$/);
    assert.equal(calls[2].url.pathname, '/api/admin/sales');
    assert.equal(calls[2].url.searchParams.get('period'), 'custom');
    assert.equal(calls.every(({ options }) => options.credentials === 'include'), true);
  });
});

test('customer and sales services surface API errors rather than replacing them with local data', async () => {
  const previousFetch = globalThis.fetch;
  const previousWindow = globalThis.window;
  globalThis.window = { location: { origin: 'http://test.local' }, dispatchEvent() {} };
  globalThis.fetch = async () => response({ message: 'Sales data could not be loaded.' }, 500);
  try {
    await assert.rejects(getAdminSalesReport({ period: '30d' }), /Sales data could not be loaded/);
  } finally { globalThis.fetch = previousFetch; globalThis.window = previousWindow; }
});

test('notification services use protected admin endpoints and encode notification ids', async () => {
  await withFetch(async (calls) => {
    await getAdminNotifications({ page: 2, limit: 5, category: 'LOW_STOCK', read: 'unread' });
    await getAdminUnreadNotificationCount();
    await markAdminNotificationRead('notice/123');
    await markAllAdminNotificationsRead();
    await createAdminNotification({ title: 'Maintenance', message: 'Service window begins tonight.' });
    assert.equal(calls[0].url.pathname, '/api/admin/notifications');
    assert.equal(calls[0].url.searchParams.get('category'), 'LOW_STOCK');
    assert.equal(calls[1].url.pathname, '/api/admin/notifications/unread-count');
    assert.match(calls[2].url.pathname, /notice%2F123\/read$/);
    assert.equal(calls[2].options.method, 'PATCH');
    assert.equal(calls[3].url.pathname, '/api/admin/notifications/read-all');
    assert.equal(calls[3].options.method, 'PATCH');
    assert.equal(calls[4].url.pathname, '/api/admin/notifications');
    assert.equal(calls[4].options.method, 'POST');
  });
});

test('notification polling merges duplicates and prevents overlapping refreshes', async () => {
  const merged = mergeNotifications([{ id: 'n1', title: 'Old' }], [
    { id: 'n1', title: 'New' },
    { id: 'n2', title: 'Second' },
  ]);
  assert.deepEqual(merged.map((item) => item.id), ['n1', 'n2']);
  assert.equal(merged[0].title, 'New');

  let running = false;
  let calls = 0;
  const poller = createNotificationPoller({
    intervalMs: 30_000,
    documentRef: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    refresh: async () => {
      if (running) throw new Error('Overlapping refresh');
      running = true;
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      running = false;
    },
  });
  await Promise.all([poller.run(), poller.run()]);
  assert.equal(calls, 1);
  poller.stop();
});

test('notification polling skips hidden tabs and cleans visibility listeners', async () => {
  const listeners = new Map();
  const documentRef = {
    visibilityState: 'hidden',
    addEventListener(name, handler) { listeners.set(name, handler); },
    removeEventListener(name) { listeners.delete(name); },
  };
  let calls = 0;
  const poller = createNotificationPoller({
    documentRef,
    refresh: async () => { calls++; },
  });
  await poller.run();
  assert.equal(calls, 0);
  documentRef.visibilityState = 'visible';
  await listeners.get('visibilitychange')();
  assert.equal(calls, 1);
  poller.stop();
  assert.equal(listeners.size, 0);
});

test('mark-read count updates are idempotent and mark-all clears unread count', () => {
  assert.equal(decrementUnreadCount(3, { isRead: false }), 2);
  assert.equal(decrementUnreadCount(3, { isRead: true }), 3);
  assert.equal(decrementUnreadCount(0, { isRead: false }), 0);
  assert.equal(clearUnreadCount(), 0);
});
