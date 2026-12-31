import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Boxes, Check, Coffee, CreditCard, Download,
  Eye, EyeOff, FileUp, Grid2X2, Pencil, Plus, Search, Star, Trash2, X,
} from 'lucide-react';
import {
  createMenuItem, deleteMenuItem, getAdminCategories, getAdminMenu, updateMenuItem,
} from '../../services/adminManagement.js';
import '../../styles/admin-management.css';
import { hasPermission } from '../../auth/permissions.js';

const pageSize = 5;
const emptyForm = { name: '', description: '', price: '', image: '', categoryId: '', isActive: true, isFeatured: false };
const imageForCategory = (name = '') => ({ coffee: '/assets/images/gallery-espresso.png', tea: '/assets/images/gallery-brewing.png', 'cold beverages': '/assets/images/gallery-iced-drinks.png', desserts: '/assets/images/gallery-pastry.png', snacks: '/assets/images/cold-brew-Photoroom.png', food: '/assets/images/gallery-coffee-shop.png' }[name.toLowerCase()] || '/assets/images/gallery-latte-art.png');

function useReveal(dependencies = []) {
  const ref = useRef(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const items = root.querySelectorAll('[data-reveal]');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      items.forEach((item) => item.classList.add('is-revealed'));
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add('is-revealed'); observer.unobserve(entry.target); }
    }), { threshold: 0.08, rootMargin: '0px 0px -25px 0px' });
    items.forEach((item, index) => { item.style.setProperty('--reveal-delay', `${Math.min(index % 6, 5) * 55}ms`); observer.observe(item); });
    return () => observer.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
  return ref;
}

function Kpi({ tone, icon: Icon, title, value, note }) {
  return <article className={`mg-kpi mg-${tone}`} data-reveal><span className="mg-kpi-icon"><Icon size={28} strokeWidth={2} /></span><div className="mg-kpi-copy"><h2>{title}</h2><strong>{value}</strong></div><span className="mg-kpi-note">{note}</span></article>;
}

function ItemDialog({ item, categories, onClose, onSave, saving }) {
  const [form, setForm] = useState(item ? { ...item, price: String(item.price), categoryId: item.categoryId || '' } : emptyForm);
  const [error, setError] = useState('');
  const field = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  async function submit(event) {
    event.preventDefault(); setError('');
    const price = Number(form.price);
    if (!Number.isFinite(price) || price < 0) { setError('Enter a valid non-negative price.'); return; }
    try { await onSave({ ...form, price, categoryId: form.categoryId || null }); }
    catch (saveError) { setError(saveError.message); }
  }
  return <div className="mg-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><section className="mg-dialog" role="dialog" aria-modal="true" aria-labelledby="mg-item-title"><button className="mg-dialog-close" type="button" aria-label="Close" onClick={onClose}><X size={18} /></button><p className="mg-eyebrow">MENU CATALOG</p><h2 id="mg-item-title">{item ? 'Edit menu item' : 'Add menu item'}</h2><form onSubmit={submit} className="mg-form"><label>Item name<input required maxLength="100" value={form.name} onChange={(event) => field('name', event.target.value)} /></label><label>Description<textarea required maxLength="500" rows="3" value={form.description} onChange={(event) => field('description', event.target.value)} /></label><div className="mg-form-row"><label>Price (₹)<input required type="number" min="0" step="0.01" value={form.price} onChange={(event) => field('price', event.target.value)} /></label><label>Category<select value={form.categoryId} onChange={(event) => field('categoryId', event.target.value)}><option value="">Unassigned</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label></div><label>Image path<input maxLength="500" placeholder="/assets/images/..." value={form.image || ''} onChange={(event) => field('image', event.target.value)} /></label><div className="mg-check-row"><label><input type="checkbox" checked={form.isActive} onChange={(event) => field('isActive', event.target.checked)} /> Active</label><label><input type="checkbox" checked={form.isFeatured} onChange={(event) => field('isFeatured', event.target.checked)} /> Featured</label></div>{error && <p className="mg-alert" role="alert">{error}</p>}<div className="mg-dialog-actions"><button type="button" className="mg-button mg-button-soft" onClick={onClose}>Cancel</button><button type="submit" className="mg-button mg-button-primary" disabled={saving}>{saving ? 'Saving…' : item ? 'Save changes' : 'Add item'}</button></div></form></section></div>;
}

