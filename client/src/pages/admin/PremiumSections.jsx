import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowUpRight, BarChart3, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Crown, Download, Eye, Search, ShoppingBag, ShoppingCart, Star, Users, X } from 'lucide-react';
import '../../styles/admin-premium-sections.css';
import { getAdminCustomerOrders, getAdminCustomers, getAdminSalesReport } from '../../services/adminWorkspace.js';

const rupee = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const displayDate = (value) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '?';

function Header({ icon: Icon, title, subtitle, actions }) { return <div className="ps-heading"><span className="ps-heading-icon"><Icon size={31}/></span><div><h1>{title}</h1><p>{subtitle}</p></div><div className="ps-heading-actions">{actions}</div></div>; }
function Kpis({ items }) { return <div className="ps-kpis">{items.map(({ icon: Icon, title, value, change, tone }) => <article className={`ps-kpi ${tone}`} key={title}><span className="ps-kpi-icon"><Icon size={29}/></span><div><h2>{title}</h2><strong>{value}</strong></div><span className="ps-kpi-change"><ArrowUpRight size={16}/>{change}</span></article>)}</div>; }
function Button({ children, primary = false, ...props }) { return <button className={`ps-button ${primary ? 'primary' : ''}`} {...props}>{children}</button>; }
function useScrollReveal() { const ref = useRef(null); useEffect(() => { const root = ref.current; if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; const nodes = root.querySelectorAll('[data-ps-reveal]'); if (!('IntersectionObserver' in window)) { nodes.forEach((node) => node.classList.add('ps-visible')); return; } const observer = new IntersectionObserver((entries) => entries.forEach((entry) => { if (entry.isIntersecting) { entry.target.classList.add('ps-visible'); observer.unobserve(entry.target); } }), { threshold: .08, rootMargin: '0px 0px -24px 0px' }); nodes.forEach((node) => observer.observe(node)); return () => observer.disconnect(); }, []); return ref; }
function SidePanel({ title, icon: Icon, children }) { return <section className="ps-panel"><div className="ps-panel-title"><h2><Icon size={21}/>{title}</h2></div>{children}</section>; }
function downloadCsv(filename, rows) { const content = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n'); const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0); }

export function CustomersPage() {
  const revealRef = useScrollReveal();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyState, setHistoryState] = useState({ loading: false, error: '' });

  const load = async () => {
    setLoading(true); setError('');
    try { setData(await getAdminCustomers({ page, limit: 10, search })); }
    catch (err) { setData(null); setError(err.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { const timer = setTimeout(load, 250); return () => clearTimeout(timer); }, [page, search]);
  const openCustomer = async (customer) => {
    setSelected(customer); setHistory(null); setHistoryState({ loading: true, error: '' });
    try { setHistory(await getAdminCustomerOrders(customer.id, { page: 1, limit: 10 })); }
    catch (err) { setHistoryState({ loading: false, error: err.message }); return; }
    setHistoryState({ loading: false, error: '' });
  };
  const summary = data?.summary || {};
  const customers = data?.customers || [];
  const pages = data?.pagination?.pages || 1;

  return <div className="ps-page customers-page" ref={revealRef}>
    <div data-ps-reveal><Header icon={Users} title="Customers Management" subtitle="Review customer activity and order history" actions={<span>Customer profiles are derived from stored orders</span>}/></div>
    <div data-ps-reveal><Kpis items={[
      { icon: Users, title: 'Identified Customers', value: summary.identifiedCustomers ?? '—', change: 'From orders', tone: 'green' },
      { icon: ShoppingBag, title: 'Identified Orders', value: summary.identifiedOrders ?? '—', change: 'Phone available', tone: 'blue' },
      { icon: Users, title: 'Returning Customers', value: summary.returningCustomers ?? '—', change: '2+ orders', tone: 'orange' },
      { icon: Activity, title: 'Collected Spend', value: summary.collectedSpend === undefined ? '—' : rupee(summary.collectedSpend), change: 'Paid orders', tone: 'purple' },
    ]}/></div>
    <div className="ps-two-col" data-ps-reveal>
      <main className="ps-main-col">
        <div className="ps-controls"><label className="ps-search"><Search size={18}/><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search by name or phone..." aria-label="Search customers by name or phone"/></label></div>
        {loading ? <p className="ps-empty" role="status">Loading customers…</p> : error ? <p className="ps-empty" role="alert">{error} <Button onClick={load}>Retry</Button></p> : <>
          <div className="ps-table-wrap"><table className="ps-table customer-table"><thead><tr><th>Customer</th><th>Phone</th><th>Total Orders</th><th>Collected Spend</th><th>Last Order</th><th>Details</th></tr></thead><tbody>{customers.map((customer, index) => <tr key={customer.id}>
            <td><span className={`ps-person person-${index % 5}`}>{initials(customer.name)}</span><span className="ps-customer-name"><b>{customer.name || 'Name unavailable'}</b><small>Email, status and membership unavailable</small></span></td>
            <td>{customer.phone || '—'}</td><td>{customer.totalOrders}</td><td><b>{rupee(customer.collectedSpend)}</b></td><td>{displayDate(customer.lastOrderAt)}</td>
            <td><button className="ps-icon-btn" title={`View orders for ${customer.name || 'customer'}`} onClick={() => openCustomer(customer)}><Eye size={17}/></button></td>
          </tr>)}</tbody></table>{!customers.length && <p className="ps-empty">No customer records are available for this search.</p>}</div>
          <div className="ps-pagination"><span>Showing {data?.pagination?.total ? ((page - 1) * 10 + 1) : 0} – {Math.min(page * 10, data?.pagination?.total || 0)} of {data?.pagination?.total || 0} identified customers</span><div><button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18}/></button><span>{page} / {pages}</span><button aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={18}/></button></div></div>
        </>}
      </main>
      <aside className="ps-rail"><SidePanel title="Customer Insights" icon={BarChart3}><p className="ps-empty">Email, membership and customer status are not stored in the current order data.</p><p>Orders without a usable phone: {summary.unidentifiedOrders ?? '—'}</p></SidePanel><SidePanel title="Top Customers" icon={Star}>{(data?.topCustomers || []).map((customer, index) => <div className="ps-top-customer" key={customer.id}><span className={`ps-person person-${index}`}>{initials(customer.name)}</span><div><b>{customer.name || 'Name unavailable'}</b><small>{customer.totalOrders} orders · {rupee(customer.collectedSpend)} collected</small></div><Crown className={`crown-${index}`} size={20}/></div>)}{!data?.topCustomers?.length && <p className="ps-empty">No customer activity available.</p>}</SidePanel></aside>
    </div>
    {selected && <div className="ps-modal-backdrop" onClick={() => setSelected(null)}><section className="ps-modal" onClick={(event) => event.stopPropagation()}><button type="button" className="ps-modal-close" onClick={() => setSelected(null)} aria-label="Close"><X size={19}/></button><h2>Customer Order History</h2><p><b>{selected.name || 'Name unavailable'}</b> · {selected.phone || 'Phone unavailable'}</p>
      {historyState.loading ? <p role="status">Loading order history…</p> : historyState.error ? <p role="alert">{historyState.error} <Button onClick={() => openCustomer(selected)}>Retry</Button></p> : history ? <><p>{history.summary.totalOrders} orders · {rupee(history.summary.collectedSpend)} collected</p><div className="ps-table-wrap"><table className="ps-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th></tr></thead><tbody>{history.orders.map((order) => <tr key={order.id}><td>{order.orderNumber}</td><td>{displayDate(order.createdAt)}</td><td>{order.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}</td><td>{rupee(order.total)}</td><td>{order.paymentStatus} · {order.paymentMethod || '—'}</td><td>{order.status}</td></tr>)}</tbody></table></div></> : <p className="ps-empty">No order history found.</p>}
    </section></div>}
  </div>;
}

function RevenueChart({ trend = [] }) {
  const values = trend.map((row) => Number(row.collectedRevenue || 0));
  const max = Math.max(1, ...values);
  if (!values.length) return <p className="ps-empty">No sales trend is available for this period.</p>;
  const x = (index) => 36 + (values.length > 1 ? index * 456 / (values.length - 1) : 228);
  const y = (index) => 155 - values[index] / max * 120;
  return <svg className="ps-revenue-chart" viewBox="0 0 520 200" role="img" aria-label="Collected revenue trend"><line x1="36" x2="492" y1="155" y2="155" className="ps-gridline"/><polyline points={values.map((_, index) => `${x(index)},${y(index)}`).join(' ')} className="ps-line"/>{trend.map((row, index) => <circle key={row._id} cx={x(index)} cy={y(index)} r="4" className="ps-dot"><title>{`${row._id}: ${rupee(row.collectedRevenue)}`}</title></circle>)}<text x="36" y="184">{trend[0]._id}</text><text x="492" y="184" textAnchor="end">{trend.at(-1)._id}</text></svg>;
}

export function SalesPage() {
  const revealRef = useScrollReveal();
  const [period, setPeriod] = useState('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = async () => {
    setLoading(true); setError('');
    try { setData(await getAdminSalesReport({ period, page, limit: 10, ...(period === 'custom' ? { from, to } : {}) })); }
    catch (err) { setData(null); setError(err.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [period, from, to, page]);
  const summary = data?.summary || {};
  const exportCsv = () => downloadCsv('sales-report.csv', [['Order', 'Customer', 'Items', 'Order value', 'Collected revenue', 'Fulfillment', 'Payment status', 'Payment method', 'Date'], ...(data?.orders || []).map((order) => [order.orderNumber, order.customer?.name || '', order.items.map((item) => `${item.name} x ${item.quantity}`).join('; '), order.total, order.status === 'CANCELLED' || order.payment?.status !== 'PAID' ? 0 : order.total, order.fulfillment, order.payment?.status, order.payment?.method, displayDate(order.createdAt)])]);
  return <div className="ps-page sales-page" ref={revealRef}>
    <div data-ps-reveal><Header icon={BarChart3} title="Sales & Revenue" subtitle="Order value and collected revenue from stored orders" actions={<><label className="ps-date"><CalendarDays size={18}/><select value={period} onChange={(event) => { setPeriod(event.target.value); setPage(1); }} aria-label="Sales date range"><option value="30d">Last 30 Days</option><option value="7d">Last 7 Days</option><option value="year">This Year</option><option value="custom">Custom Range</option></select><ChevronDown size={16}/></label>{period === 'custom' && <><input type="date" aria-label="From date" value={from} onChange={(event) => setFrom(event.target.value)}/><input type="date" aria-label="To date" value={to} onChange={(event) => setTo(event.target.value)}/></>}<button className="ps-button primary" onClick={exportCsv} disabled={!data?.orders?.length}><Download size={17}/>Export Report</button></>}/></div>
    <div data-ps-reveal><Kpis items={[
      { icon: Activity, title: 'Collected Revenue', value: summary.collectedRevenue === undefined ? '—' : rupee(summary.collectedRevenue), change: 'Paid orders only', tone: 'green' },
      { icon: ShoppingCart, title: 'Orders', value: summary.orderCount ?? '—', change: 'Selected period', tone: 'blue' },
      { icon: ShoppingBag, title: 'Average Order Value', value: summary.averageOrderValue === undefined ? '—' : rupee(summary.averageOrderValue), change: 'Non-cancelled orders', tone: 'orange' },
      { icon: Users, title: 'Customer Count', value: summary.customerCount ?? 'Unavailable', change: 'No stable customer ID', tone: 'purple' },
    ]}/></div>
    {loading ? <p className="ps-empty" role="status">Loading sales data…</p> : error ? <p className="ps-empty" role="alert">{error} <Button onClick={load}>Retry</Button></p> : <>
      <div className="ps-sales-analytics" data-ps-reveal><SidePanel title="Collected Revenue Trend" icon={BarChart3}><RevenueChart trend={data?.trend}/></SidePanel><SidePanel title="Payment Methods" icon={Star}>{data?.paymentMethods?.length ? <div className="ps-legend">{data.paymentMethods.map((row) => <div key={row.method}><i style={{ background: '#c17b38' }}/>{row.method}<b>{rupee(row.amount)} · {row.orders}</b></div>)}</div> : <p className="ps-empty">No paid orders for this period.</p>}</SidePanel><SidePanel title="Order Value Breakdown" icon={Activity}><div className="ps-breakdown"><div><span>Non-cancelled order value</span><b>{rupee(summary.orderValue)}</b></div><div><span>Collected (paid)</span><b>{rupee(summary.collectedRevenue)}</b></div><div><span>Unpaid order value</span><b>{rupee(summary.unpaidOrderValue)}</b></div><div><span>Refunded order value</span><b>{rupee(summary.refundedOrderValue)}</b></div><small>Partial refund amounts are unavailable in stored order data.</small></div></SidePanel></div>
      <div className="ps-sales-bottom" data-ps-reveal><SidePanel title="Sales Orders" icon={ShoppingBag}><div className="ps-table-wrap"><table className="ps-table sales-table"><thead><tr><th>Order ID</th><th>Customer</th><th>Items</th><th>Order Value</th><th>Type</th><th>Payment</th><th>Date &amp; Time</th></tr></thead><tbody>{(data?.orders || []).map((order) => <tr key={order._id}><td>{order.orderNumber}</td><td>{order.customer?.name || '—'}</td><td>{order.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}</td><td>{rupee(order.total)}</td><td>{order.fulfillment}</td><td>{order.payment?.status} · {order.payment?.method}</td><td>{displayDate(order.createdAt)}</td></tr>)}</tbody></table>{!data?.orders?.length && <p className="ps-empty">No orders found for this period.</p>}</div><div className="ps-pagination"><span>Showing {data?.orders?.length || 0} of {data?.pagination?.total || 0} orders</span><div><button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18}/></button><span>{page} / {data?.pagination?.pages || 1}</span><button aria-label="Next page" disabled={page >= (data?.pagination?.pages || 1)} onClick={() => setPage(page + 1)}><ChevronRight size={18}/></button></div></div></SidePanel><SidePanel title="Top Items in Paid Orders" icon={Star}>{data?.topItems?.length ? data.topItems.map((item, index) => <div className="ps-best-item" key={item.productId}><span className={`ps-person person-${index}`}>{initials(item.name)}</span><div><b>{item.name}</b><small>{item.quantity} units · {rupee(item.collectedValue)}</small></div></div>) : <p className="ps-empty">No paid item data for this period.</p>}</SidePanel></div>
    </>}
  </div>;
}
