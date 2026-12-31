import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Boxes, Coffee, Folder, Grid2X2, Pencil, Plus, Search, Trash2, X, EyeOff, Eye } from 'lucide-react';
import { createCategory, deleteCategory, getAdminCategories, updateCategory } from '../../services/adminManagement.js';
import '../../styles/admin-management.css';
import { hasPermission } from '../../auth/permissions.js';

const pageSize = 6;
const categoryImages = {
  coffee: '/assets/images/gallery-latte-art.png', tea: '/assets/images/gallery-brewing.png',
  'cold beverages': '/assets/images/gallery-iced-drinks.png', desserts: '/assets/images/gallery-pastry.png',
  snacks: '/assets/images/cold-brew-Photoroom.png', food: '/assets/images/gallery-coffee-shop.png',
};
const fallbackImage = '/assets/images/gallery-espresso.png';
const imageForCategory = (name, supplied) => supplied || categoryImages[name?.toLowerCase()] || fallbackImage;

function useCategoryReveal(dependencies = []) {
  const ref = useRef(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    const cards = root.querySelectorAll('[data-reveal]');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cards.forEach((card) => card.classList.add('is-revealed'));
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add('is-revealed'); observer.unobserve(entry.target); }
    }), { threshold: 0.08, rootMargin: '0px 0px -25px 0px' });
    cards.forEach((card, index) => { card.style.setProperty('--reveal-delay', `${index % 3 * 65}ms`); observer.observe(card); });
    return () => observer.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
  return ref;
}

function CategoryKpi({ tone, icon: Icon, title, value, note }) {
  return <article className={`mg-kpi mg-${tone}`} data-reveal><span className="mg-kpi-icon"><Icon size={28} strokeWidth={2} /></span><div className="mg-kpi-copy"><h2>{title}</h2><strong>{value}</strong></div><span className="mg-kpi-note">{note}</span></article>;
}

function CategoryDialog({ category, onClose, onSave, saving }) {
  const [form, setForm] = useState(category ? { name: category.name, description: category.description || '', image: category.image || '', isActive: category.isActive } : { name: '', description: '', image: '', isActive: true });
  const [error, setError] = useState('');
  const field = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  async function submit(event) { event.preventDefault(); setError(''); try { await onSave(form); } catch (saveError) { setError(saveError.message); } }
  return <div className="mg-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><section className="mg-dialog" role="dialog" aria-modal="true" aria-labelledby="mg-category-title"><button className="mg-dialog-close" type="button" aria-label="Close" onClick={onClose}><X size={18} /></button><p className="mg-eyebrow">MENU ORGANIZATION</p><h2 id="mg-category-title">{category ? 'Edit category' : 'Add new category'}</h2><form className="mg-form" onSubmit={submit}><label>Category name<input required maxLength="60" value={form.name} onChange={(event) => field('name', event.target.value)} /></label><label>Description<textarea rows="3" maxLength="180" value={form.description} onChange={(event) => field('description', event.target.value)} /></label><label>Image path<input maxLength="500" placeholder="/assets/images/..." value={form.image} onChange={(event) => field('image', event.target.value)} /></label><label className="mg-single-check"><input type="checkbox" checked={form.isActive} onChange={(event) => field('isActive', event.target.checked)} /> Active category</label>{error && <p className="mg-alert" role="alert">{error}</p>}<div className="mg-dialog-actions"><button type="button" className="mg-button mg-button-soft" onClick={onClose}>Cancel</button><button type="submit" className="mg-button mg-button-primary" disabled={saving}>{saving ? 'Saving…' : category ? 'Save changes' : 'Add category'}</button></div></form></section></div>;
}

