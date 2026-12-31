import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ordersManagementPath = path.join(__dirname, 'OrdersManagement.jsx');

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children !== undefined) findElements(node.props.children, predicate, out);
  return out;
}

async function buildOrdersHarness() {
  const wrapperCode = `
    import OrdersManagement, { ConfirmDialog, OrderDetailsModal } from ${JSON.stringify(ordersManagementPath)};
    import { __mock } from '../../services/adminOrders.js';
    import { __harness } from 'react';
    export { OrdersManagement, ConfirmDialog, OrderDetailsModal, __harness, __mock };
  `;
  const virtualReactPlugin = {
    name: 'virtual-react-and-stubs',
    setup(build) {
      build.onResolve({ filter: /^react$/ }, () => ({ path: 'virtual-react', namespace: 'virtual' }));
      build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: 'virtual-lucide', namespace: 'virtual' }));
      build.onResolve({ filter: /\.css$/ }, () => ({ path: 'virtual-css', namespace: 'virtual' }));
      build.onResolve({ filter: /adminOrders\.js$/ }, () => ({ path: 'virtual-admin-orders', namespace: 'virtual' }));
      build.onResolve({ filter: /adminFeatures\.js$/ }, () => ({ path: 'virtual-admin-features', namespace: 'virtual' }));
      build.onResolve({ filter: /adminFeatureUtils\.js$/ }, () => ({ path: 'virtual-admin-feature-utils', namespace: 'virtual' }));

      build.onLoad({ filter: /^virtual-react$/, namespace: 'virtual' }, () => ({
        contents: `
          export const __harness = {
            states: [],
            effects: [],
            callbacks: [],
            hookIndex: 0,
            effectIndex: 0,
            callbackIndex: 0,
            reset() {
              this.states = [];
              this.effects = [];
              this.callbacks = [];
              this.hookIndex = 0;
              this.effectIndex = 0;
              this.callbackIndex = 0;
            },
            render(fn, props) {
              this.hookIndex = 0;
              this.effectIndex = 0;
              this.callbackIndex = 0;
              let tree = fn(props);
              let flushed = false;
              for (const eff of this.effects) {
                if (eff && typeof eff.pending === 'function') {
                  const run = eff.pending;
                  eff.pending = null;
                  run();
                  flushed = true;
                }
              }
              if (flushed) {
                this.hookIndex = 0;
                this.effectIndex = 0;
                this.callbackIndex = 0;
                tree = fn(props);
              }
              return tree;
            },
          };
          export function createElement(type, props, ...children) {
            const flatChildren = children.length === 1 ? children[0] : children;
            return { type, props: { ...(props || {}), ...(children.length ? { children: flatChildren } : {}) } };
          }
          export const Fragment = Symbol('Fragment');
          export function useState(initial) {
            const idx = __harness.hookIndex++;
            if (!(idx in __harness.states)) {
              __harness.states[idx] = typeof initial === 'function' ? initial() : initial;
            }
            const setState = (next) => {
              __harness.states[idx] = typeof next === 'function' ? next(__harness.states[idx]) : next;
            };
            return [__harness.states[idx], setState];
          }
          export function useRef(initial) {
            const idx = __harness.hookIndex++;
            if (!(idx in __harness.states)) __harness.states[idx] = { current: initial };
            return __harness.states[idx];
          }
          export function useEffect(fn, deps) {
            const idx = __harness.effectIndex++;
            const prev = __harness.effects[idx];
            const changed = !prev || !deps || deps.length !== prev.deps.length
              || deps.some((dep, i) => !Object.is(dep, prev.deps[i]));
            if (changed) {
              __harness.effects[idx] = { deps: deps || [], pending: fn };
            }
          }
          export function useCallback(fn, deps) {
            const idx = __harness.callbackIndex++;
            const previous = __harness.callbacks[idx];
            const changed = !previous || !deps || deps.length !== previous.deps.length
              || deps.some((dep, i) => !Object.is(dep, previous.deps[i]));
            if (changed) __harness.callbacks[idx] = { deps: deps || [], fn };
            return __harness.callbacks[idx].fn;
          }
          export default { createElement, Fragment, useState, useRef, useEffect, useCallback };
        `,
        loader: 'js',
      }));

      build.onLoad({ filter: /^virtual-lucide$/, namespace: 'virtual' }, () => ({
        contents: `
          const icon = () => null;
          export const AlertTriangle = icon;
          export const ArrowDownRight = icon;
          export const ArrowLeft = icon;
          export const ArrowRight = icon;
          export const ArrowUpRight = icon;
          export const Boxes = icon;
          export const CalendarDays = icon;
          export const Check = icon;
          export const CheckCircle2 = icon;
          export const ChefHat = icon;
          export const ChevronDown = icon;
          export const Clock3 = icon;
          export const Coffee = icon;
          export const CreditCard = icon;
          export const Eye = icon;
          export const History = icon;
          export const MapPin = icon;
          export const PackageCheck = icon;
          export const Phone = icon;
          export const RefreshCw = icon;
          export const Printer = icon;
          export const Receipt = icon;
          export const RotateCcw = icon;
          export const Search = icon;
          export const ShieldCheck = icon;
          export const ShoppingCart = icon;
          export const Store = icon;
          export const Truck = icon;
          export const User = icon;
          export const X = icon;
          export const XCircle = icon;
        `,
        loader: 'js',
      }));

      build.onLoad({ filter: /^virtual-admin-orders$/, namespace: 'virtual' }, () => ({
        contents: `
          export const __mock = { result: { orders: [], pagination: { page: 1, limit: 10, total: 0, pages: 1 }, statusCounts: null, summary: null }, error: null };
          export async function getAdminOrders() { if (__mock.error) throw __mock.error; return __mock.result; }
          export async function getAdminOrder() { throw new Error('not configured in render test'); }
          export async function updateOrderPayment() { throw new Error('not configured in render test'); }
          export async function updateOrderStatus() { throw new Error('not configured in render test'); }
        `,
        loader: 'js',
      }));
      build.onLoad({ filter: /^virtual-admin-features$/, namespace: 'virtual' }, () => ({
        contents: `
          export async function getOrderPaymentHistory() { return { payments: [], page: 1, limit: 10, total: 0 }; }
          export async function getOrderReceipt() { return null; }
        `,
        loader: 'js',
      }));
      build.onLoad({ filter: /^virtual-admin-feature-utils$/, namespace: 'virtual' }, () => ({
        contents: `export function formatMinorUnits(amount) { return String(amount || 0); }`,
        loader: 'js',
      }));

      build.onLoad({ filter: /^virtual-css$/, namespace: 'virtual' }, () => ({
        contents: '',
        loader: 'js',
      }));
    },
  };

  const result = await esbuild.build({
    stdin: { contents: wrapperCode, resolveDir: __dirname, loader: 'jsx' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    define: { 'import.meta.env': '{}' },
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    plugins: [virtualReactPlugin],
  });

  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

const sampleOrderA = {
  id: 'ord-a',
  orderNumber: 'GC-101',
  channel: 'ONLINE',
  customer: { name: 'Asha', phone: '9876543210' },
  fulfillment: 'PICKUP',
  items: [{ productId: 'chai', name: 'Masala Chai', unitPrice: 120, quantity: 1 }],
  total: 120,
  payment: { method: 'PAY_AT_CAFE', status: 'PAID' },
  status: 'CONFIRMED',
  statusHistory: [],
  createdAt: '2026-12-30T10:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
};

const sampleOrderB = {
  ...sampleOrderA,
  id: 'ord-b',
  orderNumber: 'GC-102',
  customer: { name: 'Vikram', phone: '9123456789' },
  total: 240,
};

test('ConfirmDialog resets notes when cancelled, closed, reopened, or switched between orders', async () => {
  const { ConfirmDialog, __harness } = await buildOrdersHarness();
  __harness.reset();

  const confirmedNotes = [];
  let cancelledCount = 0;

  // 1. Open ConfirmDialog for order A and type an audit note.
  let tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'cancel', order: sampleOrderA },
    busy: false,
    onCancel: () => { cancelledCount += 1; },
    onConfirm: (note) => confirmedNotes.push(note),
  });
  let [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, '');
  noteInput.props.onChange({ target: { value: 'Customer requested cancellation' } });

  tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'cancel', order: sampleOrderA },
    busy: false,
    onCancel: () => { cancelledCount += 1; },
    onConfirm: (note) => confirmedNotes.push(note),
  });
  [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, 'Customer requested cancellation');

  // 2. Dismiss via Go Back -> note clears and never leaks when reopened for order A.
  const [goBackBtn] = findElements(
    tree,
    (node) => node.type === 'button' && node.props?.children === 'Go Back',
  );
  goBackBtn.props.onClick();
  assert.equal(cancelledCount, 1);

  tree = __harness.render(ConfirmDialog, {
    dialog: null,
    busy: false,
    onCancel: () => { cancelledCount += 1; },
    onConfirm: (note) => confirmedNotes.push(note),
  });
  assert.equal(tree, null);

  tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'cancel', order: sampleOrderA },
    busy: false,
    onCancel: () => { cancelledCount += 1; },
    onConfirm: (note) => confirmedNotes.push(note),
  });
  [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, '');

  // Confirm without typing after reopen -> submitted note must be empty, not stale.
  const [confirmCancelBtn] = findElements(
    tree,
    (node) => node.type === 'button' && node.props?.children === 'Confirm Cancellation',
  );
  confirmCancelBtn.props.onClick();
  assert.deepEqual(confirmedNotes, ['']);

  // 3. Type a note on order A, then switch directly to order B / refund -> note must reset.
  noteInput.props.onChange({ target: { value: 'Leak risk note' } });
  tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'cancel', order: sampleOrderA },
    busy: false,
    onCancel: () => {},
    onConfirm: (note) => confirmedNotes.push(note),
  });
  assert.equal(findElements(tree, (node) => node.type === 'input')[0].props.value, 'Leak risk note');

  tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'refund', order: sampleOrderB },
    busy: false,
    onCancel: () => {},
    onConfirm: (note) => confirmedNotes.push(note),
  });
  [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, '');

  const [confirmRefundBtn] = findElements(
    tree,
    (node) => node.type === 'button' && node.props?.children === 'Confirm Refund',
  );
  confirmRefundBtn.props.onClick();
  assert.deepEqual(confirmedNotes, ['', '']);
});

