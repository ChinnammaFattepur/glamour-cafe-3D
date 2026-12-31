import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Archive, ArrowDownToLine, ArrowRight, BarChart3, Bell, Boxes, CheckCircle2, ChefHat, CircleX, Clock3, Coffee, CreditCard, PackagePlus, RefreshCw, ShoppingCart, Star, Truck, Users } from 'lucide-react';
import { getAdminDashboardSummary } from '../../services/adminWorkspace.js';
import { getInventoryItems } from '../../services/adminFeatures.js';

const ranges = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['last30', 'Last 30 days'],
  ['thisMonth', 'This month'], ['previousMonth', 'Previous month'],
];
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value) || 0);
const dateLabel = (value) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
const statusName = (value) => String(value || '').toLowerCase().replaceAll('_', ' ');
const formatStatus = (value) => statusName(value).replace(/\b\w/g, (letter) => letter.toUpperCase());
const percentChange = (current, previous) => previous ? ((current - previous) / previous) * 100 : current ? null : 0;
const csvCell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

function PanelTitle({ icon: Icon, children, action }) {
  return <div className="admin-panel-title"><h2><Icon size={20} strokeWidth={2.2} />{children}</h2>{action}</div>;
}

function EmptyNote({ children }) { return <p className="dashboard-empty-note">{children}</p>; }

function TrendChart({ rows, total, previousTotal, selectedRange }) {
  const values = rows || [];
  const chartPlotWidth = 444;
  const max = Math.max(1, ...values.map((row) => row.collectedRevenue || 0));
  const points = values.map((row, index) => {
    const x = 48 + index * (chartPlotWidth / Math.max(1, values.length - 1));
    const y = 176 - ((row.collectedRevenue || 0) / max) * 135;
    return `${x},${y}`;
  }).join(' ');
  const change = percentChange(total, previousTotal);
  const labels = values.length > 12 ? values.filter((_, index) => index % Math.ceil(values.length / 7) === 0 || index === values.length - 1) : values;
  return <div className="sales-chart-wrap">
    <div className="chart-total"><span>Collected revenue</span><strong>{money(total)}</strong><b>{change === null ? 'No prior-period baseline' : `${change >= 0 ? '+' : ''}${change.toFixed(1)}% vs previous period`}</b></div>
    {values.length ? <svg className="sales-chart" viewBox="0 0 520 210" role="img" aria-label={`Collected revenue trend for ${selectedRange}`}>
      <defs><linearGradient id="adminLiveChartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#d99535" stopOpacity=".35" /><stop offset="100%" stopColor="#d99535" stopOpacity=".04" /></linearGradient></defs>
      {[38, 72, 106, 140, 176].map((y) => <line key={y} x1="48" y1={y} x2="492" y2={y} className="chart-grid" />)}
      {values.length > 1 && <><polygon points={`48,176 ${points} 492,176`} fill="url(#adminLiveChartFill)" /><polyline points={points} className="chart-line" /></>}
      {values.map((row, index) => <circle key={row.date} cx={48 + index * (chartPlotWidth / Math.max(1, values.length - 1))} cy={176 - ((row.collectedRevenue || 0) / max) * 135} r="4.2" className="chart-dot"><title>{row.date}: {money(row.collectedRevenue)}</title></circle>)}
      {labels.map((row) => { const index = values.indexOf(row); return <text key={row.date} x={48 + index * (chartPlotWidth / Math.max(1, values.length - 1))} y="199" textAnchor="middle" className="chart-label chart-day">{row.date.length === 7 ? row.date : dateLabel(row.date)}</text>; })}
    </svg> : <EmptyNote>No order activity in this date range.</EmptyNote>}
  </div>;
}

