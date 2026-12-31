import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowRight, ArrowUpRight, Award, BarChart3, CalendarDays, Check, ChefHat,
  ChevronDown, ChevronLeft, ChevronRight, Coffee, CreditCard, Download, Eye, FileBarChart,
  Instagram, Link2, Mail, MapPin, Package, Pencil, Phone, Plus, Search, Settings,
  ShieldCheck, ShoppingBag, ShoppingCart, Star, Trash2, Truck, Users, Wallet, X, Youtube,
} from 'lucide-react';
import {
  createStaffMember, deleteStaffMember, getAdminReport, getCafeSettings, getStaff,
  getStaffAttendance, getStaffRoles, getStaffStats, updateCafeSettings, updateStaffAttendance,
  updateStaffMember,
} from '../../services/adminWorkspace.js';
import '../../styles/admin-workspace-pages.css';
import { exportReportFile, formatInr } from './reportExport.js';
import { hasPermission } from '../../auth/permissions.js';

const emptyGeneral = { cafeName: 'Glamour Cafe', tagline: '', email: '', phone: '', website: '', currency: 'INR', address: '', description: '' };
const emptyHours = { weekdayOpen: '08:00', weekdayClose: '22:00', weekendOpen: '08:00', weekendClose: '23:00' };
const emptySocial = { instagram: '', facebook: '', youtube: '' };
const reportTypes = [
  { id: 'Sales', key: 'sales', icon: ShoppingBag },
  { id: 'Orders', key: 'orders', icon: ShoppingCart },
  { id: 'Payments', key: 'payments', icon: Wallet },
  { id: 'Inventory', key: 'inventory', icon: Package },
  { id: 'Menu Performance', key: 'menu-performance', icon: Coffee },
  { id: 'Customers', key: 'customers', icon: Users },
];

const reportPeriods = [
  { label: 'Today', key: 'today' },
  { label: 'Last 7 Days', key: '7d' },
  { label: 'This Month', key: 'month' },
  { label: 'Last 30 Days', key: '30d' },
  { label: 'This Year', key: 'year' },
  { label: 'Custom Range', key: 'custom' },
];

const REPORT_NAME_BY_TYPE = {
  Sales: 'Sales Report',
  Orders: 'Orders Report',
  Payments: 'Payments Report',
  Inventory: 'Inventory Report',
  'Menu Performance': 'Menu Performance Report',
  Customers: 'Customers Report',
};

function useReveal() {
  const ref = useRef(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const items = root.querySelectorAll('[data-aw-reveal]');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      items.forEach((item) => item.classList.add('aw-revealed'));
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add('aw-revealed'); observer.unobserve(entry.target); }
    }), { threshold: 0.08, rootMargin: '0px 0px -20px 0px' });
    items.forEach((item, index) => { item.style.setProperty('--aw-delay', `${Math.min(index, 5) * 55}ms`); observer.observe(item); });
    return () => observer.disconnect();
  }, []);
  return ref;
}

function PageHeading({ icon: Icon, title, subtitle, actions }) {
  return <header className="aw-heading"><span className="aw-heading-icon"><Icon size={30} /></span><div><h1>{title}</h1><p>{subtitle}</p></div>{actions && <div className="aw-heading-actions">{actions}</div>}</header>;
}
function ActionButton({ children, primary = false, ...props }) { return <button className={`aw-button${primary ? ' primary' : ''}`} {...props}>{children}</button>; }
function Kpis({ items }) { return <div className="aw-kpis">{items.map(({ icon: Icon, label, value, change, tone }) => <article className={`aw-kpi ${tone}`} key={label} data-aw-reveal><span className="aw-kpi-icon"><Icon size={27} /></span><div><h2>{label}</h2><strong>{value}</strong></div>{change && <span className="aw-kpi-change"><ArrowUpRight size={14} />{change}</span>}</article>)}</div>; }
function Panel({ title, icon: Icon, action, children, className = '' }) { return <section className={`aw-panel ${className}`} data-aw-reveal><div className="aw-panel-heading"><h2><Icon size={19} />{title}</h2>{action}</div>{children}</section>; }
function Donut({ parts, center, caption, tone = 'coffee' }) {
  let cursor = 0;
  const gradient = parts.map(({ value, color }) => { const start = cursor; cursor += value; return `${color} ${start}% ${cursor}%`; }).join(',');
  return <div className={`aw-donut ${tone}`} style={{ '--aw-donut': `conic-gradient(${gradient || '#e5d4c7 0 100%'})` }}><div><strong>{center}</strong><span>{caption}</span></div></div>;
}
function Legend({ items }) { return <div className="aw-legend">{items.map(({ label, value, color }) => <div key={label}><i style={{ background: color }} /><span>{label}</span><b>{value}</b></div>)}</div>; }
function money(value) { return formatInr(value); }
function periodKey(value) { return reportPeriods.find((item) => item.label === value)?.key || '30d'; }
function dateLabel(value, period) {
  if (!value) return '—';
  const date = new Date(`${value}${value.length === 7 ? '-01' : ''}T00:00:00Z`);
  return period === 'This Year'
    ? date.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
function formatIstDateTime(value, timeZone = 'Asia/Kolkata') {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone });
}

function SalesTrend({ rows }) {
  const values = rows.slice(-14);
  const max = Math.max(1, ...values.map((row) => Math.max(row.collectedRevenue ?? row.revenue ?? 0, row.grossOrderValue ?? 0)));
  const xAt = (index) => 38 + (values.length > 1 ? index * (452 / (values.length - 1)) : 226);
  const yAt = (amount) => 151 - ((amount || 0) / max) * 115;
  const collectedPoints = values.map((row, index) => `${xAt(index)},${yAt(row.collectedRevenue ?? row.revenue)}`).join(' ');
  const grossPoints = values.map((row, index) => `${xAt(index)},${yAt(row.grossOrderValue)}`).join(' ');
  const step = values.length > 8 ? Math.ceil(values.length / 7) : 1;

  return <svg className="aw-sales-chart" viewBox="0 0 520 190" role="img" aria-label="Collected revenue and order value trend">
    <defs>
      <linearGradient id="awReportFill" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#d99a45" stopOpacity=".34" />
        <stop offset="1" stopColor="#d99a45" stopOpacity=".025" />
      </linearGradient>
    </defs>
    {[25, 57, 89, 121, 151].map((y) => <line key={y} x1="38" x2="490" y1={y} y2={y} className="aw-chart-grid" />)}
    {values.length > 1 && <polyline points={grossPoints} className="aw-chart-line-muted" />}
    {values.length > 1 && <><polygon points={`38,151 ${collectedPoints} ${xAt(values.length - 1)},151`} fill="url(#awReportFill)" /><polyline points={collectedPoints} className="aw-chart-line" /></>}
    {values.map((row, index) => (
      <g key={row.date}>
        <circle cx={xAt(index)} cy={yAt(row.collectedRevenue ?? row.revenue)} r="4" className="aw-chart-dot">
          <title>{`${dateLabel(row.date, row.date.length === 7 ? 'This Year' : 'Last 30 Days')} · Paid: ${money(row.collectedRevenue ?? row.revenue)} · Gross: ${money(row.grossOrderValue)} · Orders: ${row.orders}`}</title>
        </circle>
        {(index % step === 0 || index === values.length - 1) && (
          <text x={xAt(index)} y="178" textAnchor="middle">{dateLabel(row.date, row.date.length === 7 ? 'This Year' : 'Last 30 Days')}</text>
        )}
      </g>
    ))}
  </svg>;
}