test('ConfirmDialog backdrop dismissal also clears the typed note', async () => {
  const { ConfirmDialog, __harness } = await buildOrdersHarness();
  __harness.reset();

  let cancelled = false;
  let tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'refund', order: sampleOrderA },
    busy: false,
    onCancel: () => { cancelled = true; },
    onConfirm: () => {},
  });
  findElements(tree, (node) => node.type === 'input')[0].props.onChange({ target: { value: 'Partial issue' } });
  tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'refund', order: sampleOrderA },
    busy: false,
    onCancel: () => { cancelled = true; },
    onConfirm: () => {},
  });
  const backdrop = tree;
  backdrop.props.onMouseDown({ target: backdrop, currentTarget: backdrop });
  assert.equal(cancelled, true);

  tree = __harness.render(ConfirmDialog, {
    dialog: { type: 'refund', order: sampleOrderA },
    busy: false,
    onCancel: () => {},
    onConfirm: () => {},
  });
  assert.equal(findElements(tree, (node) => node.type === 'input')[0].props.value, '');
});

test('OrderDetailsModal resets audit notes on close and when switching orders, while keeping note during same-order refresh', async () => {
  const { OrderDetailsModal, __harness } = await buildOrdersHarness();
  __harness.reset();

  const submitted = [];
  const baseProps = {
    loadingDetail: false,
    canManagePayment: true,
    canCancelOrders: true,
    canUpdateOperationalStatus: true,
    busy: false,
    onClose: () => {},
    onAdvanceStatus: (order, next, note) => submitted.push({ id: order.id, next, note }),
    onRequestCancel: () => {},
    onMarkPaid: () => {},
    onRequestRefund: () => {},
    onViewReceipt: () => {},
  };

  let tree = __harness.render(OrderDetailsModal, { ...baseProps, order: sampleOrderA });
  let [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, '');
  noteInput.props.onChange({ target: { value: 'Prep priority' } });

  // Refreshing details for the SAME order ID should preserve the note being typed.
  tree = __harness.render(OrderDetailsModal, { ...baseProps, order: { ...sampleOrderA, updatedAt: '2026-12-30T10:05:00.000Z' } });
  [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, 'Prep priority');

  // Switching to order B resets the note so order A's note cannot carry over.
  tree = __harness.render(OrderDetailsModal, { ...baseProps, order: sampleOrderB });
  [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, '');

  // Type a note on order B, close via close button, reopen order B -> note is cleared.
  noteInput.props.onChange({ target: { value: 'Closing test note' } });
  tree = __harness.render(OrderDetailsModal, { ...baseProps, order: sampleOrderB });
  const [closeBtn] = findElements(
    tree,
    (node) => node.type === 'button' && node.props?.['aria-label'] === 'Close order details',
  );
  closeBtn.props.onClick();

  tree = __harness.render(OrderDetailsModal, { ...baseProps, order: null });
  assert.equal(tree, null);

  tree = __harness.render(OrderDetailsModal, { ...baseProps, order: sampleOrderB });
  [noteInput] = findElements(tree, (node) => node.type === 'input');
  assert.equal(noteInput.props.value, '');
  assert.deepEqual(submitted, []);
});

