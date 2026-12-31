import test from 'node:test';
import assert from 'node:assert/strict';
import { getVisibleAdminNavigation, resolveAdminSectionFromHash } from './adminSectionNavigation.js';

const navItems = [
  { label: 'Orders', href: '#orders', permission: 'orders:read' },
  { label: 'Dashboard', href: '#dashboard', permission: 'dashboard:read' },
];

test('direct and refreshed Orders hash selects Orders only for an authorized session', () => {
  const owner = { role: 'OWNER', permissions: ['orders:read', 'dashboard:read'] };
  const cashier = { role: 'CASHIER', permissions: ['orders:read'] };
  const kitchen = { role: 'KITCHEN', permissions: ['kitchen:read'] };
  assert.equal(resolveAdminSectionFromHash('#orders', owner, navItems, 'Dashboard'), 'Orders');
  assert.equal(resolveAdminSectionFromHash('#orders', cashier, navItems, 'POS Billing'), 'Orders');
  assert.equal(resolveAdminSectionFromHash('#orders', kitchen, navItems, 'Kitchen Display'), 'Kitchen Display');
  assert.equal(resolveAdminSectionFromHash('', owner, navItems, 'Dashboard'), 'Dashboard');
});

test('cashier navigation contains only its existing POS Billing and Orders permissions', () => {
  const cashier = { role: 'CASHIER', permissions: ['pos:use', 'orders:read', 'orders:status'] };
  const items = [
    { label: 'POS Billing', href: '#pos', permission: 'pos:use' },
    { label: 'Orders', href: '#orders', permission: 'orders:read' },
    { label: 'Kitchen Display', href: '#kitchen', permission: 'kitchen:read' },
    { label: 'Inventory', href: '#inventory', permission: 'inventory:read' },
    { label: 'Staff Management', href: '#staff', permission: 'staff:read' },
    { label: 'Reports & Analytics', href: '#reports', permission: 'reports:read' },
  ];
  assert.deepEqual(getVisibleAdminNavigation(cashier, items).map((item) => item.label), ['POS Billing', 'Orders']);
});

test('manager navigation exposes the approved operational modules and excludes owner controls', () => {
  const manager = { role: 'MANAGER', permissions: [
    'dashboard:read', 'pos:use', 'orders:read', 'kitchen:read', 'menu:read', 'customers:read', 'inventory:read',
    'reports:read', 'staff:read', 'notifications:read', 'contact:read',
  ] };
  const items = [
    { label: 'Dashboard', href: '#dashboard', permission: 'dashboard:read' },
    { label: 'POS Billing', href: '#pos', permission: 'pos:use' },
    { label: 'Orders', href: '#orders', permission: 'orders:read' },
    { label: 'Kitchen Display', href: '#kitchen', permission: 'kitchen:read' },
    { label: 'Menu Management', href: '#products', permission: 'menu:read' },
    { label: 'Categories', href: '#products', permission: 'menu:read' },
    { label: 'Customers', href: '#customers', permission: 'customers:read' },
    { label: 'Inventory', href: '#inventory', permission: 'inventory:read' },
    { label: 'Sales & Revenue', href: '#sales', permission: 'reports:read' },
    { label: 'Reports & Analytics', href: '#reports', permission: 'reports:read' },
    { label: 'Staff Management', href: '#staff', permission: 'staff:read' },
    { label: 'User Management', href: '#users', permission: 'users:manage' },
    { label: 'Notifications', href: '#notifications', permission: 'notifications:read' },
    { label: 'Settings', href: '#settings', permission: 'settings:read' },
    { label: 'Contact Enquiries', href: '#contact', permission: 'contact:read' },
  ];
  assert.deepEqual(getVisibleAdminNavigation(manager, items).map((item) => item.label), [
    'Dashboard', 'POS Billing', 'Orders', 'Kitchen Display', 'Menu Management', 'Categories', 'Customers',
    'Inventory', 'Sales & Revenue', 'Reports & Analytics', 'Staff Management', 'Notifications', 'Contact Enquiries',
  ]);
  assert.equal(resolveAdminSectionFromHash('#users', manager, items, 'Dashboard'), 'Dashboard');
  assert.equal(resolveAdminSectionFromHash('#settings', manager, items, 'Dashboard'), 'Dashboard');
});