export function ReportsPage() {
  const revealRef = useReveal();
  const [type, setType] = useState('Sales');
  const [period, setPeriod] = useState('Last 30 Days');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [detailReport, setDetailReport] = useState(null);
  const [notice, setNotice] = useState('');
  const [stockFilter, setStockFilter] = useState('ALL');
  const currentType = reportTypes.find((item) => item.id === type) || reportTypes[0];

  const load = useCallback(async () => {
    const key = periodKey(period);
    if (key === 'custom') {
      if (!fromDate || !toDate) {
        setLoading(false);
        setError('Select both start and end dates for a custom report range.');
        return;
      }
      if (fromDate > toDate) {
        setLoading(false);
        setError('Start date must be on or before end date.');
        return;
      }
    }
    setLoading(true);
    setError('');
    try {
      setData(await getAdminReport({
        period: key,
        type: currentType.key,
        page,
        limit: 25,
        ...(key === 'custom' ? { from: fromDate, to: toDate } : {}),
      }));
    } catch (requestError) {
      setError(requestError.message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [currentType.key, fromDate, page, period, toDate]);

  useEffect(() => { load(); }, [load]);

  const activeReportName = REPORT_NAME_BY_TYPE[type] || 'Sales Report';
  const periodLabel = period === 'Custom Range' && fromDate && toDate ? `${fromDate} to ${toDate}` : period;
  const triggerExport = (format, name = activeReportName) => {
    if (!data) return;
    if (name === 'Customers Report') {
      setNotice(data?.availability?.customers?.reason || 'Customer profile data is unavailable; no fabricated values were exported.');
      return;
    }
    try {
      exportReportFile(format, name, data, periodLabel);
      setNotice(`Exported ${name} as ${format.toUpperCase()} matching displayed figures.`);
    } catch (exportErr) {
      setNotice(exportErr.message || 'Could not generate report export.');
    }
  };

  const summary = data?.summary;
  const breakdown = data?.ordersBreakdown || {};
  const pay = data?.paymentsReport || {};
  const invReport = data?.inventoryReport || {};
  const tz = data?.period?.timeZone || 'Asia/Kolkata';
  const topCategory = data?.categories?.[0];
  const filteredInventoryItems = (invReport.items || []).filter((item) => {
    if (stockFilter === 'LOW_STOCK') return item.stockStatus === 'LOW_STOCK';
    if (stockFilter === 'OUT_OF_STOCK') return item.stockStatus === 'OUT_OF_STOCK';
    return true;
  });

  const body = currentType.key === 'customers' ? (
    <div className="aw-report-analytics aw-report-alternate">
      <Panel title="Customers Report" icon={Users}>
        <p className="aw-empty">{data?.availability?.customers?.reason || 'Customer data is unavailable.'}</p>
      </Panel>
    </div>
  ) : currentType.key === 'payments' ? (
    <div className="aw-report-stack">
      <div className="aw-kpis">
        <article className="aw-kpi green">
          <div><h2>Cash Collections (Net Ledger)</h2><strong>{money(pay.cashCollections?.netAmount)}</strong></div>
          <span className="aw-kpi-change">{pay.cashCollections?.count || 0} cash captures</span>
        </article>
        <article className="aw-kpi blue">
          <div><h2>UPI Collections</h2><strong>{pay.upiCollections?.verifiedRecordsExist ? money(pay.upiCollections.amount) : '₹0'}</strong></div>
          <span className="aw-kpi-change">{pay.upiCollections?.verifiedRecordsExist ? `${pay.upiCollections.count} verified` : '0 verified records'}</span>
        </article>
        <article className="aw-kpi peach">
          <div><h2>Online / Card Collections</h2><strong>{pay.onlineCardCollections?.verifiedRecordsExist ? money(pay.onlineCardCollections.amount) : '₹0'}</strong></div>
          <span className="aw-kpi-change">{pay.onlineCardCollections?.verifiedRecordsExist ? `${pay.onlineCardCollections.count} verified` : `Online PAID: ${money(pay.onlineCardCollections?.onlineMarkedPaidTotal)}`}</span>
        </article>
        <article className="aw-kpi purple">
          <div><h2>Outstanding Payments</h2><strong>{money(pay.outstandingPayments?.amount)}</strong></div>
          <span className="aw-kpi-change">{pay.outstandingPayments?.count || 0} DUE orders</span>
        </article>
      </div>

      <div className="aw-report-bottom">
        <Panel title="Payment Ledger & Reconciliation" icon={Wallet}>
          <div className="aw-recon-grid">
            <div><span>POS Cash Ledger Net</span><b>{money(pay.cashCollections?.netAmount)}</b></div>
            <div><span>POS Orders Marked Paid</span><b>{money(pay.reconciliation?.posPaidOrderValue)}</b></div>
            <div><span>POS Ledger Variance</span><b>{pay.reconciliation?.posLedgerVariance == null ? '—' : money(pay.reconciliation.posLedgerVariance)}</b></div>
            <div><span>Online Orders Marked Paid (No Ledger)</span><b>{money(pay.reconciliation?.onlinePaidOrderValue)}</b></div>
            <div><span>Ledger Refunds / Reversals</span><b>{money(pay.refunds?.ledgerAmount)} ({pay.refunds?.ledgerCount || 0})</b></div>
            <div><span>Orders Marked Refunded</span><b>{money(pay.refunds?.orderRefundedAmount)} ({pay.refunds?.orderRefundedCount || 0})</b></div>
            <div><span>Duplicate Ledger Keys / Orders</span><b>{pay.reconciliation?.duplicateLedgerKeys || 0} / {pay.reconciliation?.duplicateOrderNumbers || 0}</b></div>
            <div><span>Payment Failures</span><b>Not tracked</b></div>
          </div>
          {pay.reconciliation?.cashierSessions && (
            <p className="aw-panel-copy aw-note-space">
              Cashier shifts in range: {pay.reconciliation.cashierSessions.closedCount} closed ({pay.reconciliation.cashierSessions.openCount} open) · Expected cash {money(pay.reconciliation.cashierSessions.expectedCash)} · Counted {money(pay.reconciliation.cashierSessions.actualCash)} · Variance {money(pay.reconciliation.cashierSessions.cashVariance)}.
            </p>
          )}
          {(pay.reconciliation?.paidCancelledCount || 0) > 0 && (
            <p className="aw-error" role="status">
              Attention: {pay.reconciliation.paidCancelledCount} cancelled order(s) totaling {money(pay.reconciliation.paidCancelledAmount)} remain marked PAID and require refund review.
            </p>
          )}
          <p className="aw-panel-copy">{pay.paymentFailures?.reason}</p>
        </Panel>

        <Panel title="Recent Payment Ledger Entries" icon={CreditCard}>
          <div className="aw-table-wrap">
            <table className="aw-table">
              <thead><tr><th>Order</th><th>Kind</th><th>Method</th><th>Amount</th><th>Time ({tz})</th></tr></thead>
              <tbody>
                {(pay.recentLedgerEntries || []).map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.orderId}</td>
                    <td>{entry.kind}</td>
                    <td>{entry.method}</td>
                    <td>{money(entry.amount)}</td>
                    <td>{formatIstDateTime(entry.occurredAt, tz)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!pay.recentLedgerEntries?.length && <p className="aw-empty">No verified payment ledger entries recorded in this range.</p>}
          </div>
        </Panel>
      </div>
    </div>
  ) : currentType.key === 'inventory' ? (
    <div className="aw-report-stack">
      <Panel title="Inventory Overview & Movements" icon={Package}>
        {data?.availability?.inventory?.available ? (
          <>
            <p className="aw-panel-copy">Live stock status, stock adjustments, and recipe-based consumption for {periodLabel.toLowerCase()} ({tz}).</p>
            <div className="aw-kpis">
              <article className="aw-kpi green"><div><h2>Tracked Items</h2><strong>{data.availability.inventory.itemCount}</strong></div></article>
              <article className="aw-kpi blue"><div><h2>Active Recipes</h2><strong>{invReport.activeRecipeCount ?? 0}</strong></div></article>
              <article className="aw-kpi peach"><div><h2>Low Stock</h2><strong>{data.availability.inventory.lowStock}</strong></div></article>
              <article className="aw-kpi purple"><div><h2>Out of Stock</h2><strong>{data.availability.inventory.outOfStock}</strong></div></article>
            </div>
            {invReport.movementSummary?.available && (
              <div className="aw-chip-row">
                <span>Stock In: <b>{invReport.movementSummary.stockIn?.count || 0}</b> (+{invReport.movementSummary.stockIn?.totalDelta || 0})</span>
                <span>Stock Out: <b>{invReport.movementSummary.stockOut?.count || 0}</b> ({invReport.movementSummary.stockOut?.totalDelta || 0})</span>
                <span>Corrections: <b>{invReport.movementSummary.correction?.count || 0}</b></span>
                <span>POS Recipe Consumption: <b>{invReport.movementSummary.posConsumption?.count || 0}</b> ({invReport.movementSummary.posConsumption?.totalDelta || 0})</span>
                <span>Order Recipe Consumption: <b>{invReport.movementSummary.orderConsumption?.count || 0}</b> ({invReport.movementSummary.orderConsumption?.totalDelta || 0})</span>
              </div>
            )}
            <div className="aw-filter-row">
              <button type="button" className={stockFilter === 'ALL' ? 'active' : ''} onClick={() => setStockFilter('ALL')}>All Items ({(invReport.items || []).length})</button>
              <button type="button" className={stockFilter === 'LOW_STOCK' ? 'active' : ''} onClick={() => setStockFilter('LOW_STOCK')}>Low Stock ({(invReport.lowStockItems || []).length})</button>
              <button type="button" className={stockFilter === 'OUT_OF_STOCK' ? 'active' : ''} onClick={() => setStockFilter('OUT_OF_STOCK')}>Out of Stock ({(invReport.outOfStockItems || []).length})</button>
            </div>
            <div className="aw-table-wrap">
              <table className="aw-table">
                <thead><tr><th>Item Name</th><th>Category</th><th>Current Stock</th><th>Min Stock</th><th>Unit</th><th>Status</th></tr></thead>
                <tbody>
                  {filteredInventoryItems.map((item) => (
                    <tr key={item.id}>
                      <td>{item.name}</td>
                      <td>{item.category}</td>
                      <td>{item.quantityOnHand}</td>
                      <td>{item.minimumQuantity}</td>
                      <td>{item.baseUnit}</td>
                      <td>{item.stockStatus.replaceAll('_', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredInventoryItems.length && <p className="aw-empty">No inventory items match this filter.</p>}
            </div>
          </>
        ) : (
          <p className="aw-empty">{data?.availability?.inventory?.reason || 'Inventory data is unavailable.'}</p>
        )}
      </Panel>

      <div className="aw-report-bottom">
        <Panel title="Recent Stock Movements & Adjustments" icon={Activity}>
          <div className="aw-table-wrap">
            <table className="aw-table">
              <thead><tr><th>Item</th><th>Kind</th><th>Delta</th><th>Balance</th><th>Reason</th><th>Time</th></tr></thead>
              <tbody>
                {(invReport.movements || []).map((mv) => (
                  <tr key={mv.id}>
                    <td>{mv.itemName}</td>
                    <td>{mv.kind.replaceAll('_', ' ')}</td>
                    <td>{mv.deltaBaseUnits > 0 ? `+${mv.deltaBaseUnits}` : mv.deltaBaseUnits} {mv.baseUnit}</td>
                    <td>{mv.balanceAfterBaseUnits} {mv.baseUnit}</td>
                    <td>{mv.reason}</td>
                    <td>{formatIstDateTime(mv.occurredAt, tz)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!invReport.movements?.length && <p className="aw-empty">No inventory movements recorded in this date range.</p>}
          </div>
        </Panel>
        <Panel title="Recipe Consumption (Recorded)" icon={ChefHat}>
          {(invReport.recipeConsumption || []).length ? invReport.recipeConsumption.map((row) => (
            <article className="aw-product" key={row.inventoryItemId}>
              <span className="aw-product-image"><Package size={22} /></span>
              <div><b>{row.itemName}</b><small>{row.movementCount} order deductions</small></div>
              <strong>{row.totalConsumedBaseUnits} {row.baseUnit}</strong>
            </article>
          )) : <p className="aw-empty">No recipe-based consumption recorded in this period.</p>}
        </Panel>
      </div>
    </div>
  ) : currentType.key === 'orders' ? (
    <div className="aw-report-stack">
      <div className="aw-kpis">
        <article className="aw-kpi blue"><div><h2>Total Orders</h2><strong>{breakdown.totalOrders ?? 0}</strong></div><span className="aw-kpi-change">POS: {breakdown.channels?.find((c) => c.channel === 'POS')?.count || 0} · Online: {breakdown.channels?.find((c) => c.channel === 'ONLINE')?.count || 0}</span></article>
        <article className="aw-kpi green"><div><h2>Completed Orders</h2><strong>{breakdown.completedOrders ?? 0}</strong></div></article>
        <article className="aw-kpi peach"><div><h2>Pending Orders</h2><strong>{breakdown.pendingOrders ?? 0}</strong></div></article>
        <article className="aw-kpi purple"><div><h2>Cancelled Orders</h2><strong>{breakdown.cancelledOrders ?? 0}</strong></div><span className="aw-kpi-change">Excluded: {money(breakdown.cancelledOrderValue)}</span></article>
      </div>
      <div className="aw-chip-row">
        <span>Pickup: <b>{breakdown.pickupVsDelivery?.pickup || 0}</b></span>
        <span>Delivery: <b>{breakdown.pickupVsDelivery?.delivery || 0}</b></span>
        <span>Takeaway: <b>{breakdown.pickupVsDelivery?.takeaway || 0}</b></span>
        <span>Dine-in: <b>{breakdown.pickupVsDelivery?.dineIn || 0}</b></span>
      </div>
      <Panel title="Orders Report" icon={ShoppingCart}>
        <p className="aw-panel-copy">All persisted orders in range ({tz}). Cancelled orders are shown for reconciliation and excluded from revenue.</p>
        <div className="aw-table-wrap">
          <table className="aw-table">
            <thead><tr><th>Order</th><th>Channel</th><th>Customer</th><th>Items</th><th>Amount</th><th>Fulfillment</th><th>Payment</th><th>Status</th><th>Placed ({tz})</th></tr></thead>
            <tbody>
              {(data?.orders || []).map((order) => (
                <tr key={order.id}>
                  <td>#{order.id}</td>
                  <td>{order.channel || 'ONLINE'}</td>
                  <td>{order.customer}</td>
                  <td>{order.item}</td>
                  <td>{money(order.amount)}</td>
                  <td>{order.fulfillment}</td>
                  <td>{order.paymentStatus || 'DUE'} {order.paymentMethod ? `· ${order.paymentMethod}` : ''}</td>
                  <td>{order.status}</td>
                  <td>{formatIstDateTime(order.createdAt, tz)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.orders?.length && <p className="aw-empty">No orders in this date range.</p>}
        </div>
        <div className="aw-pagination">
          <span>Page {page} of {Math.max(1, data?.pagination?.pages || 1)} · {data?.pagination?.total || 0} orders</span>
          <div>
            <button type="button" disabled={page <= 1} aria-label="Previous report page" onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={17} /></button>
            <button type="button" disabled={page >= (data?.pagination?.pages || 1)} aria-label="Next report page" onClick={() => setPage((current) => current + 1)}><ChevronRight size={17} /></button>
          </div>
        </div>
      </Panel>
    </div>
  ) : currentType.key === 'menu-performance' ? (
    <div className="aw-report-analytics aw-report-alternate">
      <Panel title="Product-wise Sales & Best Sellers" icon={Coffee}>
        <p className="aw-panel-copy">Non-cancelled product quantities sold, gross order value, and paid revenue for {periodLabel.toLowerCase()}.</p>
        {(data?.products || data?.topItems || []).length ? (
          <div className="aw-table-wrap">
            <table className="aw-table">
              <thead><tr><th>#</th><th>Product</th><th>Category</th><th>Units</th><th>Paid Units</th><th>Gross Value</th><th>Paid Revenue</th></tr></thead>
              <tbody>
                {(data?.products || data?.topItems || []).map((item, index) => (
                  <tr key={item.id}>
                    <td>{index + 1}</td>
                    <td>{item.name}</td>
                    <td>{item.categoryName || 'Uncategorized'}</td>
                    <td>{item.units}</td>
                    <td>{item.paidUnits ?? '—'}</td>
                    <td>{money(item.orderValue ?? item.revenue)}</td>
                    <td>{money(item.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="aw-empty">No product sales in this date range.</p>}
      </Panel>
      <Panel title="Category-wise Sales" icon={Star}>
        {(data?.categories || []).length ? (
          <Legend items={(data.categories || []).map((item, index) => ({ label: `${item.name} (${item.units})`, value: money(item.revenue > 0 ? item.revenue : item.orderValue), color: ['#8b4a15', '#efae3a', '#6d9e40', '#d6b89d', '#9052cf'][index % 5] }))} />
        ) : <p className="aw-empty">No category sales in this date range.</p>}
      </Panel>
    </div>
  ) : (
    <>
      <div className="aw-report-analytics">
        <Panel title="Sales Trend" icon={BarChart3}>
          <div className="aw-chart-total">
            <span>Collected Revenue (Paid)</span>
            <strong>{summary ? money(summary.collectedRevenue) : '—'}</strong>
            <b>Gross {summary ? money(summary.grossOrderValue) : '—'}</b>
          </div>
          {data?.trend?.length ? <SalesTrend rows={data.trend} /> : <p className="aw-empty">No orders in this date range.</p>}
        </Panel>
        <Panel title="Sales by Category" icon={Star}>
          <div className="aw-category-view">
            {data?.categories?.length ? (
              <Donut parts={data.categories.map((item, index) => ({ value: item.share, color: ['#8b4a15', '#efae3a', '#6d9e40', '#d6b89d', '#9052cf'][index % 5] }))} center={money(summary?.collectedRevenue)} caption="Paid Revenue" />
            ) : <p className="aw-empty">No category sales in this date range.</p>}
            <Legend items={(data?.categories || []).map((item, index) => ({ label: item.name, value: `${item.share}%`, color: ['#8b4a15', '#efae3a', '#6d9e40', '#d6b89d', '#9052cf'][index % 5] }))} />
          </div>
        </Panel>
        <Panel title="Key Insights" icon={Activity}>
          <div className="aw-insights">
            <p><span className="green"><ArrowUpRight size={18} /></span><b>{breakdown.totalOrders ?? 0} total orders ({breakdown.cancelledOrders ?? 0} cancelled)</b><small>POS: {breakdown.channels?.find((c) => c.channel === 'POS')?.count || 0} · Online: {breakdown.channels?.find((c) => c.channel === 'ONLINE')?.count || 0}</small></p>
            <p><span className="gold"><Star size={18} /></span><b>{topCategory?.name || 'No category sales'}</b><small>{topCategory ? `${topCategory.share}% share · Paid ${money(topCategory.revenue)} · Gross ${money(topCategory.orderValue)}` : 'No category data for this period'}</small></p>
            <p><span className="purple"><Wallet size={18} /></span><b>Cash Ledger: {money(pay.cashCollections?.netAmount)}</b><small>Outstanding due: {money(summary?.outstandingDue)} · Refunded: {money(summary?.refundedAmount)}</small></p>
          </div>
        </Panel>
      </div>
      <div className="aw-report-bottom">
        <Panel title="Detailed Reports" icon={FileBarChart}>
          <div className="aw-table-wrap">
            <table className="aw-table">
              <thead><tr><th>Report Name</th><th>Period</th><th>Rows</th><th>Actions</th></tr></thead>
              <tbody>
                {[
                  { name: 'Sales Report', rows: data?.trend?.length || 0 },
                  { name: 'Orders Report', rows: data?.pagination?.total ?? data?.orders?.length ?? 0 },
                  { name: 'Payments Report', rows: pay.recentLedgerEntries?.length ?? 0 },
                  { name: 'Menu Performance Report', rows: data?.products?.length || data?.topItems?.length || 0 },
                  { name: 'Inventory Report', rows: data?.availability?.inventory?.itemCount ?? 'Open tab' },
                  { name: 'Customers Report', rows: 'Unavailable' },
                ].map(({ name, rows }) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td>{periodLabel}</td>
                    <td>{rows}</td>
                    <td>
                      <span className="aw-row-actions">
                        <button type="button" onClick={() => setDetailReport(name)}><Eye size={14} />View</button>
                        <button type="button" onClick={() => triggerExport('xlsx', name)}><Download size={14} />Excel</button>
                        <button type="button" onClick={() => triggerExport('pdf', name)}><Download size={14} />PDF</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Top Performing Items" icon={Award} action={<button className="aw-text-action" type="button" onClick={() => setType('Menu Performance')}>View All <ArrowRight size={14} /></button>}>
          {data?.topItems?.length ? data.topItems.slice(0, 3).map((item) => (
            <article className="aw-product" key={item.id}>
              <span className="aw-product-image"><Coffee size={26} /></span>
              <div><b>{item.name}</b><small>{item.units} units · Gross {money(item.orderValue ?? item.revenue)}</small></div>
              <strong>{money(item.revenue)}</strong>
            </article>
          )) : <p className="aw-empty">No item sales in this date range.</p>}
        </Panel>
      </div>
    </>
  );

  return (
    <div className="aw-page aw-reports" ref={revealRef}>
      <div data-aw-reveal>
        <PageHeading
          icon={BarChart3}
          title="Reports & Analytics"
          subtitle="Accurate cafe sales, order, payment, product and inventory insights"
          actions={
            <>
              <label className="aw-date">
                <CalendarDays size={17} />
                <select aria-label="Report period" value={period} onChange={(event) => { setPage(1); setPeriod(event.target.value); }}>
                  {reportPeriods.map((item) => <option key={item.key}>{item.label}</option>)}
                </select>
                <ChevronDown size={15} />
              </label>
              {period === 'Custom Range' && (
                <div className="aw-custom-dates">
                  <input type="date" aria-label="Report start date" value={fromDate} onChange={(event) => { setPage(1); setFromDate(event.target.value); }} />
                  <input type="date" aria-label="Report end date" value={toDate} onChange={(event) => { setPage(1); setToDate(event.target.value); }} />
                </div>
              )}
              <ActionButton primary type="button" disabled={!data || loading} onClick={() => triggerExport('xlsx')}><Download size={17} />Export Excel</ActionButton>
              <ActionButton type="button" disabled={!data || loading} onClick={() => triggerExport('pdf')}><Download size={17} />Export PDF</ActionButton>
              <ActionButton type="button" disabled={!data || loading} onClick={() => triggerExport('csv')}><Download size={17} />CSV</ActionButton>
            </>
          }
        />
      </div>
      {notice && <p className="aw-settings-feedback" role="status">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice('')}>×</button></p>}
      {error && <div className="aw-error" role="alert">{error}<button type="button" onClick={load}>Retry</button></div>}
      {loading && <p className="aw-loading" role="status">Loading reports from saved cafe records…</p>}
      <div data-aw-reveal>
        <Kpis items={[
          { icon: Wallet, label: 'Collected Revenue (Paid)', value: summary ? money(summary.collectedRevenue) : loading ? 'Loading…' : 'Unavailable', change: summary ? `${summary.paidOrders ?? 0} paid` : undefined, tone: 'green' },
          { icon: ShoppingBag, label: 'Gross Order Value', value: summary ? money(summary.grossOrderValue) : loading ? 'Loading…' : 'Unavailable', change: summary ? `Due: ${money(summary.outstandingDue)}` : undefined, tone: 'peach' },
          { icon: ShoppingCart, label: 'Total Orders', value: breakdown.totalOrders !== undefined ? breakdown.totalOrders.toLocaleString('en-IN') : summary ? summary.totalOrders.toLocaleString('en-IN') : loading ? 'Loading…' : 'Unavailable', change: breakdown.totalOrders !== undefined ? `${breakdown.completedOrders} done · ${breakdown.cancelledOrders} void` : undefined, tone: 'blue' },
          { icon: Activity, label: 'Average Order Value', value: summary ? money(summary.averageOrderValue) : loading ? 'Loading…' : 'Unavailable', change: summary?.paidAverageOrderValue ? `Paid AOV: ${money(summary.paidAverageOrderValue)}` : undefined, tone: 'purple' },
        ]} />
      </div>
      <div className="aw-report-types" data-aw-reveal>
        <strong>Report Type:</strong>
        {reportTypes.map(({ id, icon: Icon }) => (
          <button type="button" className={type === id ? 'active' : ''} key={id} aria-pressed={type === id} onClick={() => { setPage(1); setType(id); }}>
            <Icon size={18} />{id}
          </button>
        ))}
      </div>
      {!error && !loading && <div className="aw-report-content">{body}</div>}
      {detailReport && (
        <div className="aw-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailReport(null); }}>
          <section className="aw-modal" role="dialog" aria-modal="true">
            <button className="aw-close" type="button" aria-label="Close report details" onClick={() => setDetailReport(null)}><X size={18} /></button>
            <span className="aw-eyebrow">LIVE DATABASE REPORT ({tz})</span>
            <h2>{detailReport} · {periodLabel}</h2>
            <p>Collected revenue counts only PAID non-cancelled orders and is never mixed with DUE orders or unverified payment claims. Cancelled orders are tracked separately.</p>
            <div className="aw-detail-stats">
              <span><small>Paid Revenue</small><b>{summary ? money(summary.collectedRevenue) : '—'}</b></span>
              <span><small>Gross Order Value</small><b>{summary ? money(summary.grossOrderValue) : '—'}</b></span>
              <span><small>Outstanding Due</small><b>{summary ? money(summary.outstandingDue) : '—'}</b></span>
            </div>
            <div className="aw-form-actions">
              <ActionButton primary type="button" onClick={() => triggerExport('xlsx', detailReport)}><Download size={16} />Download Excel (.xlsx)</ActionButton>
              <ActionButton type="button" onClick={() => triggerExport('pdf', detailReport)}><Download size={16} />Download PDF</ActionButton>
              <ActionButton type="button" onClick={() => triggerExport('csv', detailReport)}><Download size={16} />CSV</ActionButton>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

const roleOptions = ['Cafe Manager', 'Barista', 'Chef', 'Kitchen Staff', 'Service Staff'];
const statusLabel = (status) => ({ ACTIVE: 'Active', ON_LEAVE: 'On Leave', INACTIVE: 'Inactive' }[status] || status || 'Unrecorded');
const attendanceLabel = (status) => ({ PRESENT: 'Present', ON_LEAVE: 'On Leave', ABSENT: 'Absent' }[status] || 'Unrecorded');
const attendanceForToday = (member) => member.attendanceDate && new Date(member.attendanceDate).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10) ? attendanceLabel(member.attendance) : 'Unrecorded';

function StaffDialog({ staff, onClose, onSave, onAttendance, readOnly, busy }) {
  const [form, setForm] = useState(staff || { employeeId: '', name: '', role: 'Barista', email: '', phone: '', shift: '9:00 AM – 6:00 PM', status: 'ACTIVE', joinedAt: new Date().toISOString().slice(0, 10) });
  const [attendance, setAttendance] = useState(staff?.attendance || '');
  const [error, setError] = useState('');
  const showContactFields = !readOnly || Object.hasOwn(staff || {}, 'email') || Object.hasOwn(staff || {}, 'phone');
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  return <div className="aw-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="aw-modal" role="dialog" aria-modal="true" aria-labelledby="aw-staff-dialog-title">
      <button className="aw-close" type="button" aria-label="Close staff form" onClick={onClose}><X size={18} /></button>
      <span className="aw-eyebrow">STAFF RECORD</span>
      <h2 id="aw-staff-dialog-title">{readOnly ? 'Staff member details' : staff ? 'Edit staff member' : 'Add staff member'}</h2>
      {error && <p className="aw-error" role="alert">{error}</p>}
      <form className="aw-form" onSubmit={async (event) => {
        event.preventDefault();
        setError('');
        try {
          await onSave(form);
          if (staff && !readOnly && attendance && attendance !== staff.attendance) await onAttendance(staff.id, attendance);
          onClose();
        } catch (saveError) {
          setError(saveError.message);
        }
      }}>
        <label>Employee ID<input readOnly={readOnly} value={form.employeeId || ''} onChange={(event) => update('employeeId', event.target.value)} placeholder="Generated if blank" /></label>
        <label>Full name<input required readOnly={readOnly} maxLength="80" value={form.name} onChange={(event) => update('name', event.target.value)} /></label>
        <label>Role<select disabled={readOnly} value={form.role} onChange={(event) => update('role', event.target.value)}>{roleOptions.map((role) => <option key={role}>{role}</option>)}</select></label>
        {showContactFields && <>
          <label>Email<input required type="email" readOnly={readOnly} value={form.email || ''} onChange={(event) => update('email', event.target.value)} /></label>
          <label>Phone<input required readOnly={readOnly} value={form.phone || ''} onChange={(event) => update('phone', event.target.value)} /></label>
          </>}
          {readOnly && !showContactFields && <p className="aw-access-note"><ShieldCheck size={15} />Contact details are hidden for your role.</p>}
        <label>Shift<input required readOnly={readOnly} value={form.shift} onChange={(event) => update('shift', event.target.value)} /></label>
        <label>Employment status<select disabled={readOnly} value={form.status} onChange={(event) => update('status', event.target.value)}><option value="ACTIVE">Active</option><option value="ON_LEAVE">On Leave</option><option value="INACTIVE">Inactive</option></select></label>
        <label>Joining date<input type="date" readOnly={readOnly} value={String(form.joinedAt || '').slice(0, 10)} onChange={(event) => update('joinedAt', event.target.value)} /></label>
        {staff && !readOnly && <label>Today's attendance<select value={attendance} onChange={(event) => setAttendance(event.target.value)}><option value="">Unrecorded</option><option value="PRESENT">Present</option><option value="ON_LEAVE">On Leave</option><option value="ABSENT">Absent</option></select></label>}
        <div className="aw-form-actions">
          {!readOnly && <ActionButton primary type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save staff record'}</ActionButton>}
          <ActionButton type="button" onClick={onClose} disabled={busy}>{readOnly ? 'Close' : 'Cancel'}</ActionButton>
        </div>
      </form>
    </section>
  </div>;
}

export function StaffManagementPage({ admin }) {
  const revealRef = useReveal();
  const [members, setMembers] = useState([]);
  const [stats, setStats] = useState({ total: 0, active: 0, onLeave: 0, inactive: 0, newThisMonth: 0 });
  const [roleCounts, setRoleCounts] = useState([]);
  const [attendance, setAttendance] = useState(null);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('all');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, pages: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(null);
  const canManage = hasPermission(admin, 'staff:manage');
  const canDelete = hasPermission(admin, 'staff:delete');

  const loadList = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const result = await getStaff({ page, limit: 5, search: query, role, status: filter });
      setMembers(result.items); setPagination(result.pagination);
    } catch (requestError) { setError(requestError.message); setMembers([]); }
    finally { setLoading(false); }
  }, [filter, page, query, role]);
  const loadSummary = useCallback(async () => {
    try {
      const [statResult, roleResult, attendanceResult] = await Promise.all([getStaffStats(), getStaffRoles(), getStaffAttendance()]);
      setStats(statResult.stats); setRoleCounts(roleResult.roles); setAttendance(attendanceResult.attendance);
    } catch (requestError) { setError(requestError.message); }
  }, []);
  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  const saveStaff = async (form) => {
    setBusy(true); setNotice('');
    try {
      if (dialog?.member) await updateStaffMember(dialog.member.id, form);
      else await createStaffMember(form);
      await Promise.all([loadList(), loadSummary()]); setNotice('Staff record saved.');
    } finally { setBusy(false); }
  };
  const saveAttendance = async (id, status) => {
    if (!id) return;
    await updateStaffAttendance(id, { status });
    await Promise.all([loadList(), loadSummary()]);
  };
  const removeStaff = async (member) => {
    if (!canDelete || !window.confirm(`Delete staff record for ${member.name}? This action cannot be undone.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await deleteStaffMember(member.id); await Promise.all([loadList(), loadSummary()]); setNotice('Staff record deleted.'); }
    catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  const pageCount = Math.max(1, pagination.pages || 1);
  const filters = [['all', 'All Staff'], ['ACTIVE', `Active (${stats.active})`], ['ON_LEAVE', `On Leave (${stats.onLeave})`], ['INACTIVE', `Inactive (${stats.inactive})`]];
  const attendanceParts = attendance?.available ? [
    { label: 'Present', value: attendance.present, color: '#54a34c' }, { label: 'On Leave', value: attendance.onLeave, color: '#edae24' }, { label: 'Absent', value: attendance.absent, color: '#d5d2ce' },
  ] : [];
  const presentPercent = attendance?.recorded ? Math.round((attendance.present / attendance.recorded) * 100) : null;
  return <div className="aw-page aw-staff" ref={revealRef}>
    <div data-aw-reveal><PageHeading icon={Users} title="Staff Management" subtitle="Manage your cafe team, roles and access" actions={<ActionButton primary type="button" disabled={!canManage} onClick={() => setDialog({ member: null, readOnly: false })}><Plus size={17} />Add Staff Member</ActionButton>} /></div>
    {notice && <p className="aw-settings-feedback" role="status">{notice}</p>}
    {error && <div className="aw-error" role="alert">{error}<button type="button" onClick={() => { loadList(); loadSummary(); }}>Retry</button></div>}
    <div data-aw-reveal><Kpis items={[
      { icon: Users, label: 'Total Staff', value: stats.total.toLocaleString('en-IN'), tone: 'blue' },
      { icon: Check, label: 'Active', value: stats.active.toLocaleString('en-IN'), tone: 'green' },
      { icon: CalendarDays, label: 'On Leave', value: stats.onLeave.toLocaleString('en-IN'), tone: 'gold' },
      { icon: Plus, label: 'Joined This Month', value: stats.newThisMonth.toLocaleString('en-IN'), tone: 'peach' },
    ]} /></div>
    <div className="aw-staff-toolbar" data-aw-reveal>
      <div className="aw-staff-filters" aria-label="Filter staff by employment status">
        {filters.map(([value, label]) => <button type="button" key={value} className={filter === value ? 'active' : ''} aria-pressed={filter === value} onClick={() => { setPage(1); setFilter(value); }}>{label}</button>)}
      </div>
      <label className="aw-search"><Search size={16} /><input value={query} onChange={(event) => { setPage(1); setQuery(event.target.value); }} placeholder={admin?.role === 'STAFF' ? 'Search name, ID or role' : 'Search name, ID, email or phone'} aria-label="Search staff" /></label>
      <label className="aw-role-select"><Users size={15} /><select aria-label="Filter staff by role" value={role} onChange={(event) => { setPage(1); setRole(event.target.value); }}><option value="all">All roles</option>{roleOptions.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
    </div>
    <div className="aw-staff-layout">
      <Panel title="Staff Directory" icon={Users} className="aw-staff-table-panel">
        {loading ? <p className="aw-loading" role="status">Loading staff directory…</p> : <div className="aw-table-wrap">
          <table className="aw-table aw-staff-table">
            <thead><tr><th>Employee</th><th>Contact</th><th>Role</th><th>Shift</th><th>Status</th><th>Attendance</th><th>Actions</th></tr></thead>
            <tbody>{members.map((member, index) => <tr key={member.id}>
              <td><span className={`aw-avatar aw-avatar-${index % 5}`}>{member.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span><span className="aw-staff-name"><b>{member.name}</b><small>{member.employeeId}</small></span></td>
              <td>{admin?.role === 'STAFF' ? <span className="aw-access-note"><ShieldCheck size={14} />Private</span> : <><span>{member.email || '—'}</span><small>{member.phone || '—'}</small></>}</td>
              <td><span className={`aw-role-chip role-${member.role.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{member.role}</span></td>
              <td>{member.shift || '—'}</td>
              <td><span className={`aw-status ${member.status.toLowerCase().replace('_', '-')}`}>{statusLabel(member.status)}</span></td>
              <td>{attendanceForToday(member)}</td>
              <td><span className="aw-row-actions">
                <button type="button" aria-label={`View ${member.name}`} onClick={() => setDialog({ member, readOnly: true })}><Eye size={14} /></button>
                {canManage && <button type="button" aria-label={`Edit ${member.name}`} onClick={() => setDialog({ member, readOnly: false })}><Pencil size={14} /></button>}
                {canDelete && <button type="button" aria-label={`Delete ${member.name}`} disabled={busy} onClick={() => removeStaff(member)}><Trash2 size={14} /></button>}
              </span></td>
            </tr>)}</tbody>
          </table>
          {!members.length && <p className="aw-empty">{query ? 'No staff match your search.' : 'No staff records match these filters.'}</p>}
        </div>}
        <div className="aw-pagination"><span>Page {page} of {pageCount} · {pagination.total} staff members</span><div><button type="button" disabled={page <= 1 || loading} aria-label="Previous staff page" onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={17} /></button><span className="current" aria-current="page">{page}</span><button type="button" disabled={page >= pageCount || loading} aria-label="Next staff page" onClick={() => setPage((current) => Math.min(pageCount, current + 1))}><ChevronRight size={17} /></button></div></div>
      </Panel>
      <aside className="aw-staff-rail">
        <Panel title="Team Roles" icon={Award}>{roleCounts.length ? roleCounts.map((item, index) => <div className="aw-role-row" key={item.name}><span className={`aw-role-symbol role-symbol-${index % 5}`}><Users size={15} /></span><b>{item.name}</b><small>{item.count} team</small></div>) : <p className="aw-empty">No role totals available.</p>}</Panel>
        <Panel title="Today's Attendance" icon={CalendarDays}>
          {attendance?.available ? <><div className="aw-attendance"><Donut tone="attendance" parts={attendanceParts.map((part) => ({ ...part, value: attendance.recorded ? (part.value / attendance.recorded) * 100 : 0 }))} center={`${presentPercent}%`} caption="present" /><Legend items={attendanceParts} /></div><div className="aw-attendance-total"><span>Recorded</span><b>{attendance.recorded} / {attendance.totalStaff}</b></div></> : <p className="aw-empty">No attendance records are available for today.</p>}
        </Panel>
        {admin?.role === 'STAFF' && <p className="aw-access-note"><ShieldCheck size={15} />Private contact details are available to OWNER and MANAGER.</p>}
      </aside>
    </div>
    {dialog && <StaffDialog staff={dialog.member} readOnly={dialog.readOnly} busy={busy} onClose={() => setDialog(null)} onSave={saveStaff} onAttendance={saveAttendance} />}
  </div>;
}

function SettingsTabNotice({ title }) { return <div className="aw-settings-unavailable"><ShieldCheck size={24} /><h3>{title} settings are not configured</h3><p>This settings area has no persistence endpoint yet. No changes can be applied from this screen.</p></div>; }
function SettingsSave({ onClick, busy }) { return <div className="aw-settings-actions"><ActionButton primary type="button" disabled={busy} onClick={onClick}><Check size={16} />{busy ? 'Saving…' : 'Save Changes'}</ActionButton></div>; }

export function SettingsPage() {
  const revealRef = useReveal();
  const [tab, setTab] = useState('General');
  const [general, setGeneral] = useState(emptyGeneral);
  const [hours, setHours] = useState(emptyHours);
  const [social, setSocial] = useState(emptySocial);
  const [branding, setBranding] = useState({ logoPath: '' });
  const [saved, setSaved] = useState({ general: emptyGeneral, hours: emptyHours, social: emptySocial });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [load, setLoad] = useState(0);
  const settingsTabs = [['General', Settings], ['Operations', Coffee], ['Payments', CreditCard], ['Notifications', Activity], ['Users & Access', Users], ['Integrations', Link2], ['Backup & Data', Package]];
  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    getCafeSettings().then(({ settings }) => {
      if (!alive) return;
      const next = { general: { ...emptyGeneral, ...(settings.general || {}) }, hours: { ...emptyHours, ...(settings.hours || {}) }, social: { ...emptySocial, ...(settings.socialLinks || {}) }, branding: settings.branding || {} };
      setGeneral(next.general); setHours(next.hours); setSocial(next.social); setBranding({ logoPath: next.branding.logoPath || '' }); setSaved(next);
    }).catch((requestError) => { if (alive) setError(requestError.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [load]);
  const update = (setter, key, value) => setter((current) => ({ ...current, [key]: value }));
  const save = async (section, value, setter) => {
    setBusy(section); setError(''); setFeedback('');
    try {
      const { settings } = await updateCafeSettings(section, value);
      const refreshed = { general: { ...emptyGeneral, ...(settings.general || {}) }, hours: { ...emptyHours, ...(settings.hours || {}) }, social: { ...emptySocial, ...(settings.socialLinks || {}) }, branding: settings.branding || {} };
      setSaved(refreshed); setter(refreshed[section === 'socialLinks' ? 'social' : section]); setFeedback(`${section === 'socialLinks' ? 'Social links' : section === 'hours' ? 'Operating hours' : section === 'branding' ? 'Branding' : 'General settings'} saved.`);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(''); }
  };
  const input = (key, label, Icon, wide = false) => <label className={`aw-setting-field${wide ? ' wide' : ''}`} key={key}><span>{Icon && <Icon size={15} />}{label}{['cafeName', 'email', 'phone', 'address'].includes(key) && <i>*</i>}</span><input required={['cafeName', 'email', 'phone', 'address'].includes(key)} type={key === 'email' ? 'email' : 'text'} value={general[key]} onChange={(event) => update(setGeneral, key, event.target.value)} /></label>;
  return <div className="aw-page aw-settings" ref={revealRef}><div data-aw-reveal><PageHeading icon={Settings} title="Settings" subtitle="Configure your cafe, operations and system preferences." /></div><nav className="aw-settings-tabs" aria-label="Settings sections" data-aw-reveal>{settingsTabs.map(([name, Icon]) => <button type="button" key={name} className={tab === name ? 'active' : ''} aria-current={tab === name ? 'page' : undefined} onClick={() => { setTab(name); setFeedback(''); }}><Icon size={17} />{name}</button>)}</nav>{loading && <p className="aw-loading" role="status">Loading saved cafe settings…</p>}{error && <div className="aw-error" role="alert">{error}<button type="button" onClick={() => setLoad((current) => current + 1)}>Retry</button></div>}{feedback && <p className="aw-settings-feedback" role="status">{feedback}</p>}{!error && tab === 'General' && <div className="aw-settings-grid"><Panel title="General Settings" icon={Settings} className="aw-general-settings"><p className="aw-panel-copy">Update your cafe’s basic information and preferences.</p><form className="aw-settings-form" onSubmit={(event) => { event.preventDefault(); save('general', general, setGeneral); }}><div className="aw-settings-fields">{input('cafeName', 'Cafe Name', Coffee)}{input('tagline', 'Tagline', null)}{input('email', 'Email Address', Mail)}{input('phone', 'Phone Number', Phone)}{input('website', 'Website', Link2)}<label className="aw-setting-field"><span><Wallet size={15} />Currency</span><select value={general.currency} onChange={(event) => update(setGeneral, 'currency', event.target.value)}><option value="INR">Indian Rupee (INR)</option><option value="USD">US Dollar (USD)</option><option value="EUR">Euro (EUR)</option><option value="GBP">Pound Sterling (GBP)</option></select></label>{input('address', 'Address', MapPin, true)}<label className="aw-setting-field wide"><span>Cafe Description</span><textarea maxLength={250} rows={3} value={general.description} onChange={(event) => update(setGeneral, 'description', event.target.value)} /><small>{general.description.length} / 250</small></label></div><div className="aw-settings-actions"><ActionButton primary type="submit" disabled={Boolean(busy)}><Check size={16} />{busy === 'general' ? 'Saving…' : 'Save Changes'}</ActionButton><ActionButton type="button" disabled={Boolean(busy)} onClick={() => { setGeneral(saved.general); setFeedback('General settings reset to the last saved values.'); }}>Reset</ActionButton></div></form></Panel><div className="aw-settings-side"><Panel title="Cafe Branding" icon={Coffee}><div className="aw-branding"><div className="aw-logo-preview"><img src={branding.logoPath || "/assets/images/glamour-logo-Photoroom.png"} alt="Glamour Cafe logo" /></div><div><label className="aw-setting-field"><span>Logo asset path</span><input value={branding.logoPath} onChange={(event) => update(setBranding, 'logoPath', event.target.value)} placeholder="/assets/images/logo.png" /></label><small>Use a supported local image path.</small><SettingsSave busy={busy === 'branding'} onClick={() => save('branding', branding, setBranding)} /><ActionButton type="button" disabled={Boolean(busy)} onClick={() => { setBranding(saved.branding || { logoPath: '' }); setFeedback('Branding reset to the last saved values.'); }}>Reset</ActionButton></div></div></Panel><Panel title="Operating Hours" icon={CalendarDays}><div className="aw-hours"><b>Monday – Friday</b><label><input aria-label="Weekday opening time" type="time" value={hours.weekdayOpen} onChange={(event) => update(setHours, 'weekdayOpen', event.target.value)} />–<input aria-label="Weekday closing time" type="time" value={hours.weekdayClose} onChange={(event) => update(setHours, 'weekdayClose', event.target.value)} /></label><b>Saturday – Sunday</b><label><input aria-label="Weekend opening time" type="time" value={hours.weekendOpen} onChange={(event) => update(setHours, 'weekendOpen', event.target.value)} />–<input aria-label="Weekend closing time" type="time" value={hours.weekendClose} onChange={(event) => update(setHours, 'weekendClose', event.target.value)} /></label></div><SettingsSave busy={busy === 'hours'} onClick={() => save('hours', hours, setHours)} /><ActionButton type="button" disabled={Boolean(busy)} onClick={() => { setHours(saved.hours); setFeedback('Operating hours reset to the last saved values.'); }}>Reset</ActionButton></Panel><Panel title="Cafe Contact & Social Media" icon={Phone}><p className="aw-panel-copy">Social URLs are stored in cafe settings.</p><div className="aw-social-links">{[['Instagram', Instagram, 'instagram'], ['Facebook', Users, 'facebook'], ['YouTube', Youtube, 'youtube']].map(([name, Icon, key]) => <label key={name}><Icon size={17} />{name}<input aria-label={`${name} URL`} type="url" placeholder="https://" value={social[key]} onChange={(event) => update(setSocial, key, event.target.value)} /></label>)}</div><SettingsSave busy={busy === 'socialLinks'} onClick={() => save('socialLinks', social, setSocial)} /><ActionButton type="button" disabled={Boolean(busy)} onClick={() => { setSocial(saved.social); setFeedback('Social links reset to the last saved values.'); }}>Reset</ActionButton></Panel></div></div>}{!error && tab !== 'General' && <Panel title={tab} icon={settingsTabs.find(([name]) => name === tab)?.[1] || Settings} className="aw-settings-notice-panel"><SettingsTabNotice title={tab} /></Panel>}</div>;
}