export default function CategoriesManagement({ admin }) {
  const [categories, setCategories] = useState([]); const [summary, setSummary] = useState({ totalCategories: 0, totalItems: 0, activeCategories: 0, inactiveCategories: 0 });
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [query, setQuery] = useState(''); const [status, setStatus] = useState('all'); const [sort, setSort] = useState('newest'); const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false); const [dialogCategory, setDialogCategory] = useState(null); const [saving, setSaving] = useState(false);
  const canEdit = hasPermission(admin, 'menu:manage'); const canDelete = hasPermission(admin, 'menu:delete');
  async function refresh() {
    setError('');
    try { const data = await getAdminCategories(); setCategories(data.categories); setSummary(data.summary); }
    catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const result = categories.filter((category) => (!normalized || `${category.name} ${category.description}`.toLowerCase().includes(normalized)) && (status === 'all' || (status === 'active' ? category.isActive : !category.isActive)));
    result.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'items' ? b.itemCount - a.itemCount : new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return result;
  }, [categories, query, status, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)); const currentPage = Math.min(page, pages); const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const revealRef = useCategoryReveal([loading, rows.map((category) => category.id).join('|')]);
  async function saveCategory(value) {
    setSaving(true);
    try { if (dialogCategory) await updateCategory(dialogCategory.id, value); else await createCategory(value); setDialogOpen(false); setNotice(dialogCategory ? 'Category updated.' : 'Category created.'); await refresh(); }
    finally { setSaving(false); }
  }
  async function toggleCategory(category) {
    try { await updateCategory(category.id, { isActive: !category.isActive }); setNotice(`${category.name} updated.`); await refresh(); }
    catch (actionError) { setError(actionError.message); }
  }
  async function removeCategory(category) {
    if (!window.confirm(`Delete “${category.name}”? Categories with assigned items cannot be deleted.`)) return;
    try { await deleteCategory(category.id); setNotice('Category deleted.'); await refresh(); }
    catch (actionError) { setError(actionError.message); }
  }
  return <section className="mg-page mg-categories-page" ref={revealRef}>
    <header className="mg-page-heading" data-reveal><div><p className="mg-eyebrow">MENU ORGANIZATION</p><h1>Categories Management</h1><p>Create, update and manage menu categories for your cafe</p></div><div className="mg-heading-actions"><button type="button" className="mg-button mg-button-primary" onClick={() => { setDialogCategory(null); setDialogOpen(true); }} disabled={!canEdit}><Plus size={19} />Add New Category</button></div></header>
    <div className="mg-kpi-grid"><CategoryKpi tone="green" icon={Folder} title="Total Categories" value={summary.totalCategories} note="Catalog groups" /><CategoryKpi tone="blue" icon={Boxes} title="Total Menu Items" value={summary.totalItems} note="Items across menu" /><CategoryKpi tone="orange" icon={Coffee} title="Active Categories" value={summary.activeCategories} note="Available groups" /><CategoryKpi tone="purple" icon={EyeOff} title="Inactive Categories" value={summary.inactiveCategories} note="Hidden groups" /></div>
    {error && <p className="mg-alert" role="alert">{error} <button type="button" onClick={refresh}>Retry</button></p>}{notice && <p className="mg-notice" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={14} /></button></p>}
    <div className="mg-controls mg-category-controls" data-reveal><label className="mg-search"><Search size={19} /><input aria-label="Search categories" placeholder="Search categories…" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label><label className="mg-select"><span className="sr-only">Category status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="all">All Status</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label><label className="mg-select"><span className="sr-only">Sort categories</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">Sort by: Newest</option><option value="name">Sort by: Name</option><option value="items">Sort by: Item count</option></select></label></div>
    <div className="mg-category-grid">{rows.map((category) => <article className="mg-category-card" data-reveal key={category.id}><div className="mg-category-image-wrap"><img src={imageForCategory(category.name, category.image)} alt="" /><div className="mg-card-actions"><button type="button" title={canEdit ? 'Edit category' : 'Staff access is read-only'} aria-label={`Edit ${category.name}`} disabled={!canEdit} onClick={() => { setDialogCategory(category); setDialogOpen(true); }}><Pencil size={17} /></button><button type="button" title={canDelete ? 'Delete category' : 'Only owners can delete categories'} aria-label={`Delete ${category.name}`} disabled={!canDelete} onClick={() => removeCategory(category)}><Trash2 size={17} /></button></div></div><div className="mg-category-content"><div className="mg-category-title-row"><h2>{category.name}</h2><button className={`mg-category-state ${category.isActive ? 'active' : ''}`} type="button" aria-pressed={category.isActive} disabled={!canEdit} onClick={() => toggleCategory(category)}><i />{category.isActive ? 'Active' : 'Inactive'}</button></div><p>{category.description || 'No category description yet.'}</p><span className="mg-category-count"><Boxes size={18} />{category.itemCount} {category.itemCount === 1 ? 'Item' : 'Items'}</span></div></article>)}{!loading && !rows.length && <div className="mg-category-empty"><Grid2X2 size={30} /><strong>{categories.length ? 'No categories match these filters' : 'No categories yet'}</strong><span>{categories.length ? 'Try another search or status filter.' : 'Create categories to organize your menu items. Existing items remain unchanged until assigned.'}</span>{canEdit && !categories.length && <button className="mg-button mg-button-primary" type="button" onClick={() => { setDialogCategory(null); setDialogOpen(true); }}><Plus size={17} />Create first category</button>}</div>}{loading && <div className="mg-category-empty">Loading categories…</div>}</div>
    <footer className="mg-pagination"><span>Showing {filtered.length ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, filtered.length)} of {filtered.length} categories</span><div><button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft size={17} /></button>{Array.from({ length: pages }, (_, index) => index + 1).map((number) => <button key={number} type="button" className={number === currentPage ? 'is-current' : ''} aria-current={number === currentPage ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>)}<button type="button" aria-label="Next page" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}><ArrowRight size={17} /></button></div></footer>
    {!canEdit && <p className="mg-role-note"><Eye size={14} /> Staff role: categories are read-only.</p>}
    {dialogOpen && <CategoryDialog category={dialogCategory} onClose={() => setDialogOpen(false)} onSave={saveCategory} saving={saving} />}
  </section>;
}