function downloadSummary(data) {
  const rows = [
    ['Metric', 'Value'], ['Range', `${data.range.from} to ${data.range.to} (${data.range.timeZone})`],
    ['Orders', data.summary.totalOrders], ['Order value (excluding cancelled)', data.summary.orderValue],
    ['Collected revenue (paid, non-cancelled)', data.summary.collectedRevenue], ['Average order value', data.summary.averageOrderValue],
    ['Pending orders', data.summary.pendingOrders], ['Completed orders', data.summary.completedOrders],
    ['Cancelled orders', data.summary.cancelledOrders], ['Refunded orders', data.summary.refundedOrders],
    [], ['Recent order', 'Customer', 'Order value', 'Payment status', 'Order status', 'Fulfillment'],
    ...data.recentOrders.map((order) => [order.orderNumber, order.customer?.name, order.total, order.payment?.status, order.status, order.fulfillment]),
  ];
  const body = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `glamour-cafe-dashboard-${data.range.from}-to-${data.range.to}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AdminOverview({ setActive }) {
  const [range, setRange] = useState('today');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [draftFrom, setDraftFrom] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [inventorySummary, setInventorySummary] = useState({ loading: true, error: '', total: 0, lowStock: 0 });

  useEffect(() => {
    let active = true;
    Promise.all([
      getInventoryItems({ page: 1, limit: 1 }),
      getInventoryItems({ page: 1, limit: 1, belowMinimum: true }),
    ]).then(([all, low]) => {
      if (active) setInventorySummary({ loading: false, error: '', total: all.total, lowStock: low.total });
    }).catch((inventoryError) => {
      if (active) setInventorySummary({ loading: false, error: inventoryError.message, total: 0, lowStock: 0 });
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = range === 'custom' ? { range, from, to } : { range };
    getAdminDashboardSummary(params, controller.signal)
      .then((result) => setData(result))
      .catch((requestError) => { if (requestError.name !== 'AbortError') setError(requestError.message || 'Dashboard data could not be loaded.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [range, from, to, refreshKey]);

  const recentOrders = useMemo(() => data?.recentOrders || [], [data]);
  const summary = data?.summary;
  const selectedRange = data?.range ? `${data.range.from} – ${data.range.to}` : 'Selected range';
  const status = (name) => data?.statuses?.find((entry) => entry._id === name)?.count || 0;

  if (!data && loading) return <section className="admin-overview-state" aria-live="polite"><RefreshCw size={21} className="dashboard-spin" />Loading dashboard data…</section>;
  if (!data && error) return <section className="admin-overview-state is-error" role="alert"><AlertCircle size={22} /><div><strong>Dashboard data is unavailable</strong><p>{error}</p><button type="button" onClick={() => setRefreshKey((value) => value + 1)}>Try again</button></div></section>;

  return <>
    <section className="dashboard-range-bar" aria-label="Dashboard date range">
      <div className="period-tabs" role="group" aria-label="Select dashboard date range">{ranges.map(([key, label]) => <button key={key} type="button" aria-pressed={range === key} className={range === key ? 'is-selected' : ''} onClick={() => setRange(key)}>{label}</button>)}</div>
      <button type="button" className={`dashboard-custom-toggle ${range === 'custom' ? 'is-selected' : ''}`} onClick={() => { if (range !== 'custom') { const start = data?.range.from || ''; const end = data?.range.to || ''; setFrom(start); setTo(end); setDraftFrom(start); setDraftTo(end); } setRange('custom'); }}>Custom range</button>
      {range === 'custom' && <div className="dashboard-date-inputs"><label>From <input type="date" value={draftFrom} onChange={(event) => setDraftFrom(event.target.value)} /></label><label>To <input type="date" value={draftTo} onChange={(event) => setDraftTo(event.target.value)} /></label><button type="button" className="dashboard-custom-toggle" disabled={!draftFrom || !draftTo || draftFrom > draftTo} onClick={() => { setFrom(draftFrom); setTo(draftTo); }}>Apply</button></div>}
      <button className="dashboard-refresh" type="button" onClick={() => setRefreshKey((value) => value + 1)} disabled={loading} aria-label="Refresh dashboard"><RefreshCw size={16} />{loading ? 'Refreshing…' : 'Refresh'}</button>
      {loading && <span className="dashboard-updating" role="status">{data ? `Updating · currently showing ${data.range.from} to ${data.range.to}` : 'Updating'}</span>}
      {error && <span className="dashboard-inline-error" role="alert">{error}{data ? ` Showing the last successful data for ${data.range.from} to ${data.range.to}.` : ''}</span>}
    </section>

    <section className="admin-kpis" aria-label="Key performance indicators">
      <article className="kpi-card kpi-green"><span className="kpi-icon"><Boxes size={27} /></span><div><h2>COLLECTED REVENUE</h2><strong>{money(summary?.collectedRevenue)}</strong><p>Paid, non-cancelled orders</p></div></article>
      <article className="kpi-card kpi-blue"><span className="kpi-icon"><ShoppingCart size={27} /></span><div><h2>ORDERS</h2><strong>{summary?.totalOrders || 0}</strong><p>{selectedRange}</p></div></article>
      <article className="kpi-card kpi-orange"><span className="kpi-icon"><CreditCard size={27} /></span><div><h2>AVERAGE ORDER VALUE</h2><strong>{money(summary?.averageOrderValue)}</strong><p>Excludes cancelled orders</p></div></article>
      <article className="kpi-card kpi-purple"><span className="kpi-icon"><CircleX size={27} /></span><div><h2>CANCELLED ORDERS</h2><strong>{summary?.cancelledOrders || 0}</strong><p>Within selected range</p></div></article>
    </section>

    <div className="admin-content-grid">
      <section className="admin-panel sales-panel" id="sales">
        <div className="sales-heading"><PanelTitle icon={BarChart3}>Sales Overview</PanelTitle><span className="dashboard-range-caption">{selectedRange} · {data.range.timeZone}</span></div>
        <div className="sales-inner"><TrendChart rows={data.trend} total={summary?.collectedRevenue} previousTotal={data.comparison?.collectedRevenue} selectedRange={selectedRange} /><div className="order-statistics"><h3><Archive size={19} />Order Statistics</h3><div className="status-card status-pending"><Clock3 /><strong>{summary?.pendingOrders || 0}</strong><span>Pending Orders</span></div><div className="status-card status-completed"><CheckCircle2 /><strong>{status('COMPLETED')}</strong><span>Completed Orders</span></div><div className="status-card status-preparing"><ChefHat /><strong>{status('PREPARING')}</strong><span>Preparing Orders</span></div><div className="status-card status-cancelled"><CircleX /><strong>{summary?.cancelledOrders || 0}</strong><span>Cancelled Orders</span></div></div></div>
      </section>

      <div className="admin-right-rail">
        <section className="admin-panel quick-panel"><PanelTitle icon={PackagePlus}>Quick Actions</PanelTitle><div className="quick-actions"><button className="quick-primary" type="button" onClick={() => setActive('Menu Management')}><PackagePlus size={18} />Add Product</button><button className="quick-pos-action" type="button" onClick={() => setActive('POS Billing')}><CreditCard size={18} />Open POS Billing</button><button type="button" onClick={() => setActive('Orders')}><ShoppingCart size={18} />View Orders</button><button type="button" onClick={() => data && downloadSummary(data)} disabled={!data}><ArrowDownToLine size={18} />Download Report</button></div></section>
        <section className="admin-panel notifications-panel"><PanelTitle icon={Bell}>Notifications</PanelTitle><EmptyNote>Notifications are not configured for this dashboard.</EmptyNote></section>
      </div>

      <section className="admin-panel orders-panel" id="orders"><PanelTitle icon={Archive} action={<button className="panel-action dashboard-link-button" type="button" onClick={() => setActive('Orders')}>View All <ArrowRight size={13} /></button>}>Recent Orders</PanelTitle><div className="orders-table-wrap"><table className="orders-table"><thead><tr><th>Order ID</th><th>Customer</th><th>Item</th><th>Amount</th><th>Fulfillment</th><th>Status</th><th>Payment</th></tr></thead><tbody>{recentOrders.map((order) => <tr key={order._id || order.orderNumber}><td>#{order.orderNumber}</td><td>{order.customer?.name || '—'}</td><td>{order.firstItem}{order.itemCount > 1 ? ` +${order.itemCount - 1}` : ''}</td><td>{money(order.total)}</td><td>{formatStatus(order.fulfillment)}</td><td><span className={`order-badge ${statusName(order.status)}`}>{formatStatus(order.status)}</span></td><td>{formatStatus(order.payment?.status)}</td></tr>)}</tbody></table>{!recentOrders.length && <EmptyNote>{query ? 'No recent orders match this search.' : 'No orders in this date range.'}</EmptyNote>}</div></section>

      <section className="admin-panel products-panel" id="products"><PanelTitle icon={Star}>Top Products</PanelTitle>{data.topProducts.length ? data.topProducts.map((product) => <article className="best-product" key={product.productId || product.name}>{product.image ? <img src={product.image} alt={product.name} /> : <span className="dashboard-product-placeholder"><Coffee size={21} /></span>}<div><strong>{product.name}</strong><span>{product.units} units sold</span></div><b>{money(product.sales)}</b></article>) : <EmptyNote>No paid product sales in this date range.</EmptyNote>}</section>

      <section className="admin-panel compact-panel customers-panel"><PanelTitle icon={Users}>Customers</PanelTitle><EmptyNote>Customer profiles and customer totals are not available in the current data model.</EmptyNote></section>
      <section className="admin-panel compact-panel payment-panel"><PanelTitle icon={CreditCard}>Collected by Payment Method</PanelTitle>{data.payments.length ? data.payments.map((item) => <SummaryRow key={item._id} name={formatStatus(item._id)} amount={money(item.collectedRevenue)} count={item.count} max={summary?.collectedRevenue} tone="gold" />) : <EmptyNote>No collected payments in this date range.</EmptyNote>}<small className="dashboard-footnote">Due orders are excluded.</small></section>
      <section className="admin-panel compact-panel fulfillment-panel"><PanelTitle icon={Truck}>Fulfillment Summary</PanelTitle>{data.fulfillment.length ? data.fulfillment.map((item) => <SummaryRow key={item._id} name={formatStatus(item._id)} amount={`${item.count} orders`} count={item.count} max={summary?.totalOrders} tone="green" />) : <EmptyNote>No fulfillment activity.</EmptyNote>}</section>
      <section className="admin-panel compact-panel inventory-panel" id="inventory"><PanelTitle icon={AlertCircle} action={<button className="panel-action dashboard-link-button" type="button" onClick={() => setActive('Inventory')}>Open Inventory <ArrowRight size={13} /></button>}>Inventory</PanelTitle>{inventorySummary.loading ? <EmptyNote>Loading inventory status…</EmptyNote> : inventorySummary.error ? <div className="dashboard-inventory-unavailable" role="status"><EmptyNote>Inventory data is unavailable from the configured database.</EmptyNote><small>{inventorySummary.error}</small></div> : <><div className="dashboard-inventory-counts"><div><strong>{inventorySummary.total}</strong><span>Tracked items</span></div><div><strong>{inventorySummary.lowStock}</strong><span>At or below minimum</span></div></div>{inventorySummary.total === 0 && <EmptyNote>No inventory records are configured.</EmptyNote>}</>}</section>

      <section className="admin-panel compact-panel dashboard-categories"><PanelTitle icon={Boxes}>Category Performance</PanelTitle>{data.categories.length ? data.categories.map((category) => <SummaryRow key={category.name} name={category.name} amount={money(category.sales)} count={category.units} max={summary?.collectedRevenue} tone="brown" />) : <EmptyNote>No category sales in this date range.</EmptyNote>}</section>
      <section className="admin-panel compact-panel dashboard-data-notes"><PanelTitle icon={AlertCircle}>Data notes</PanelTitle><ul>{data.notes.map((note) => <li key={note}>{note}</li>)}</ul><small>Channel status: {data.availability.channelAnalytics ? 'available' : 'not tracked'}</small></section>
    </div>
      <footer className="admin-footer"><span>Glamour Cafe Admin</span><span>Database-backed order reporting · {data.range.timeZone}</span><span>Viewed at {new Date().toLocaleString('en-IN', { timeZone: data.range.timeZone })}</span></footer>
  </>;
}

function SummaryRow({ name, amount, count, max, tone }) {
  const percent = max > 0 ? Math.min(100, Math.max(0, (count / max) * 100)) : 0;
  return <div className="summary-row"><div><strong>{name}</strong><span>{amount} <small>({count})</small></span></div><div className="summary-track"><i className={tone} style={{ width: `${percent}%` }} /></div></div>;
}