export default function MenuManagement({ admin }) {
  const [items, setItems] = useState([]); const [categories, setCategories] = useState([]); const [summary, setSummary] = useState({ totalItems: 0, activeItems: 0, inactiveItems: 0, featuredItems: 0 });
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(''); const [categoryFilter, setCategoryFilter] = useState(''); const [statusFilter, setStatusFilter] = useState('all'); const [sort, setSort] = useState('newest'); const [page, setPage] = useState(1);
  const [dialogItem, setDialogItem] = useState(null); const [dialogOpen, setDialogOpen] = useState(false); const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState([]); const uploadRef = useRef(null); const canEdit = hasPermission(admin, 'menu:manage'); const canDelete = hasPermission(admin, 'menu:delete');
  async function refresh() {
    setError('');
    try { const [menuData, categoryData] = await Promise.all([getAdminMenu(), getAdminCategories()]); setItems(menuData.items); setSummary(menuData.summary); setCategories(categoryData.categories); }
    catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const rows = items.filter((item) => (!normalized || `${item.name} ${item.description} ${item.categoryName}`.toLowerCase().includes(normalized))
      && (!categoryFilter || item.categoryId === categoryFilter)
      && (statusFilter === 'all' || (statusFilter === 'active' ? item.isActive : !item.isActive)));
    rows.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'price-low' ? a.price - b.price : sort === 'price-high' ? b.price - a.price : new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return rows;
  }, [items, query, categoryFilter, statusFilter, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)); const currentPage = Math.min(page, pages); const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const revealRef = useReveal([loading, rows.map((item) => item.id).join('|')]);
  async function saveItem(values) {
    setSaving(true);
    try { if (dialogItem) await updateMenuItem(dialogItem.id, values); else await createMenuItem(values); setDialogOpen(false); setNotice(dialogItem ? 'Menu item updated.' : 'Menu item created.'); await refresh(); }
    finally { setSaving(false); }
  }
  async function toggleItem(item, field) {
    try { await updateMenuItem(item.id, { [field]: !item[field] }); setNotice(`${item.name} updated.`); await refresh(); }
    catch (actionError) { setError(actionError.message); }
  }
  async function removeItem(item) {
    if (!window.confirm(`Delete “${item.name}”? This cannot be undone.`)) return;
    try { await deleteMenuItem(item.id); setSelected((current) => current.filter((id) => id !== item.id)); setNotice('Menu item deleted.'); await refresh(); }
    catch (actionError) { setError(actionError.message); }
  }
  function exportCsv() {
    const values = [['Name', 'Description', 'Price', 'Category', 'Active', 'Featured', 'Image'], ...filtered.map((item) => [item.name, item.description, item.price, item.categoryName, item.isActive, item.isFeatured, item.image])];
    const csv = values.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'glamour-cafe-menu.csv'; link.click(); URL.revokeObjectURL(url);
  }
  async function importJson(file) {
    try {
      const payload = JSON.parse(await file.text()); const imported = Array.isArray(payload) ? payload : payload.items;
      if (!Array.isArray(imported)) throw new Error('Choose a JSON file containing an array of menu items.');
      for (const value of imported) await createMenuItem({ name: value.name, description: value.description, price: Number(value.price), image: value.image || '', categoryId: value.categoryId || null, isActive: value.isActive !== false, isFeatured: Boolean(value.isFeatured) });
      setNotice(`${imported.length} menu item${imported.length === 1 ? '' : 's'} imported.`); await refresh();
    } catch (importError) { setError(importError.message || 'The import could not be completed.'); }
    finally { if (uploadRef.current) uploadRef.current.value = ''; }
  }
  const categoriesForNav = [{ id: '', name: 'All Items', icon: Grid2X2 }, ...categories.map((category) => ({ ...category, icon: category.name.toLowerCase().includes('coffee') ? Coffee : category.name.toLowerCase().includes('tea') ? Coffee : Boxes }))];
  return <section className="mg-page mg-menu-page" ref={revealRef}>
    <header className="mg-page-heading" data-reveal><div><p className="mg-eyebrow">CATALOG & AVAILABILITY</p><h1>Menu Management</h1><p>Add, update and manage your cafe menu items</p></div><div className="mg-heading-actions"><input ref={uploadRef} className="mg-file-input" type="file" accept="application/json,.json" onChange={(event) => event.target.files?.[0] && importJson(event.target.files[0])} /><button type="button" className="mg-button mg-button-soft" onClick={exportCsv}><Download size={18} />Export CSV</button><button type="button" className="mg-button mg-button-soft" onClick={() => uploadRef.current?.click()} disabled={!canEdit}><FileUp size={18} />Import JSON</button><button type="button" className="mg-button mg-button-primary" onClick={() => { setDialogItem(null); setDialogOpen(true); }} disabled={!canEdit}><Plus size={19} />Add New Item</button></div></header>
    <div className="mg-kpi-grid"><Kpi tone="green" icon={Coffee} title="Total Menu Items" value={summary.totalItems} note="All catalog items" /><Kpi tone="blue" icon={Boxes} title="Active Items" value={summary.activeItems} note="Available to customers" /><Kpi tone="orange" icon={EyeOff} title="Inactive Items" value={summary.inactiveItems} note="Hidden from ordering" /><Kpi tone="purple" icon={Star} title="Featured Items" value={summary.featuredItems} note="Highlighted in menu" /></div>
    {error && <p className="mg-alert" role="alert">{error} <button type="button" onClick={refresh}>Retry</button></p>}{notice && <p className="mg-notice" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={14} /></button></p>}
    <nav className="mg-category-nav" aria-label="Filter menu by category"><strong>Categories:</strong>{categoriesForNav.map(({ id, name, icon: Icon }) => <button type="button" key={id || 'all'} className={categoryFilter === id ? 'is-active' : ''} aria-pressed={categoryFilter === id} onClick={() => { setCategoryFilter(id); setPage(1); }}><Icon size={19} />{name}</button>)}</nav>
    <div className="mg-controls" data-reveal><label className="mg-search"><Search size={19} /><input aria-label="Search menu items" placeholder="Search menu items…" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label><label className="mg-select"><span className="sr-only">All categories</span><select value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setPage(1); }}><option value="">All Categories</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label><label className="mg-select"><span className="sr-only">Item status</span><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="all">All Status</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label><label className="mg-select"><span className="sr-only">Sort items</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">Sort by: Newest</option><option value="name">Sort by: Name</option><option value="price-low">Price: Low to high</option><option value="price-high">Price: High to low</option></select></label></div>
    <div className="mg-table-shell" data-reveal><div className="mg-table-scroll"><table className="mg-menu-table"><thead><tr><th><input type="checkbox" aria-label="Select visible items" checked={rows.length > 0 && rows.every((item) => selected.includes(item.id))} onChange={(event) => setSelected((current) => event.target.checked ? [...new Set([...current, ...rows.map((item) => item.id)])] : current.filter((id) => !rows.some((item) => item.id === id)))} /></th><th>Image</th><th>Item Name</th><th>Category</th><th>Price (₹)</th><th>Status</th><th>Featured</th><th>Actions</th></tr></thead><tbody>{rows.map((item) => <tr key={item.id} data-reveal><td><input type="checkbox" aria-label={`Select ${item.name}`} checked={selected.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /></td><td><img className="mg-item-image" src={item.image || imageForCategory(item.categoryName)} alt="" /></td><td><strong className="mg-item-name">{item.name}</strong><span className="mg-item-description">{item.description}</span></td><td><span className="mg-category-chip"><Coffee size={16} />{item.categoryName || 'Unassigned'}</span></td><td className="mg-price">₹{Number(item.price).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td><td><button className={`mg-state-toggle ${item.isActive ? 'active' : ''}`} type="button" aria-pressed={item.isActive} disabled={!canEdit} onClick={() => toggleItem(item, 'isActive')}><i />{item.isActive ? 'Active' : 'Inactive'}</button></td><td><button className={`mg-feature-toggle ${item.isFeatured ? 'active' : ''}`} type="button" aria-pressed={item.isFeatured} disabled={!canEdit} onClick={() => toggleItem(item, 'isFeatured')}><Star size={15} fill={item.isFeatured ? 'currentColor' : 'none'} />{item.isFeatured ? 'Featured' : 'Not Featured'}</button></td><td><span className="mg-row-actions"><button type="button" aria-label={`Edit ${item.name}`} title={canEdit ? 'Edit item' : 'Staff access is read-only'} disabled={!canEdit} onClick={() => { setDialogItem(item); setDialogOpen(true); }}><Pencil size={16} /></button><button type="button" aria-label={`Delete ${item.name}`} title={canDelete ? 'Delete item' : 'Only owners can delete items'} disabled={!canDelete} onClick={() => removeItem(item)}><Trash2 size={16} /></button></span></td></tr>)}</tbody></table>{!loading && !rows.length && <div className="mg-empty"><Coffee size={26} /><strong>{items.length ? 'No menu items match these filters' : 'Your menu catalog is empty'}</strong><span>{items.length ? 'Try another search or filter.' : 'Add a menu item to start building your catalog.'}</span>{canEdit && <button type="button" className="mg-button mg-button-primary" onClick={() => { setDialogItem(null); setDialogOpen(true); }}><Plus size={17} />Add first item</button>}</div>}{loading && <div className="mg-empty">Loading menu catalog…</div>}</div></div>
    <footer className="mg-pagination"><span>Showing {filtered.length ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, filtered.length)} of {filtered.length} items</span><div><button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft size={17} /></button>{Array.from({ length: pages }, (_, index) => index + 1).slice(Math.max(0, currentPage - 2), currentPage + 2).map((number) => <button key={number} type="button" className={currentPage === number ? 'is-current' : ''} aria-current={currentPage === number ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>)}<button type="button" aria-label="Next page" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}><ArrowRight size={17} /></button></div></footer>
    {!canEdit && <p className="mg-role-note"><Eye size={14} /> Staff role: menu catalog is read-only.</p>}
    {dialogOpen && <ItemDialog item={dialogItem} categories={categories} onClose={() => setDialogOpen(false)} onSave={saveItem} saving={saving} />}
  </section>;
}
