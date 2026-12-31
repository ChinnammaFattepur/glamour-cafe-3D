import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, ChevronLeft, ChevronRight, Clock3, Mail, MessageSquareText, RefreshCw, Search, UserRound } from 'lucide-react';
import { getContactEnquiries, updateContactEnquiryStatus } from '../../services/adminWorkspace.js';
import '../../styles/admin-contact-enquiries.css';
import { hasPermission } from '../../auth/permissions.js';

const statuses = ['New', 'In Progress', 'Resolved'];
const formatDate = (value) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export default function ContactEnquiriesPage({ admin }) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, pages: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const allowed = hasPermission(admin, 'contact:read');

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError('');
    try {
      const data = await getContactEnquiries({ page, limit: 10, status, search });
      setItems(data.items || []);
      setPagination(data.pagination || { total: 0, pages: 0 });
      if (selected && !(data.items || []).some((item) => item.id === selected.id)) setSelected(null);
    } catch (requestError) {
      setError(requestError.message || 'Contact enquiries could not be loaded.');
    } finally { setLoading(false); }
  }, [allowed, page, status, search, selected]);

  useEffect(() => { load(); }, [load]);

  async function changeStatus(nextStatus) {
    if (!selected || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await updateContactEnquiryStatus(selected.id, nextStatus);
      setSelected(data.enquiry);
      setNotice(`Enquiry status updated to ${nextStatus}.`);
      await load();
    } catch (requestError) {
      setError(requestError.message || 'The enquiry status could not be updated.');
    } finally { setBusy(false); }
  }

  function applySearch(event) {
    event.preventDefault();
    setPage(1);
    setSearch(query.trim());
  }

  if (!allowed) return <section className="ce-page"><div className="ce-empty"><AlertCircle /><h1>Contact enquiries</h1><p>Only owners and managers can view customer enquiries.</p></div></section>;

  return <section className="ce-page" aria-labelledby="ce-title">
    <header className="ce-heading"><span className="ce-heading-icon"><MessageSquareText /></span><div><p>GUEST MESSAGES</p><h1 id="ce-title">Contact Enquiries</h1><span>Review messages received from the cafe contact form.</span></div><button type="button" className="ce-refresh" onClick={load} disabled={loading}><RefreshCw size={16} />Refresh</button></header>
    <div className="ce-toolbar"><form className="ce-search" onSubmit={applySearch}><Search size={17} /><input aria-label="Search contact enquiries" placeholder="Search name, email, phone or message" value={query} onChange={(event) => setQuery(event.target.value)} /><button type="submit">Search</button></form><label className="ce-filter">Status<select aria-label="Filter contact enquiries by status" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="all">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}</select></label></div>
    {notice && <p className="ce-notice" role="status"><Check size={16} />{notice}</p>}
    {error && <div className="ce-error" role="alert"><AlertCircle size={17} />{error}<button type="button" onClick={load}>Retry</button></div>}
    <div className="ce-layout">
      <div className="ce-list-panel"><div className="ce-list-heading"><strong>Enquiry inbox</strong><span>{pagination.total} {pagination.total === 1 ? 'message' : 'messages'}</span></div>
        {loading ? <p className="ce-empty">Loading contact enquiries…</p> : items.length ? <div className="ce-list">{items.map((item) => <button type="button" className={`ce-row${selected?.id === item.id ? ' selected' : ''}`} key={item.id} onClick={() => { setSelected(item); setNotice(''); }}><span className="ce-row-top"><b>{item.name}</b><time>{formatDate(item.createdAt)}</time></span><span className="ce-row-meta">{item.email} · {item.inquiryType}</span><span className="ce-row-message">{item.message}</span><span className={`ce-status ce-status-${item.status.toLowerCase().replaceAll(' ', '-')}`}>{item.status}</span></button>)}</div> : <p className="ce-empty">No contact enquiries match these filters.</p>}
        <div className="ce-pagination"><span>Page {page} of {Math.max(1, pagination.pages || 1)}</span><div><button type="button" aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={17} /></button><button type="button" aria-label="Next page" disabled={page >= pagination.pages || loading} onClick={() => setPage((value) => value + 1)}><ChevronRight size={17} /></button></div></div>
      </div>
      <aside className="ce-detail-panel" aria-label="Selected enquiry details">{selected ? <><div className="ce-detail-heading"><span className="ce-detail-icon"><UserRound /></span><div><h2>{selected.name}</h2><span>{selected.inquiryType}</span></div><span className={`ce-status ce-status-${selected.status.toLowerCase().replaceAll(' ', '-')}`}>{selected.status}</span></div><dl><div><dt><Mail size={15} />Email</dt><dd><a href={`mailto:${selected.email}`}>{selected.email}</a></dd></div>{selected.phone && <div><dt>Phone</dt><dd><a href={`tel:${selected.phone.replaceAll(' ', '')}`}>{selected.phone}</a></dd></div>}<div><dt><Clock3 size={15} />Received</dt><dd>{formatDate(selected.createdAt)}</dd></div><div className="ce-detail-message"><dt>Message</dt><dd>{selected.message}</dd></div></dl><label className="ce-status-edit">Update status<select aria-label="Update enquiry status" disabled={busy} value={selected.status} onChange={(event) => changeStatus(event.target.value)}>{statuses.map((value) => <option key={value}>{value}</option>)}</select></label></> : <div className="ce-empty ce-select-empty"><MessageSquareText /><h2>Select an enquiry</h2><p>Choose a message to review its details and status.</p></div>}</aside>
    </div>
  </section>;
}
