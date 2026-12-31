import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { getAdminOrders } from '../../services/adminOrders.js';
import { getAdminCustomers, getContactEnquiries, getStaff } from '../../services/adminWorkspace.js';
import { getInventoryItems } from '../../services/adminFeatures.js';
import { getAdminCategories, getAdminMenu } from '../../services/adminManagement.js';
import { getAdminUsers } from '../../services/adminUsers.js';
import { hasPermission } from '../../auth/permissions.js';

const sections = { orders: 'Orders', menu: 'Menu Management', categories: 'Categories', customers: 'Customers', staff: 'Staff Management', users: 'User Management', inventory: 'Inventory', contact: 'Contact Enquiries' };

export default function GlobalAdminSearch({ admin, onNavigate }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const term = query.trim();
    const id = ++requestId.current;
    if (term.length < 2) { setResults([]); setError(''); setLoading(false); return undefined; }
    const timer = setTimeout(async () => {
      setLoading(true); setError('');
      const jobs = [];
      if (hasPermission(admin, 'orders:read')) jobs.push(getAdminOrders({ search: term, status: 'ALL', page: 1, limit: 4 }).then((data) => (data.orders || []).map((item) => ({ section: sections.orders, title: `Order ${item.orderNumber}`, detail: `${item.customer?.name || 'Customer'} · ${item.status}`, key: item.id || item._id }))));
      if (hasPermission(admin, 'menu:read')) jobs.push(getAdminMenu({ search: term, limit: 4 }).then((data) => (data.items || []).map((item) => ({ section: sections.menu, title: item.name, detail: item.categoryName || 'Menu item', key: item.id }))));
      if (hasPermission(admin, 'menu:read')) jobs.push(getAdminCategories().then((data) => (data.categories || []).filter((item) => `${item.name} ${item.description || ''}`.toLowerCase().includes(term.toLowerCase())).slice(0, 4).map((item) => ({ section: sections.categories, title: item.name, detail: 'Menu category', key: item.id }))));
      if (hasPermission(admin, 'customers:read')) jobs.push(getAdminCustomers({ search: term, page: 1, limit: 4 }).then((data) => (data.customers || []).map((item) => ({ section: sections.customers, title: item.name || 'Customer', detail: item.phone || '', key: item.id }))));
      if (hasPermission(admin, 'staff:read')) jobs.push(getStaff({ search: term, page: 1, limit: 4 }).then((data) => (data.items || []).map((item) => ({ section: sections.staff, title: item.name, detail: item.staffId || item.email || item.role || '', key: item.id }))));
      if (hasPermission(admin, 'users:manage')) jobs.push(getAdminUsers().then((data) => data.filter((item) => `${item.name} ${item.email} ${item.role}`.toLowerCase().includes(term.toLowerCase())).slice(0, 4).map((item) => ({ section: sections.users, title: item.name, detail: `${item.email} · ${item.role}`, key: item.id }))));
      if (hasPermission(admin, 'inventory:read')) jobs.push(getInventoryItems({ search: term, page: 1, limit: 4 }).then((data) => (data.items || []).map((item) => ({ section: sections.inventory, title: item.name, detail: item.category || item.unit || 'Inventory item', key: item.id }))));
      if (hasPermission(admin, 'contact:read')) jobs.push(getContactEnquiries({ search: term, page: 1, limit: 4 }).then((data) => (data.items || []).map((item) => ({ section: sections.contact, title: item.name, detail: item.inquiryType || item.email, key: item.id }))));
      const settled = await Promise.allSettled(jobs);
      if (id !== requestId.current) return;
      const matches = settled.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
      setResults(matches);
      setError(settled.length && settled.every((result) => result.status === 'rejected') ? 'Search is temporarily unavailable. Try again.' : '');
      setActiveIndex(0); setLoading(false);
    }, 240);
    return () => clearTimeout(timer);
  }, [admin, query]);

  function choose(result) { onNavigate(result.section); setOpen(false); setQuery(''); }
  function handleKeyDown(event) {
    if (event.key === 'ArrowDown' && results.length) { event.preventDefault(); setActiveIndex((index) => (index + 1) % results.length); }
    else if (event.key === 'ArrowUp' && results.length) { event.preventDefault(); setActiveIndex((index) => (index + results.length - 1) % results.length); }
    else if (event.key === 'Enter' && results[activeIndex]) { event.preventDefault(); choose(results[activeIndex]); }
    else if (event.key === 'Escape') { setOpen(false); }
  }

  return <div className="admin-global-search">
    <label className="admin-search"><Search size={18} /><input aria-label="Search accessible dashboard records" placeholder="Search orders, menu, people, inventory…" value={query} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }} onKeyDown={handleKeyDown} /><kbd>⌘ K</kbd>{query && <button type="button" aria-label="Clear dashboard search" onClick={() => { setQuery(''); setOpen(false); }}><X size={15} /></button>}</label>
    {open && query.trim().length >= 2 && <div className="admin-global-results" role="listbox" aria-label="Dashboard search results">
      {loading ? <p role="status">Searching accessible records…</p> : error ? <p role="alert">{error}</p> : results.length ? <>{[...new Set(results.map((result) => result.section))].map((section) => <div className="admin-global-group" key={section}><strong>{section}</strong>{results.filter((result) => result.section === section).map((result) => { const index = results.indexOf(result); return <button type="button" role="option" aria-selected={activeIndex === index} key={`${section}-${result.key || result.title}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => choose(result)}><span><b>{result.title}</b><small>{result.detail}</small></span><ArrowRight size={15} /></button>; })}</div>)}</> : <p>No matching records. Try another name, number, or keyword.</p>}
    </div>}
  </div>;
}
