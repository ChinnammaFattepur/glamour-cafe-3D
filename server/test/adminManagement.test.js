import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryInput, menuInput } from '../src/routes/adminManagement.js';
import { requireAdminCsrf, requireRole } from '../src/middleware/adminAuth.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { MenuCategory } from '../src/models/MenuCategory.js';
import { settingsInput, staffInput } from '../src/routes/adminWorkspace.js';
import { reportDateRange } from '../src/routes/adminReports.js';

test('menu create input validates required fields and trims values', () => {
  const result = menuInput({ name: '  Latte ', description: '  Milk coffee  ', price: 180, categoryId: null });
  assert.equal(result.error, undefined);
  assert.equal(result.value.name, 'Latte');
  assert.equal(result.value.description, 'Milk coffee');
  assert.equal(result.value.isActive, true);
  assert.equal(result.value.isFeatured, false);
  assert.equal(result.value.categoryId, null);
});

test('menu input rejects invalid prices and missing descriptions', () => {
  assert.match(menuInput({ name: 'Coffee', description: 'Drink', price: -1 }).error, /Price/);
  assert.match(menuInput({ name: 'Coffee', description: '', price: 10 }).error, /Description/);
});

test('partial menu update only accepts recognized boolean and category fields', () => {
  assert.deepEqual(menuInput({ isFeatured: true, categoryId: null }, true).value, { isFeatured: true, categoryId: null });
  assert.match(menuInput({ isActive: 'true' }, true).error, /boolean/);
});

test('menu input accepts unique supplemental gallery paths and rejects duplicates or invalid entries', () => {
  const parsed = menuInput({ gallery: [' /gallery/angle-one.jpg ', '/gallery/angle-two.jpg'] }, true);
  assert.deepEqual(parsed.value, { gallery: ['/gallery/angle-one.jpg', '/gallery/angle-two.jpg'] });
  assert.match(menuInput({ gallery: ['/gallery/one.jpg', '/gallery/one.jpg'] }, true).error, /unique/i);
  assert.match(menuInput({ gallery: [''] }, true).error, /valid/i);
  assert.match(menuInput({ gallery: Array(5).fill('/gallery/extra.jpg') }, true).error, /four/i);
});

test('category input normalizes duplicate key and checks status', () => {
  const result = categoryInput({ name: '  Cold Beverages ', description: '  Chilled drinks ' });
  assert.equal(result.value.name, 'Cold Beverages');
  assert.equal(result.value.nameKey, 'cold beverages');
  assert.equal(result.value.description, 'Chilled drinks');
  assert.equal(result.value.isActive, true);
  assert.match(categoryInput({ name: 'Tea', isActive: 1 }).error, /status/);
});

test('models define optional menu metadata and category timestamps', () => {
  const item = new MenuItem({ _id: 'item-1', name: 'Coffee', description: 'Cup', price: 10 });
  assert.equal(item.categoryId, null);
  assert.equal(item.isFeatured, false);
  assert.equal(item.isActive, true);
  assert.equal(item.gallery, undefined);
  assert.deepEqual(new MenuItem({ _id: 'item-2', name: 'Coffee', description: 'Cup', price: 10, gallery: ['/gallery/angle.jpg'] }).gallery, ['/gallery/angle.jpg']);
  const category = new MenuCategory({ _id: 'category-1', name: 'Coffee', nameKey: 'coffee' });
  assert.equal(category.isActive, true);
  assert.equal(category.description, '');
});

test('role middleware grants owner and manager writes, and rejects staff writes', () => {
  function invoke(role, allowed) {
    let statusCode = 200;
    let nextCalled = false;
    const res = { status(code) { statusCode = code; return this; }, json() { return this; } };
    requireRole(...allowed)({ admin: { role } }, res, () => { nextCalled = true; });
    return { statusCode, nextCalled };
  }
  assert.deepEqual(invoke('OWNER', ['OWNER', 'MANAGER']), { statusCode: 200, nextCalled: true });
  assert.deepEqual(invoke('MANAGER', ['OWNER', 'MANAGER']), { statusCode: 200, nextCalled: true });
  assert.deepEqual(invoke('STAFF', ['OWNER', 'MANAGER']), { statusCode: 403, nextCalled: false });
  assert.deepEqual(invoke('MANAGER', ['OWNER']), { statusCode: 403, nextCalled: false });
});

test('CSRF middleware requires allowed origin and admin marker', () => {
  const middleware = requireAdminCsrf(['http://localhost:5173']);
  let passed = false;
  const res = { status(code) { this.code = code; return this; }, json() { return this; } };
  middleware({ get: (header) => header === 'Origin' ? 'http://localhost:5173' : '1' }, res, () => { passed = true; });
  assert.equal(passed, true);
  passed = false;
  middleware({ get: (header) => header === 'Origin' ? 'https://bad.test' : '1' }, res, () => { passed = true; });
  assert.equal(passed, false);
  assert.equal(res.code, 403);
});

test('staff input normalizes identity fields and rejects invalid role or contact data', () => {
  const result = staffInput({ name: '  Asha Rao ', employeeId: 'emp-12', email: ' ASHA@example.com ', phone: '+91 98765 43210', role: 'Barista', shift: '08:00–16:00', status: 'active', joinedAt: '2026-12-01' });
  assert.equal(result.error, undefined);
  assert.equal(result.value.name, 'Asha Rao');
  assert.equal(result.value.employeeId, 'EMP-12');
  assert.equal(result.value.email, 'asha@example.com');
  assert.equal(result.value.status, 'ACTIVE');
  assert.match(staffInput({ name: 'No', email: 'bad', phone: '12', role: 'Unknown', shift: 'x' }).error, /email|phone|role/i);
  assert.deepEqual(staffInput({ status: 'INACTIVE' }, true).value, { status: 'INACTIVE' });
});

test('settings input validates fields and accepts only supported URL, currency and time formats', () => {
  assert.deepEqual(settingsInput('general', { cafeName: 'Glamour Cafe', email: 'owner@example.com', phone: '+91 98765 43210' }).value, { cafeName: 'Glamour Cafe', email: 'owner@example.com', phone: '+91 98765 43210' });
  assert.match(settingsInput('general', { website: 'javascript:alert(1)' }).error, /website/i);
  assert.match(settingsInput('hours', { weekdayOpen: '25:00' }).error, /weekdayOpen/i);
  assert.match(settingsInput('socialLinks', { instagram: 'http://example.com' }).error, /instagram/i);
  assert.match(settingsInput('branding', { logoPath: '/../../private.png' }).error, /logoPath/i);
});

test('report date ranges are UTC, validated, and bounded to one year', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const range = reportDateRange({ period: '7d' }, now);
  assert.equal(range.start.toISOString(), '2026-12-18T00:00:00.000Z');
  assert.equal(range.end.toISOString(), '2026-12-24T23:59:59.999Z');
  assert.match(reportDateRange({ period: 'wrong' }, now).error, /period/i);
  assert.match(reportDateRange({ period: '30d', from: '2024-01-01', to: '2026-12-01' }, now).error, /one year/i);
});