test('OrdersManagement renders instead of throwing and shows loading, empty, and API error states', async () => {
  const { OrdersManagement, __harness, __mock } = await buildOrdersHarness();
  __harness.reset();
  const props = { admin: { id: 'owner-1', role: 'OWNER', permissions: ['orders:read', 'orders:status', 'orders:payment:manage', 'orders:receipt', 'orders:payment-history'] } };

  let tree;
  assert.doesNotThrow(() => { tree = __harness.render(OrdersManagement, props); });
  assert.equal(findElements(tree, (node) => node.type === 'h1' && node.props?.id === 'orders-page-title').length, 1);
  assert.equal(findElements(tree, (node) => node.props?.className === 'orders-empty' && node.props?.role === 'status').length, 1);

  await new Promise((resolve) => setImmediate(resolve));
  tree = __harness.render(OrdersManagement, props);
  assert.equal(findElements(tree, (node) => node.props?.className === 'orders-empty' && node.props?.role === 'status').length, 0);
  assert.equal(findElements(tree, (node) => node.props?.className === 'orders-empty').length, 1);

  __mock.error = new Error('Orders API is unavailable.');
  const [refresh] = findElements(tree, (node) => node.type === 'button' && node.props?.className === 'orders-refresh-button');
  refresh.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  tree = __harness.render(OrdersManagement, props);
  assert.equal(findElements(tree, (node) => node.props?.className === 'orders-feedback orders-feedback-error' && node.props?.role === 'alert').length, 1);
});
