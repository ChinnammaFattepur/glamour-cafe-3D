import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight,
  Boxes, CalendarDays, Check, CheckCircle2, ChefHat, ChevronDown, Clock3,
  Coffee, CreditCard, Eye, History, MapPin, PackageCheck, Phone, RefreshCw,
  Printer, Receipt, RotateCcw, Search, ShieldCheck, ShoppingCart, Store, Truck, User, X, XCircle,
} from 'lucide-react';
import {
  getAdminOrder, getAdminOrders, updateOrderPayment, updateOrderStatus,
} from '../../services/adminOrders.js';
import { getOrderPaymentHistory, getOrderReceipt } from '../../services/adminFeatures.js';
import { formatMinorUnits } from '../../services/adminFeatureUtils.js';
import '../../styles/admin-orders.css';
import { hasPermission } from '../../auth/permissions.js';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

const STATUS_TABS = [
  { key: 'ALL', label: 'All Orders' },
  { key: 'RECEIVED', label: 'Received' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'READY', label: 'Ready' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

const WORKFLOW_STEPS = ['RECEIVED', 'CONFIRMED', 'PREPARING', 'READY', 'COMPLETED'];

const NEXT_STATUS_ACTION = {
  RECEIVED: { next: 'CONFIRMED', label: 'Confirm Order', shortLabel: 'Confirm' },
  CONFIRMED: { next: 'PREPARING', label: 'Start Preparing', shortLabel: 'Prepare' },
  ACCEPTED: { next: 'PREPARING', label: 'Start Preparing', shortLabel: 'Prepare' },
  PREPARING: { next: 'READY', label: 'Mark Ready', shortLabel: 'Ready' },
  READY: { next: 'COMPLETED', label: 'Complete Order', shortLabel: 'Complete' },
};

const STATUS_LABELS = {
  RECEIVED: 'Received',
  CONFIRMED: 'Confirmed',
  ACCEPTED: 'Confirmed',
  PREPARING: 'Preparing',
  READY: 'Ready',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

const PAYMENT_LABELS = {
  DUE: 'Due',
  PAID: 'Paid',
  REFUNDED: 'Refunded',
};

const FULFILLMENT_LABELS = {
  PICKUP: 'Pickup',
  DELIVERY: 'Delivery',
  TAKEAWAY: 'Takeaway',
  DINE_IN: 'Dine-in',
};

const FULFILLMENT_DETAIL_LABELS = {
  PICKUP: 'Pickup at Café',
  DELIVERY: 'Home Delivery',
  TAKEAWAY: 'Counter Takeaway',
  DINE_IN: 'Dine-in at Café',
};

const PAYMENT_METHOD_LABELS = {
  PAY_AT_CAFE: 'Pay at Café',
  CASH_ON_DELIVERY: 'Cash on Delivery',
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
};

const PAYMENT_METHOD_SHORT = {
  PAY_AT_CAFE: 'At Café',
  CASH_ON_DELIVERY: 'COD',
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
};

const fallbackProductImages = {
  'iced-caramel-macchiato': '/assets/images/gallery-iced-drinks.png',
};

function resolveImage(image, productId) {
  const src = image || fallbackProductImages[productId];
  if (!src) return '';
  return src.startsWith('./') ? `/${src.slice(2)}` : src;
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function StatusIcon({ status, size = 14 }) {
  if (status === 'PREPARING') return <ChefHat size={size} />;
  if (status === 'READY') return <PackageCheck size={size} />;
  if (status === 'COMPLETED') return <CheckCircle2 size={size} />;
  if (status === 'CANCELLED') return <XCircle size={size} />;
  if (status === 'CONFIRMED' || status === 'ACCEPTED') return <Check size={size} />;
  return <Clock3 size={size} />;
}

function KpiCard({ tone, icon: Icon, title, value, description, badge }) {
  return (
    <article className={`kpi-card kpi-${tone} orders-kpi-card`}>
      <span className="kpi-icon"><Icon size={27} strokeWidth={2.1} /></span>
      <div>
        <h2>{title}</h2>
        <strong>{value}</strong>
        <p>{description}</p>
      </div>
      {badge && <span className="kpi-change">{badge}</span>}
    </article>
  );
}

function StatusTimeline({ status }) {
  const normalized = status === 'ACCEPTED' ? 'CONFIRMED' : status;
  const activeIndex = WORKFLOW_STEPS.indexOf(normalized);
  const isCancelled = normalized === 'CANCELLED';

  return (
    <div className="orders-timeline-wrap" aria-label="Order status timeline">
      {isCancelled ? (
        <div className="orders-timeline-cancelled">
          <XCircle size={18} />
          <span>This order has been cancelled and can no longer advance through fulfillment.</span>
        </div>
      ) : (
        <ol className="orders-timeline">
          {WORKFLOW_STEPS.map((step, index) => {
            const done = activeIndex > index || (normalized === 'COMPLETED' && index === activeIndex);
            const current = activeIndex === index && normalized !== 'COMPLETED';
            return (
              <li key={step} className={`${done ? 'is-done' : ''}${current ? ' is-current' : ''}`}>
                <span className="orders-timeline-dot">
                  {done ? <Check size={13} strokeWidth={2.8} /> : index + 1}
                </span>
                <span className="orders-timeline-label">{STATUS_LABELS[step]}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function PaymentHistory({ orderId, paymentStatus }) {
  const [data, setData] = useState({ payments: [], page: 1, limit: 10, total: 0 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    getOrderPaymentHistory(orderId, { page, limit: 10 }).then((result) => {
      if (active) setData(result);
    }).catch((loadError) => { if (active) setError(loadError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [orderId, page]);

  return <section className="orders-detail-card orders-ledger-card">
    <h3><CreditCard size={16} /> Payment History</h3>
    <p className="orders-ledger-status">Current order payment status: <strong>{PAYMENT_LABELS[paymentStatus] || paymentStatus}</strong></p>
    {loading ? <p className="orders-action-hint" role="status">Loading payment history…</p>
      : error ? <p className="orders-action-hint" role="alert">Payment history unavailable: {error}</p>
        : data.payments.length === 0 ? <p className="orders-action-hint">No payment ledger entries are recorded for this order.</p>
          : <ul className="orders-ledger-list">{data.payments.map((entry) => <li key={entry.id}>
            <div><strong>{entry.kind.replaceAll('_', ' ')}</strong><span>{entry.method}</span><time>{formatDateTime(entry.occurredAt)}</time></div>
            <div><strong>{formatMinorUnits(entry.amountMinor, entry.currency)}</strong>{entry.providerReference && <span>Reference: {entry.providerReference}</span>}{entry.reversesEntryId && <span>Reverses: {entry.reversesEntryId}</span>}</div>
          </li>)}</ul>}
    {data.total > data.limit && <div className="orders-ledger-pagination"><span>{data.total} ledger entries · page {page} of {Math.ceil(data.total / data.limit)}</span><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</button><button type="button" disabled={page * data.limit >= data.total || loading} onClick={() => setPage((current) => current + 1)}>Next</button></div>}
  </section>;
}

function ReceiptModal({ receipt, loading, error, onClose }) {
  if (!receipt && !loading && !error) return null;
  return <div className="orders-modal-backdrop orders-receipt-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="orders-receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="orders-receipt-title">
      <div className="orders-receipt-actions"><button type="button" className="orders-btn-secondary" onClick={onClose}>Close</button>{receipt && <button type="button" className="orders-btn-primary" onClick={() => window.print()}><Printer size={15} />Print receipt</button>}</div>
      {loading ? <p className="orders-action-hint" role="status">Loading receipt from the order record…</p>
        : error ? <div className="orders-receipt-error" role="alert"><Receipt size={22} /><h2>Receipt unavailable</h2><p>{error}</p></div>
          : receipt && <article className="orders-receipt-paper">
            <header><p className="orders-receipt-brand">{receipt.business.name}</p>{receipt.business.address && <p>{receipt.business.address}</p>}{receipt.business.phone && <p>{receipt.business.phone}</p>}{receipt.business.email && <p>{receipt.business.email}</p>}<h2 id="orders-receipt-title">Receipt</h2><strong>Order #{receipt.orderNumber}</strong>{receipt.issuedAt && <time>{formatDateTime(receipt.issuedAt)}</time>}</header>
            <table><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>{receipt.items.map((item, index) => <tr key={`${item.productId}-${index}`}><td>{item.name}</td><td>{item.quantity}</td><td>{formatMinorUnits(item.unitPriceMinor, receipt.pricing.currency)}</td><td>{formatMinorUnits(item.lineTotalMinor, receipt.pricing.currency)}</td></tr>)}</tbody></table>
            <dl className="orders-receipt-totals"><div><dt>Subtotal</dt><dd>{formatMinorUnits(receipt.pricing.subtotalMinor, receipt.pricing.currency)}</dd></div>{receipt.pricing.breakdownAvailable ? <><div><dt>Discount</dt><dd>−{formatMinorUnits(receipt.pricing.discountMinor, receipt.pricing.currency)}</dd></div><div><dt>Tax</dt><dd>{formatMinorUnits(receipt.pricing.taxMinor, receipt.pricing.currency)}</dd></div></> : <p className="orders-receipt-legacy">Tax and discount breakdown is unavailable for this historical order.</p>}<div className="orders-receipt-grand-total"><dt>Total</dt><dd>{formatMinorUnits(receipt.pricing.totalMinor, receipt.pricing.currency)}</dd></div></dl>
            <footer><p>Payment method: {receipt.payment.method || 'Not recorded'}</p><p>Payment status: {receipt.payment.status || 'Not recorded'}</p>{receipt.payment.transactionReference && <p>Transaction reference: {receipt.payment.transactionReference}</p>}</footer>
          </article>}
    </section>
  </div>;
}

export function ConfirmDialog({ dialog, busy, onCancel, onConfirm }) {
  const [note, setNote] = useState('');
  const dialogKey = dialog
    ? `${dialog.type}:${dialog.order?.id || dialog.order?._id || dialog.order?.orderNumber || ''}`
    : '';

  useEffect(() => {
    setNote('');
  }, [dialogKey]);

  if (!dialog) return null;

  function handleCancel() {
    setNote('');
    onCancel?.();
  }

  const isCancel = dialog.type === 'cancel';
  const title = isCancel ? `Cancel Order #${dialog.order.orderNumber}?` : `Issue Refund for Order #${dialog.order.orderNumber}?`;
  const description = isCancel
    ? 'Cancelling marks this order as CANCELLED in MongoDB and stops further operational progress. Payment status will remain separate.'
    : 'Issuing a refund marks this order’s payment status as REFUNDED. This action is recorded in the audit log.';

  return (
    <div
      className="orders-modal-backdrop orders-confirm-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (!busy && event.target === event.currentTarget) handleCancel(); }}
    >
      <section className="orders-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="orders-confirm-title">
        <div className="orders-confirm-icon">
          <AlertTriangle size={24} />
        </div>
        <h3 id="orders-confirm-title">{title}</h3>
        <p>{description}</p>
        <div className="orders-confirm-summary">
          <span>Customer: <strong>{dialog.order.customer?.name || 'Guest'}</strong></span>
          <span>Total: <strong>{currency.format(dialog.order.total || 0)}</strong></span>
        </div>
        <label className="orders-confirm-note">
          Audit note (optional)
          <input
            type="text"
            maxLength={240}
            value={note}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
            placeholder={isCancel ? 'Reason for cancellation...' : 'Reason for refund...'}
          />
        </label>
        <div className="orders-confirm-actions">
          <button type="button" className="orders-btn-secondary" disabled={busy} onClick={handleCancel}>
            Go Back
          </button>
          <button
            type="button"
            className="orders-btn-danger"
            disabled={busy}
            onClick={() => onConfirm(note)}
          >
            {busy ? 'Applying…' : isCancel ? 'Confirm Cancellation' : 'Confirm Refund'}
          </button>
        </div>
      </section>
    </div>
  );
}

export function OrderDetailsModal({
  order,
  loadingDetail,
  canManagePayment,
  canCancelOrders,
  canUpdateOperationalStatus,
  busy,
  onClose,
  onAdvanceStatus,
  onRequestCancel,
  onMarkPaid,
  onRequestRefund,
  onViewReceipt,
}) {
  const [note, setNote] = useState('');
  const orderKey = order?.id || order?._id || order?.orderNumber || '';

  useEffect(() => {
    setNote('');
  }, [orderKey]);

  if (!order) return null;

  function handleClose() {
    setNote('');
    onClose?.();
  }

  const nextAction = NEXT_STATUS_ACTION[order.status];
  const isTerminal = order.status === 'COMPLETED' || order.status === 'CANCELLED';
  const paymentStatus = order.payment?.status || 'DUE';
  const history = Array.isArray(order.statusHistory) ? [...order.statusHistory].reverse() : [];

  return (
    <div
      className="orders-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) handleClose(); }}
    >
      <section className="orders-modal orders-modal-wide" role="dialog" aria-modal="true" aria-labelledby="order-detail-title">
        <button className="orders-modal-close" type="button" aria-label="Close order details" onClick={handleClose}>
          <X size={18} />
        </button>

        <header className="orders-detail-header">
          <div>
            <p className="orders-eyebrow">ORDER DETAILS &amp; AUDIT</p>
            <h2 id="order-detail-title">Order #{order.orderNumber}</h2>
            <p className="orders-detail-timestamp">
              Placed on {formatDateTime(order.createdAt)} · Last updated {formatDateTime(order.updatedAt)}
            </p>
          </div>
          <div className="orders-detail-badges">
            <span className={`orders-channel-badge ${order.channel === 'POS' ? 'is-pos' : 'is-online'}`}>
              {order.channel === 'POS' ? 'POS' : 'Online'}
            </span>
            <span className={`orders-status ${order.status.toLowerCase()}`}>
              <StatusIcon status={order.status} size={14} />
              {STATUS_LABELS[order.status] || order.status}
            </span>
            <span className={`orders-pay-badge ${paymentStatus.toLowerCase()}`}>
              <CreditCard size={13} />
              Payment: {PAYMENT_LABELS[paymentStatus] || paymentStatus}
            </span>
          </div>
          <button type="button" className="orders-btn-secondary orders-view-receipt" onClick={() => onViewReceipt(order)}><Receipt size={15} />View receipt</button>
        </header>

        <StatusTimeline status={order.status} />

        <div className="orders-detail-grid">
          <div className="orders-detail-col">
            <section className="orders-detail-card">
              <h3><User size={16} /> Customer &amp; Fulfillment</h3>
              <dl>
                <div><dt>Channel</dt><dd>{order.channel === 'POS' ? 'POS Counter' : 'Online Ordering'}</dd></div>
                <div><dt>Customer</dt><dd>{order.customer?.name || 'Guest'}</dd></div>
                <div>
                  <dt>Mobile</dt>
                  <dd><span className="orders-inline-icon"><Phone size={13} /> {order.customer?.phone || 'Not provided'}</span></dd>
                </div>
                <div>
                  <dt>Fulfillment</dt>
                  <dd>
                    <span className="orders-inline-icon">
                      {order.fulfillment === 'DELIVERY' ? <Truck size={14} /> : <Store size={14} />}
                      {FULFILLMENT_DETAIL_LABELS[order.fulfillment] || order.fulfillment}
                    </span>
                  </dd>
                </div>
                {order.channel === 'POS' && order.cashierId && (
                  <div>
                    <dt>Cashier</dt>
                    <dd>{order.cashierName || order.cashierId}</dd>
                  </div>
                )}
                {order.fulfillment === 'DELIVERY' && order.address && (
                  <div>
                    <dt>Address</dt>
                    <dd><span className="orders-inline-icon"><MapPin size={14} /> {order.address}</span></dd>
                  </div>
                )}
              </dl>
            </section>

            <section className="orders-detail-card">
              <h3><Coffee size={16} /> Ordered Items ({order.items?.reduce((sum, i) => sum + i.quantity, 0) || 0})</h3>
              <ul className="orders-detail-items">
                {(order.items || []).map((item, idx) => {
                  const thumb = resolveImage(item.image, item.productId);
                  return (
                    <li key={`${item.productId}-${idx}`}>
                      {thumb ? (
                        <img src={thumb} alt={item.name} />
                      ) : (
                        <span className="orders-item-thumb-fallback" aria-hidden="true"><Coffee size={16} /></span>
                      )}
                      <div>
                        <strong>{item.name}</strong>
                        <span>Qty: {item.quantity} × {currency.format(item.unitPrice)}</span>
                      </div>
                      <strong>{currency.format(item.unitPrice * item.quantity)}</strong>
                    </li>
                  );
                })}
              </ul>
              <div className="orders-detail-total">
                <span>Order Total</span>
                <strong>{currency.format(order.total || 0)}</strong>
              </div>

            </section>
          </div>

          <div className="orders-detail-col">
            <section className="orders-detail-card">
              <h3><ShieldCheck size={16} /> Operational Status &amp; Payment</h3>

              <div className="orders-action-group">
                <label className="orders-note-input">
                  Audit Note (optional)
                  <input
                    type="text"
                    maxLength={240}
                    value={note}
                    disabled={busy}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Add context for the audit log..."
                  />
                </label>

                <div className="orders-action-buttons">
                  {canUpdateOperationalStatus && nextAction ? (
                    <button
                      type="button"
                      className="orders-btn-primary"
                      disabled={busy}
                      onClick={() => { onAdvanceStatus(order, nextAction.next, note); setNote(''); }}
                    >
                      <ArrowRight size={15} />
                      {busy ? 'Updating…' : nextAction.label}
                    </button>
                  ) : (
                    <p className="orders-action-hint">
                      {isTerminal ? `Order is ${STATUS_LABELS[order.status] || order.status}. No further status changes available.` : 'Status updates unavailable for your role.'}
                    </p>
                  )}

                  {!isTerminal && canCancelOrders && (
                    <button
                      type="button"
                      className="orders-btn-outline-danger"
                      disabled={busy}
                      onClick={() => onRequestCancel(order)}
                    >
                      <XCircle size={15} />
                      Cancel Order
                    </button>
                  )}
                </div>
              </div>

              <div className="orders-payment-box">
                <div className="orders-payment-meta">
                  <span>
                    Method: <strong>{PAYMENT_METHOD_LABELS[order.payment?.method] || order.payment?.method || 'Pay at Café'}</strong>
                  </span>
                  <span className={`orders-pay-badge ${paymentStatus.toLowerCase()}`}>
                    {PAYMENT_LABELS[paymentStatus] || paymentStatus}
                  </span>
                </div>

                {order.channel === 'POS' ? (
                  <p className="orders-action-hint">
                    POS payment capture and refunds are not enabled yet. Newly created POS orders remain {PAYMENT_LABELS[paymentStatus] || paymentStatus}.
                  </p>
                ) : canManagePayment ? (
                  <div className="orders-action-buttons">
                    {paymentStatus === 'DUE' && (
                      <button
                        type="button"
                        className="orders-btn-gold"
                        disabled={busy}
                        onClick={() => { onMarkPaid(order, note); setNote(''); }}
                      >
                        <CheckCircle2 size={15} />
                        Mark Payment as Paid
                      </button>
                    )}
                    {paymentStatus === 'PAID' && (
                      <button
                        type="button"
                        className="orders-btn-outline-danger"
                        disabled={busy}
                        onClick={() => onRequestRefund(order)}
                      >
                        <RotateCcw size={15} />
                        Issue Refund
                      </button>
                    )}
                    {paymentStatus === 'REFUNDED' && (
                      <p className="orders-action-hint">Payment has been refunded.</p>
                    )}
                  </div>
                ) : (
                  <p className="orders-action-hint">
                    {canCancelOrders ? 'Payment updates and refunds require Owner access.' : 'Payment updates and cancellations require Manager or Owner access.'}
                  </p>
                )}
              </div>

              <PaymentHistory orderId={order.id} paymentStatus={paymentStatus} />
            </section>

            <section className="orders-detail-card">
              <h3><History size={16} /> Audit History ({history.length})</h3>
              {loadingDetail && <p className="orders-action-hint">Refreshing order history…</p>}
              {history.length === 0 ? (
                <p className="orders-action-hint">No status or payment changes recorded yet.</p>
              ) : (
                <ul className="orders-audit-list">
                  {history.map((entry, idx) => (
                    <li key={`${entry.updatedAt}-${idx}`}>
                      <div className="orders-audit-top">
                        <span className="orders-audit-kind">
                          {entry.field === 'paymentStatus' ? 'Payment' : 'Order Status'}
                        </span>
                        <strong>{entry.previousStatus} → {entry.newStatus}</strong>
                      </div>
                      <div className="orders-audit-meta">
                        <span>
                          By {entry.updatedBy?.name || 'Admin'} ({entry.updatedBy?.role || 'ADMIN'})
                        </span>
                        <time>{formatDateTime(entry.updatedAt)}</time>
                      </div>
                      {entry.note && <p className="orders-audit-note">“{entry.note}”</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}

export default function OrdersManagement({ admin }) {
  const role = admin?.role || 'ADMIN';
  const [orders, setOrders] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, pages: 1 });
  const [statusCounts, setStatusCounts] = useState({
    ALL: 0, RECEIVED: 0, CONFIRMED: 0, PREPARING: 0, READY: 0, COMPLETED: 0, CANCELLED: 0,
  });
  const [summary, setSummary] = useState({
    totalOrders: 0, totalRevenue: 0, averageOrderValue: 0, activeOrders: 0, completedOrders: 0, cancelledOrders: 0, dueOrders: 0, paidRevenue: 0,
  });

  const [activeTab, setActiveTab] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [dateRange, setDateRange] = useState('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [viewingOrder, setViewingOrder] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [receiptState, setReceiptState] = useState({ open: false, receipt: null, loading: false, error: '' });
  const [busyId, setBusyId] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const ordersRequestId = useRef(0);

  const canUpdateOperationalStatus = hasPermission(admin, 'orders:status');
  const canManagePayment = hasPermission(admin, 'orders:payment:manage');
  const canCancelOrders = ['OWNER', 'MANAGER'].includes(admin?.role);

  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const loadOrders = useCallback(async () => {
    const requestId = ++ordersRequestId.current;
    setLoading(true);
    setError('');
    try {
      const data = await getAdminOrders({
        status: activeTab,
        search: debouncedSearch,
        fulfillment: fulfillmentFilter,
        paymentStatus: paymentFilter,
        dateRange,
        ...(dateRange === 'custom' && customFrom ? { from: customFrom } : {}),
        ...(dateRange === 'custom' && customTo ? { to: customTo } : {}),
        sort,
        page,
        limit: 10,
      });
      if (requestId !== ordersRequestId.current) return;
      setOrders(data.orders || []);
      setPagination(data.pagination || { page: 1, limit: 10, total: 0, pages: 1 });
      if (data.statusCounts) setStatusCounts(data.statusCounts);
      if (data.summary) setSummary(data.summary);
    } catch (loadError) {
      if (requestId === ordersRequestId.current) setError(loadError.message || 'Unable to load orders.');
    } finally {
      if (requestId === ordersRequestId.current) setLoading(false);
    }
  }, [activeTab, customFrom, customTo, dateRange, debouncedSearch, fulfillmentFilter, page, paymentFilter, sort]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  async function openOrderDetails(order) {
    setViewingOrder(order);
    setLoadingDetail(true);
    try {
      const data = await getAdminOrder(order.id);
      if (data?.order) setViewingOrder(data.order);
    } catch (detailError) {
      setError(detailError.message);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function openReceipt(order) {
    setReceiptState({ open: true, receipt: null, loading: true, error: '' });
    try {
      const receipt = await getOrderReceipt(order.id);
      setReceiptState({ open: true, receipt, loading: false, error: '' });
    } catch (receiptError) {
      setReceiptState({ open: true, receipt: null, loading: false, error: receiptError.message || 'Receipt could not be loaded.' });
    }
  }

  async function handleStatusUpdate(order, nextStatus, note = '') {
    if (busyId) return;
    setBusyId(order.id);
    setError('');
    setNotice('');
    try {
      const data = await updateOrderStatus(order.id, { status: nextStatus, ...(note ? { note } : {}) });
      const updated = data.order;
      setOrders((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      if (viewingOrder?.id === updated.id) setViewingOrder(updated);
      setNotice(`Order #${updated.orderNumber} updated to ${updated.status}.`);
      setConfirmDialog(null);
      await loadOrders();
    } catch (updateError) {
      setError(updateError.message);
    } finally {
      setBusyId('');
    }
  }

  async function handlePaymentUpdate(order, nextPaymentStatus, note = '') {
    if (busyId) return;
    setBusyId(order.id);
    setError('');
    setNotice('');
    try {
      const data = await updateOrderPayment(order.id, { paymentStatus: nextPaymentStatus, ...(note ? { note } : {}) });
      const updated = data.order;
      setOrders((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      if (viewingOrder?.id === updated.id) setViewingOrder(updated);
      setNotice(`Order #${updated.orderNumber} payment marked as ${updated.payment.status}.`);
      setConfirmDialog(null);
      await loadOrders();
    } catch (updateError) {
      setError(updateError.message);
    } finally {
      setBusyId('');
    }
  }

  function resetFilters() {
    setActiveTab('ALL');
    setSearchInput('');
    setDebouncedSearch('');
    setFulfillmentFilter('ALL');
    setPaymentFilter('ALL');
    setDateRange('all');
    setCustomFrom('');
    setCustomTo('');
    setSort('newest');
    setPage(1);
  }

  const hasActiveFilters = activeTab !== 'ALL'
    || Boolean(debouncedSearch)
    || fulfillmentFilter !== 'ALL'
    || paymentFilter !== 'ALL'
    || dateRange !== 'all'
    || sort !== 'newest';

  const startRow = pagination.total ? (pagination.page - 1) * pagination.limit + 1 : 0;
  const endRow = Math.min(pagination.page * pagination.limit, pagination.total);

  return (
    <section className="orders-page" aria-labelledby="orders-page-title">
      <header className="orders-page-heading">
        <div>
          <p className="orders-eyebrow">LIVE ORDER OPERATIONS · {role} ACCESS</p>
          <h1 id="orders-page-title">Orders Management</h1>
          <p>Track, fulfill, and audit customer orders from MongoDB</p>
        </div>
        <div className="orders-heading-actions">
          <label className="orders-date-filter">
            <CalendarDays size={18} />
            <select
              aria-label="Date range"
              value={dateRange}
              onChange={(event) => { setDateRange(event.target.value); setPage(1); }}
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </select>
            <ChevronDown size={16} />
          </label>
          <button
            className="orders-refresh-button"
            type="button"
            disabled={loading}
            onClick={loadOrders}
          >
            <RefreshCw size={16} className={loading ? 'is-spinning' : ''} />
            Refresh
          </button>
        </div>
      </header>

      {dateRange === 'custom' && (
        <div className="orders-custom-dates" aria-label="Custom date range">
          <label>
            From
            <input type="date" value={customFrom} onChange={(event) => { setCustomFrom(event.target.value); setPage(1); }} />
          </label>
          <label>
            To
            <input type="date" value={customTo} onChange={(event) => { setCustomTo(event.target.value); setPage(1); }} />
          </label>
        </div>
      )}

      {notice && (
        <p className="orders-feedback orders-feedback-success" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={15} /></button>
        </p>
      )}
      {error && (
        <p className="orders-feedback orders-feedback-error" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15} /></button>
        </p>
      )}

      <section className="orders-kpi-grid" aria-label="Order summary">
        <KpiCard
          tone="green"
          icon={Boxes}
          title="TOTAL ORDERS"
          value={summary.totalOrders.toLocaleString('en-IN')}
          description={`${summary.completedOrders} completed · ${summary.cancelledOrders} cancelled`}
          badge={<><ArrowUpRight size={14} /> Live</>}
        />
        <KpiCard
          tone="blue"
          icon={ShoppingCart}
          title="ORDER REVENUE"
          value={currency.format(summary.totalRevenue || 0)}
          description={`${currency.format(summary.paidRevenue || 0)} collected`}
          badge={<><ArrowUpRight size={14} /> Excl. cancelled</>}
        />
        <KpiCard
          tone="orange"
          icon={CreditCard}
          title="AVERAGE ORDER VALUE"
          value={currency.format(summary.averageOrderValue || 0)}
          description="Per non-cancelled order"
        />
        <KpiCard
          tone="purple"
          icon={Clock3}
          title="ACTIVE QUEUE"
          value={summary.activeOrders.toLocaleString('en-IN')}
          description={`${summary.dueOrders} pending payment`}
          badge={summary.dueOrders > 0 ? <><ArrowDownRight size={14} /> {summary.dueOrders} due</> : null}
        />
      </section>

      <nav className="orders-status-tabs" aria-label="Filter orders by status">
        {STATUS_TABS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className={activeTab === key ? 'is-active' : ''}
            aria-pressed={activeTab === key}
            onClick={() => { setActiveTab(key); setPage(1); }}
          >
            {label} ({statusCounts[key] ?? 0})
          </button>
        ))}
      </nav>

      <section className="orders-tools" aria-label="Search, filter, and sort orders">
        <label className="orders-search">
          <Search size={18} />
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search by Order #, customer name or mobile..."
            aria-label="Search by order number, customer name or mobile"
          />
          {searchInput && <button className="orders-search-clear" type="button" aria-label="Clear order search" onClick={() => setSearchInput('')}><X size={16} /></button>}
        </label>
        <label className="orders-select">
          <select
            aria-label="Order status filter"
            value={activeTab}
            onChange={(event) => { setActiveTab(event.target.value); setPage(1); }}
          >
            <option value="ALL">All Statuses</option>
            <option value="RECEIVED">Received</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="PREPARING">Preparing</option>
            <option value="READY">Ready</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
          <ChevronDown size={16} />
        </label>
        <label className="orders-select">
          <select
            aria-label="Payment status filter"
            value={paymentFilter}
            onChange={(event) => { setPaymentFilter(event.target.value); setPage(1); }}
          >
            <option value="ALL">All Payments</option>
            <option value="DUE">Payment: Due</option>
            <option value="PAID">Payment: Paid</option>
            <option value="REFUNDED">Payment: Refunded</option>
          </select>
          <ChevronDown size={16} />
        </label>
        <label className="orders-select">
          <select
            aria-label="Fulfillment type filter"
            value={fulfillmentFilter}
            onChange={(event) => { setFulfillmentFilter(event.target.value); setPage(1); }}
          >
            <option value="ALL">All Types</option>
            <option value="TAKEAWAY">Takeaway</option>
            <option value="PICKUP">Pickup</option>
            <option value="DINE_IN">Dine-in</option>
            <option value="DELIVERY">Delivery</option>
          </select>
          <ChevronDown size={16} />
        </label>
        <label className="orders-select">
          <select
            aria-label="Sort orders"
            value={sort}
            onChange={(event) => { setSort(event.target.value); setPage(1); }}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="total-high">Amount: High to Low</option>
            <option value="total-low">Amount: Low to High</option>
          </select>
          <ChevronDown size={16} />
        </label>
      </section>

      <div className="orders-table-shell">
        <div className="orders-table-scroll">
          <table className="orders-management-table">
            <thead>
              <tr>
                <th>Order #</th>
                <th>Customer</th>
                <th>Items</th>
                <th>Amount</th>
                <th>Fulfillment</th>
                <th>Payment</th>
                <th>Order Status</th>
                <th>Date &amp; Time</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const firstItem = order.items?.[0];
                const extraCount = Math.max(0, (order.items?.length || 0) - 1);
                const thumb = firstItem ? resolveImage(firstItem.image, firstItem.productId) : '';
                const nextAction = NEXT_STATUS_ACTION[order.status];
                const isTerminal = order.status === 'COMPLETED' || order.status === 'CANCELLED';
                const paymentStatus = order.payment?.status || 'DUE';

                return (
                  <tr key={order.id}>
                    <td className="orders-id">
                      <span>#{order.orderNumber}</span>
                      {order.channel === 'POS' && (
                        <span className="orders-channel-badge is-pos">POS</span>
                      )}
                    </td>
                    <td>
                      <span className="orders-customer">
                        <span>{(order.customer?.name || 'G').slice(0, 1).toUpperCase()}</span>
                        <span className="orders-customer-copy">
                          <strong>{order.customer?.name || 'Guest'}</strong>
                          <small>{order.customer?.phone || '—'}</small>
                        </span>
                      </span>
                    </td>
                    <td>
                      <span className="orders-item">
                        {thumb ? (
                          <img src={thumb} alt="" loading="lazy" />
                        ) : (
                          <span className="orders-item-thumb-fallback" aria-hidden="true"><Coffee size={15} /></span>
                        )}
                        <span>
                          {firstItem ? `${firstItem.name} × ${firstItem.quantity}` : '—'}
                          {extraCount > 0 ? ` (+${extraCount} more)` : ''}
                        </span>
                      </span>
                    </td>
                    <td className="orders-amount">{currency.format(order.total || 0)}</td>
                    <td>
                      <span className="orders-type">
                        {order.fulfillment === 'DELIVERY' ? <Truck size={15} /> : <Store size={15} />}
                        {FULFILLMENT_LABELS[order.fulfillment] || order.fulfillment}
                      </span>
                    </td>
                    <td>
                      <div className="orders-payment-cell">
                        <span className={`orders-pay-badge ${paymentStatus.toLowerCase()}`}>
                          {PAYMENT_LABELS[paymentStatus] || paymentStatus}
                        </span>
                        <small>{PAYMENT_METHOD_SHORT[order.payment?.method] || order.payment?.method || 'At Café'}</small>
                      </div>
                    </td>
                    <td>
                      <span className={`orders-status ${order.status.toLowerCase()}`}>
                        <StatusIcon status={order.status} size={14} />
                        {STATUS_LABELS[order.status] || order.status}
                      </span>
                    </td>
                    <td>
                      <span className="orders-date">
                        <CalendarDays size={14} />
                        {formatDateTime(order.createdAt)}
                      </span>
                    </td>
                    <td>
                      <span className="orders-row-actions">
                        <button
                          type="button"
                          aria-label={`View order ${order.orderNumber}`}
                          title="View order details"
                          onClick={() => openOrderDetails(order)}
                        >
                          <Eye size={16} />
                        </button>
                        {canUpdateOperationalStatus && nextAction && (
                          <button
                            type="button"
                            className="orders-advance-btn"
                            disabled={busyId === order.id}
                            title={nextAction.label}
                            onClick={() => handleStatusUpdate(order, nextAction.next)}
                          >
                            {nextAction.shortLabel}
                          </button>
                        )}
                        {canCancelOrders && !isTerminal && (
                          <button
                            type="button"
                            className="orders-cancel-btn"
                            aria-label={`Cancel order ${order.orderNumber}`}
                            title="Cancel order"
                            disabled={busyId === order.id}
                            onClick={() => setConfirmDialog({ type: 'cancel', order })}
                          >
                            <XCircle size={15} />
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {loading && <p className="orders-empty" role="status">Loading orders from database…</p>}
        {!loading && orders.length === 0 && (
          <div className="orders-empty">
            <p>No orders match the current filters.</p>
            {hasActiveFilters && (
              <button type="button" className="orders-btn-secondary" onClick={resetFilters}>
                Reset Filters
              </button>
            )}
          </div>
        )}
      </div>

      <footer className="orders-pagination">
        <span>
          Showing {startRow}–{endRow} of {pagination.total} orders
        </span>
        <div>
          <button
            type="button"
            aria-label="Previous page"
            disabled={pagination.page <= 1 || loading}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ArrowLeft size={17} />
          </button>
          <button className="is-current" type="button" aria-current="page" disabled>
            {pagination.page} / {pagination.pages}
          </button>
          <button
            type="button"
            aria-label="Next page"
            disabled={pagination.page >= pagination.pages || loading}
            onClick={() => setPage((current) => Math.min(pagination.pages, current + 1))}
          >
            <ArrowRight size={17} />
          </button>
        </div>
      </footer>

      {viewingOrder && (
        <OrderDetailsModal
          key={viewingOrder.id || viewingOrder._id || viewingOrder.orderNumber}
          order={viewingOrder}
          loadingDetail={loadingDetail}
          canManagePayment={canManagePayment}
          canCancelOrders={canCancelOrders}
          canUpdateOperationalStatus={canUpdateOperationalStatus}
          busy={Boolean(viewingOrder && busyId === viewingOrder.id)}
          onClose={() => setViewingOrder(null)}
          onAdvanceStatus={handleStatusUpdate}
          onRequestCancel={(order) => setConfirmDialog({ type: 'cancel', order })}
          onMarkPaid={(order, note) => handlePaymentUpdate(order, 'PAID', note)}
          onRequestRefund={(order) => setConfirmDialog({ type: 'refund', order })}
          onViewReceipt={openReceipt}
        />
      )}

      {receiptState.open && <ReceiptModal receipt={receiptState.receipt} loading={receiptState.loading} error={receiptState.error} onClose={() => setReceiptState({ open: false, receipt: null, loading: false, error: '' })} />}

      {confirmDialog && (
        <ConfirmDialog
          key={`${confirmDialog.type}-${confirmDialog.order?.id || confirmDialog.order?._id || confirmDialog.order?.orderNumber || ''}`}
          dialog={confirmDialog}
          busy={Boolean(confirmDialog && busyId === confirmDialog.order?.id)}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={(note) => {
            if (!confirmDialog) return;
            if (confirmDialog.type === 'cancel') handleStatusUpdate(confirmDialog.order, 'CANCELLED', note);
            else if (confirmDialog.type === 'refund') handlePaymentUpdate(confirmDialog.order, 'REFUNDED', note);
          }}
        />
      )}
    </section>
  );
}
