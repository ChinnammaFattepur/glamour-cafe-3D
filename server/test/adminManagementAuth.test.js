import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { hashPassword } from '../src/auth/adminSecurity.js';
import { AdminUser } from '../src/models/AdminUser.js';
import { MenuCategory } from '../src/models/MenuCategory.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { createAdminAuthRouter } from '../src/routes/adminAuth.js';
import { createAdminManagementRouter } from '../src/routes/adminManagement.js';
import { createAdminWorkspaceRouter } from '../src/routes/adminWorkspace.js';

test('login cookie reaches categories and OWNER/MANAGER writes retain RBAC', async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  const previousFindOne = AdminUser.findOne;
  const previousFindById = AdminUser.findById;
  const previousFind = MenuCategory.find;
  const previousCreate = MenuCategory.create;
  const previousCountDocuments = MenuItem.countDocuments;
  const previousAggregate = MenuItem.aggregate;
  const secret = 'management-cookie-test-secret-with-more-than-32-bytes';
  process.env.ADMIN_JWT_SECRET = secret;

  const passwordHash = await hashPassword('integration-password-123');
  const admins = new Map(['OWNER', 'MANAGER', 'STAFF'].map((role) => [role.toLowerCase(), {
    _id: `${role.toLowerCase()}-1`, id: `${role.toLowerCase()}-1`, name: `${role} User`, email: `${role.toLowerCase()}@test.local`,
    passwordHash, role, isActive: true, sessionVersion: 1, async save() {},
  }]));
  AdminUser.findOne = (query) => ({
    select: async () => [...admins.values()].find((admin) => admin.email === query.email) || null,
  });
  AdminUser.findById = (id) => ({
    select() { return this; },
    lean: async () => [...admins.values()].find((admin) => admin._id === id) || null,
  });
  MenuCategory.find = () => ({
    sort() { return this; },
    lean: async () => [{ _id: 'bakery-id', name: 'Bakery', description: '', image: '', isActive: true, createdAt: new Date() }],
  });
  MenuCategory.create = async (category) => ({ ...category, createdAt: new Date() });
  MenuItem.countDocuments = async () => 0;
  MenuItem.aggregate = async () => [];
  const staffRecord = {
    _id: 'abcdefabcdefabcdefabcdef', employeeId: 'EMP-12', name: 'Cafe Staff',
    email: 'private@example.test', phone: '+91 98765 43210', role: 'Barista',
    shift: 'Morning', status: 'ACTIVE', joinedAt: new Date('2026-01-01T00:00:00Z'),
    attendance: { status: 'PRESENT', date: new Date('2026-12-29T00:00:00Z') },
  };
  let staffFindFilter;
  const staffMembers = {
    find(filter) {
      staffFindFilter = filter;
      let skip = 0;
      let limit = Infinity;
      const result = {
        sort() { return this; },
        skip(value) { skip = value; return this; },
        limit(value) { limit = value; return this; },
        lean: async () => [staffRecord].slice(skip, skip + limit),
      };
      return result;
    },
    countDocuments: async () => 1,
    findById: () => ({ lean: async () => staffRecord }),
  };

  const app = express();
  app.use(express.json());
  app.use('/api/admin/auth', createAdminAuthRouter({ allowedOrigins: ['http://localhost:5173'] }));
  app.use('/api/admin/management', createAdminManagementRouter({ allowedOrigins: ['http://localhost:5173'] }));
  app.use('/api/admin/workspace', createAdminWorkspaceRouter({
    allowedOrigins: ['http://localhost:5173'],
    staffMembers,
  }));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
  const login = async (role) => {
    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: `${role.toLowerCase()}@test.local`, password: 'integration-password-123' }),
    });
    assert.equal(response.status, 200);
    const setCookie = response.headers.getSetCookie()[0];
    assert.match(setCookie, /^glamour_admin_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Path=\/api\/admin/i);
    const cookie = setCookie.split(';', 1)[0];
    return { admin: await response.json(), cookie };
  };

  try {
    for (const role of ['OWNER', 'MANAGER']) {
      const session = await login(role);
      assert.equal(session.admin.admin.role, role);
      const verified = await fetch(`${baseUrl}/auth/session`, { headers: { Cookie: session.cookie } });
      assert.equal(verified.status, 200);
      const categories = await fetch(`${baseUrl}/management/categories`, { headers: { Cookie: session.cookie } });
      assert.equal(categories.status, 200);
      assert.equal((await categories.json()).categories[0].id, 'bakery-id');

      const staffDirectory = await fetch(`${baseUrl}/workspace/staff?page=1000`, { headers: { Cookie: session.cookie } });
      assert.equal(staffDirectory.status, 200);
      const staffData = await staffDirectory.json();
      assert.equal(staffData.pagination.page, 1000);
      const firstStaffPage = await fetch(`${baseUrl}/workspace/staff?page=1`, { headers: { Cookie: session.cookie } });
      const firstStaffData = await firstStaffPage.json();
      assert.equal(firstStaffData.items[0].email, 'private@example.test');
      assert.equal(firstStaffData.items[0].phone, '+91 98765 43210');
      const staffDetail = await fetch(`${baseUrl}/workspace/staff/${staffRecord._id}`, { headers: { Cookie: session.cookie } });
      assert.equal((await staffDetail.json()).staff.email, 'private@example.test');

      const created = await fetch(`${baseUrl}/management/categories`, {
        method: 'POST',
        headers: {
          Cookie: session.cookie,
          Origin: 'http://localhost:5173',
          'X-Glamour-Admin': '1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: `Allowed ${role}`, description: 'Test category' }),
      });
      assert.equal(created.status, 201);
    }

    const anonymous = await fetch(`${baseUrl}/management/categories`);
    assert.equal(anonymous.status, 401);

    const staff = await login('STAFF');
    const staffDirectory = await fetch(`${baseUrl}/workspace/staff?search=private%40example.test`, {
      headers: { Cookie: staff.cookie },
    });
    assert.equal(staffDirectory.status, 200);
    const staffData = await staffDirectory.json();
    assert.equal(Object.hasOwn(staffData.items[0], 'email'), false);
    assert.equal(Object.hasOwn(staffData.items[0], 'phone'), false);
    assert.deepEqual(staffFindFilter.$or.map((entry) => Object.keys(entry)[0]), ['name', 'employeeId', 'role']);
    const staffDetail = await fetch(`${baseUrl}/workspace/staff/${staffRecord._id}`, { headers: { Cookie: staff.cookie } });
    const staffDetailData = await staffDetail.json();
    assert.equal(staffDetail.status, 200);
    assert.equal(Object.hasOwn(staffDetailData.staff, 'email'), false);
    assert.equal(Object.hasOwn(staffDetailData.staff, 'phone'), false);
    const overLimitPage = await fetch(`${baseUrl}/workspace/staff?page=1001`, { headers: { Cookie: staff.cookie } });
    assert.equal(overLimitPage.status, 400);

    const forbidden = await fetch(`${baseUrl}/management/categories`, {
      method: 'POST',
      headers: {
        Cookie: staff.cookie,
        Origin: 'http://localhost:5173',
        'X-Glamour-Admin': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Staff category', description: 'Must be forbidden' }),
    });
    assert.equal(forbidden.status, 403);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
    AdminUser.findOne = previousFindOne;
    AdminUser.findById = previousFindById;
    MenuCategory.find = previousFind;
    MenuCategory.create = previousCreate;
    MenuItem.countDocuments = previousCountDocuments;
    MenuItem.aggregate = previousAggregate;
  }
});
