import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, ArrowUpRight, Boxes, Check, Circle, Clock3, Download, Eye, Filter, Package, Pencil, Plus, RefreshCw, Search, X } from 'lucide-react';
import { getAdminMenu } from '../../services/adminManagement.js';
import {
  createInventoryAdjustment, createInventoryItem, getInventoryItems, getInventoryMovements,
  getInventoryRecipes, saveInventoryRecipe, updateInventoryItem,
} from '../../services/adminFeatures.js';
import {
  adjustmentIdempotencyKey, inventoryStatus, validateInventoryItem,
  validateRecipeIngredients, validateStockAdjustment,
} from '../../services/adminFeatureUtils.js';
import '../../styles/admin-premium-sections.css';
import { hasPermission } from '../../auth/permissions.js';

const statusClass = (status) => status.toLowerCase().replaceAll(' ', '-');

function Heading({ title, subtitle, actions }) {
  return <div className="ps-heading"><span className="ps-heading-icon"><Boxes size={31} /></span><div><h1>{title}</h1><p>{subtitle}</p></div><div className="ps-heading-actions">{actions}</div></div>;
}
function Button({ children, primary = false, ...props }) { return <button className={`ps-button ${primary ? 'primary' : ''}`} {...props}>{children}</button>; }
function Kpis({ items }) {
  return <div className="ps-kpis">{items.map(({ icon: Icon, title, value, tone }) => <article className={`ps-kpi ${tone}`} key={title}><span className="ps-kpi-icon"><Icon size={27} /></span><div><h2>{title}</h2><strong>{value}</strong></div></article>)}</div>;
}

function ItemDialog({ item, onClose, onSave, busy }) {
  const [form, setForm] = useState(item ? {
    name: item.name, category: item.category, minimumQuantity: String(item.minimumQuantity), isActive: item.isActive,
  } : { name: '', category: '', baseUnit: 'g', openingQuantity: '0', minimumQuantity: '0' });
  const [error, setError] = useState('');
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  async function submit(event) {
    event.preventDefault(); setError('');
    const parsed = validateInventoryItem(form, { editing: Boolean(item) });
    if (parsed.error) { setError(parsed.error); return; }
    try { await onSave(parsed.value); }
    catch (saveError) { setError(saveError.message); }
  }
  return <div className="ps-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="ps-modal" onSubmit={submit}><button type="button" className="ps-modal-close" aria-label="Close item form" disabled={busy} onClick={onClose}><X size={19} /></button><h2>{item ? 'Edit Stock Item' : 'Add Stock Item'}</h2><label>Item name<input required maxLength="100" value={form.name} onChange={(event) => set('name', event.target.value)} /></label><label>Category<input maxLength="80" value={form.category} onChange={(event) => set('category', event.target.value)} placeholder="Other" /></label>{!item && <><label>Base unit<select value={form.baseUnit} onChange={(event) => set('baseUnit', event.target.value)}><option value="g">Grams (g)</option><option value="ml">Millilitres (ml)</option><option value="each">Each</option></select></label><label>Opening stock<input required type="number" min="0" step="1" value={form.openingQuantity} onChange={(event) => set('openingQuantity', event.target.value)} /></label></>}<label>Minimum stock<input required type="number" min="0" step="1" value={form.minimumQuantity} onChange={(event) => set('minimumQuantity', event.target.value)} /></label>{item && <label className="ps-check-label"><input type="checkbox" checked={form.isActive} onChange={(event) => set('isActive', event.target.checked)} /> Active item</label>}{error && <p className="ps-form-error" role="alert">{error}</p>}<Button primary type="submit" disabled={busy}>{busy ? 'Saving…' : item ? 'Save changes' : 'Add item'}</Button></form></div>;
}

function AdjustmentDialog({ item, onClose, onSave, busy }) {
  const [form, setForm] = useState({ direction: 'IN', quantityBaseUnits: '', reason: '' });
  const [error, setError] = useState('');
  const [idempotencyKey] = useState(adjustmentIdempotencyKey);
  async function submit(event) {
    event.preventDefault(); setError('');
    const parsed = validateStockAdjustment(form);
    if (parsed.error) { setError(parsed.error); return; }
    try { await onSave(parsed.value, idempotencyKey); }
    catch (saveError) { setError(saveError.message); }
  }
  return <div className="ps-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="ps-modal" onSubmit={submit}><button type="button" className="ps-modal-close" aria-label="Close adjustment form" disabled={busy} onClick={onClose}><X size={19} /></button><h2>Adjust Stock</h2><p className="ps-modal-hint">{item.name}: {item.quantityOnHand} {item.baseUnit} available</p><label>Adjustment type<select value={form.direction} onChange={(event) => setForm({ ...form, direction: event.target.value })}><option value="IN">Stock in</option><option value="OUT">Stock out</option><option value="SET">Set counted balance</option></select></label><label>{form.direction === 'SET' ? 'New stock balance' : 'Quantity'}<input required type="number" min="0" step="1" value={form.quantityBaseUnits} onChange={(event) => setForm({ ...form, quantityBaseUnits: event.target.value })} /></label><label>Reason<textarea required maxLength="240" rows="3" value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>{error && <p className="ps-form-error" role="alert">{error}</p>}<Button primary type="submit" disabled={busy}>{busy ? 'Saving…' : 'Record adjustment'}</Button></form></div>;
}

function RecipeDialog({ recipe, items, menuItems, onClose, onSave, busy }) {
  const [menuProductId, setMenuProductId] = useState(recipe?.menuProductId || '');
  const [ingredients, setIngredients] = useState(recipe?.ingredients?.map((line) => ({ ...line, quantityBaseUnits: String(line.quantityBaseUnits) })) || [{ inventoryItemId: '', quantityBaseUnits: '' }]);
  const [error, setError] = useState('');
  function setLine(index, key, value) { setIngredients((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, [key]: value } : line)); }
  async function submit(event) {
    event.preventDefault(); setError('');
    if (!menuProductId) { setError('Choose a menu product.'); return; }
    const values = ingredients.map((line) => ({ inventoryItemId: line.inventoryItemId, quantityBaseUnits: Number(line.quantityBaseUnits) }));
    const parsed = validateRecipeIngredients(values);
    if (parsed.error) { setError(parsed.error); return; }
    try { await onSave(menuProductId, parsed.value); }
    catch (saveError) { setError(saveError.message); }
  }
  return <div className="ps-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><form className="ps-modal ps-recipe-modal" onSubmit={submit}><button type="button" className="ps-modal-close" aria-label="Close recipe form" disabled={busy} onClick={onClose}><X size={19} /></button><h2>{recipe ? 'Edit Menu Recipe' : 'Add Menu Recipe'}</h2><label>Menu product<select required disabled={Boolean(recipe)} value={menuProductId} onChange={(event) => setMenuProductId(event.target.value)}><option value="">Choose product</option>{menuItems.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>{ingredients.map((line, index) => <div className="ps-recipe-line" key={index}><label>Ingredient<select required value={line.inventoryItemId} onChange={(event) => setLine(index, 'inventoryItemId', event.target.value)}><option value="">Choose item</option>{items.filter((item) => item.isActive).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.baseUnit})</option>)}</select></label><label>Base units<input required type="number" min="1" step="1" value={line.quantityBaseUnits} onChange={(event) => setLine(index, 'quantityBaseUnits', event.target.value)} /></label><button className="ps-icon-btn danger" type="button" aria-label={`Remove ingredient ${index + 1}`} disabled={ingredients.length === 1} onClick={() => setIngredients((current) => current.filter((_, lineIndex) => lineIndex !== index))}><X size={16} /></button></div>)}<button className="ps-link" type="button" onClick={() => setIngredients((current) => [...current, { inventoryItemId: '', quantityBaseUnits: '' }])} disabled={ingredients.length >= 100}><Plus size={15} />Add ingredient</button>{error && <p className="ps-form-error" role="alert">{error}</p>}<Button primary type="submit" disabled={busy || !menuItems.length || !items.length}>{busy ? 'Saving…' : 'Save recipe'}</Button></form></div>;
}

export default function InventoryManagementPage({ admin }) {
  const canWrite = hasPermission(admin, 'inventory:manage');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [recipes, setRecipes] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [tab, setTab] = useState('items');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [category, setCategory] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [movementState, setMovementState] = useState(null);
  const [movementPage, setMovementPage] = useState(1);
  const [movementData, setMovementData] = useState({ movements: [], total: 0 });
  const [movementLoading, setMovementLoading] = useState(false);
  const [movementError, setMovementError] = useState('');
  const [recipeError, setRecipeError] = useState('');
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [recipeLoading, setRecipeLoading] = useState(false);

  const loadItems = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await getInventoryItems({ page, limit: 100, search: debouncedSearch, category, ...(statusFilter ? { stockStatus: statusFilter.toUpperCase().replaceAll(' ', '_') } : {}) });
      setItems(data.items); setTotal(data.total);
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [category, debouncedSearch, page, statusFilter]);

  const loadRecipes = useCallback(async () => {
    setRecipeLoading(true); setRecipeError('');
    try {
      const [recipeData, menuData] = await Promise.all([getInventoryRecipes(), getAdminMenu()]);
      setRecipes(recipeData); setMenuItems((menuData.items || []).filter((item) => item.isActive));
    } catch (loadError) { setRecipeError(loadError.message); }
    finally { setRecipeLoading(false); }
  }, []);

  useEffect(() => { loadItems(); }, [loadItems]);
  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 220);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => { if (tab === 'recipes') loadRecipes(); }, [loadRecipes, tab]);
  useEffect(() => {
    if (!movementState) return undefined;
    let active = true;
    setMovementLoading(true); setMovementError('');
    getInventoryMovements(movementState.id, { page: movementPage, limit: 10 }).then((data) => {
      if (active) setMovementData(data);
    }).catch((loadError) => { if (active) setMovementError(loadError.message); })
      .finally(() => { if (active) setMovementLoading(false); });
    return () => { active = false; };
  }, [movementPage, movementState]);

  const categories = useMemo(() => [...new Set(items.map((item) => item.category))].sort(), [items]);
  const visibleItems = items;
  const pages = Math.max(1, Math.ceil(total / 100));
  const inStock = items.filter((item) => inventoryStatus(item) === 'In Stock').length;
  const lowStock = items.filter((item) => inventoryStatus(item) === 'Low Stock').length;
  const outOfStock = items.filter((item) => inventoryStatus(item) === 'Out of Stock').length;

  async function saveItem(value) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (dialog.item) await updateInventoryItem(dialog.item.id, value);
      else await createInventoryItem(value);
      setDialog(null); setNotice(dialog.item ? 'Inventory item updated.' : 'Inventory item created.');
      await loadItems();
    } finally { setBusy(false); }
  }
  async function saveAdjustment(value, idempotencyKey) {
    setBusy(true); setError(''); setNotice('');
    try {
      await createInventoryAdjustment(dialog.item.id, value, idempotencyKey);
      setDialog(null); setNotice('Stock adjustment recorded.');
      await loadItems();
    } finally { setBusy(false); }
  }
  async function saveRecipe(menuProductId, ingredients) {
    setBusy(true); setRecipeError(''); setNotice('');
    try {
      const recipe = await saveInventoryRecipe(menuProductId, ingredients);
      setDialog(null); setNotice(`Recipe saved for ${menuItems.find((item) => item.id === menuProductId)?.name || menuProductId}.`);
      setRecipes((current) => [...current.filter((entry) => entry.menuProductId !== menuProductId), recipe]);
    } catch (saveError) { throw saveError; }
    finally { setBusy(false); }
  }

  return <section className="ps-page inventory-page">
    <div className="ps-heading"><span className="ps-heading-icon"><Boxes size={31} /></span><div><h1>Inventory Management</h1><p>Track stock levels, manage supplies and get low stock alerts</p></div><div className="ps-heading-actions"><Button type="button" onClick={loadItems} disabled={loading}><RefreshCw size={16} />Refresh</Button>{canWrite && tab === 'items' && <Button primary type="button" onClick={() => setDialog({ type: 'item' })}><Plus size={18} />Add Stock Item</Button>}{canWrite && tab === 'recipes' && <Button primary type="button" disabled={!menuItems.length || !items.length} onClick={() => setDialog({ type: 'recipe' })}><Plus size={18} />Add Recipe</Button>}</div></div>
    {notice && <p className="ps-feedback ps-feedback-success" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={15} /></button></p>}
    <Kpis items={[{ icon: Package, title: 'Items in loaded page', value: loading ? '…' : error ? 'Unavailable' : String(items.length), tone: 'green' }, { icon: Check, title: 'In Stock', value: loading ? '…' : error ? 'Unavailable' : String(inStock), tone: 'blue' }, { icon: AlertTriangle, title: 'Low Stock', value: loading ? '…' : error ? 'Unavailable' : String(lowStock), tone: 'orange' }, { icon: Circle, title: 'Out of Stock', value: loading ? '…' : error ? 'Unavailable' : String(outOfStock), tone: 'purple' }]} />
    <div className="ps-tabs"><button type="button" className={tab === 'items' ? 'active' : ''} aria-pressed={tab === 'items'} onClick={() => setTab('items')}>All Items</button><button type="button" className={tab === 'recipes' ? 'active' : ''} aria-pressed={tab === 'recipes'} onClick={() => setTab('recipes')}>Menu Recipes</button></div>
    {tab === 'items' ? <>
      <div className="ps-controls"><label className="ps-search"><Search size={18} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search inventory items…" aria-label="Search inventory items" /></label><select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }} aria-label="Filter inventory category"><option value="">All Categories</option>{categories.map((value) => <option key={value}>{value}</option>)}</select><select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }} aria-label="Filter inventory status"><option value="">All Status</option><option>In Stock</option><option>Low Stock</option><option>Out of Stock</option></select><button className="ps-link" type="button" onClick={() => { setSearch(''); setCategory(''); setStatusFilter(''); setPage(1); }}><Filter size={15} />Reset</button></div>
      {error && <div className="ps-error" role="alert"><span>{error}</span><button type="button" onClick={loadItems}>Retry</button></div>}
      {loading ? <p className="ps-empty" role="status">Loading inventory from the database…</p> : !error && <><div className="ps-table-wrap"><table className="ps-table inventory-table"><thead><tr><th>Item Name</th><th>Category</th><th>Current Stock</th><th>Minimum Stock</th><th>Base Unit</th><th>Stock Status</th><th>Actions</th></tr></thead><tbody>{visibleItems.map((item, index) => { const status = inventoryStatus(item); return <tr key={item.id}><td><span className={`ps-product-icon product-${index % 4}`}><Package size={19} /></span><b>{item.name}</b></td><td><span className="ps-category">{item.category}</span></td><td><b>{item.quantityOnHand}</b></td><td>{item.minimumQuantity}</td><td>{item.baseUnit}</td><td><span className={`ps-stock ${statusClass(status)}`}>{status}</span></td><td><div className="ps-row-actions">{canWrite && <><button type="button" className="ps-icon-btn" title={`Edit ${item.name}`} aria-label={`Edit ${item.name}`} onClick={() => setDialog({ type: 'item', item })}><Pencil size={16} /></button><button type="button" className="ps-icon-btn" title={`Adjust ${item.name} stock`} aria-label={`Adjust ${item.name} stock`} onClick={() => setDialog({ type: 'adjustment', item })}><ArrowDownToLine size={16} /></button></>}<button type="button" className="ps-icon-btn" title={`View ${item.name} movements`} aria-label={`View ${item.name} movements`} onClick={() => { setMovementState(item); setMovementPage(1); }}><Eye size={16} /></button></div></td></tr>; })}</tbody></table>{visibleItems.length === 0 && <p className="ps-empty">{total === 0 ? 'No inventory records are available.' : 'No items match these filters.'}</p>}</div>{pages > 1 && <div className="ps-pagination"><span>Page {page} of {pages} · {total} items</span><div><button type="button" aria-label="Previous inventory page" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>‹</button><button type="button" aria-label="Next inventory page" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>›</button></div></div>}</>}
    </> : <>
      {recipeError && <div className="ps-error" role="alert"><span>{recipeError}</span><button type="button" onClick={loadRecipes}>Retry</button></div>}
      {recipeLoading ? <p className="ps-empty" role="status">Loading menu recipes…</p> : !recipeError && <div className="ps-table-wrap"><table className="ps-table inventory-table"><thead><tr><th>Menu Product</th><th>Ingredients</th><th>Recipe Version</th><th>Actions</th></tr></thead><tbody>{recipes.map((recipe) => <tr key={recipe.menuProductId}><td><b>{menuItems.find((item) => item.id === recipe.menuProductId)?.name || recipe.menuProductId}</b></td><td>{recipe.ingredients.map((line) => `${items.find((item) => item.id === line.inventoryItemId)?.name || line.inventoryItemId}: ${line.quantityBaseUnits} ${items.find((item) => item.id === line.inventoryItemId)?.baseUnit || 'units'}`).join(', ')}</td><td>{recipe.version}</td><td>{canWrite && <button type="button" className="ps-icon-btn" aria-label={`Edit recipe for ${recipe.menuProductId}`} onClick={() => setDialog({ type: 'recipe', recipe })}><Pencil size={16} /></button>}</td></tr>)}</tbody></table>{recipes.length === 0 && <p className="ps-empty">No menu ingredient recipes are configured.</p>}</div>}
    </>}
    {dialog?.type === 'item' && <ItemDialog item={dialog.item} busy={busy} onClose={() => setDialog(null)} onSave={saveItem} />}
    {dialog?.type === 'adjustment' && <AdjustmentDialog item={dialog.item} busy={busy} onClose={() => setDialog(null)} onSave={saveAdjustment} />}
    {dialog?.type === 'recipe' && <RecipeDialog recipe={dialog.recipe} items={items} menuItems={menuItems} busy={busy} onClose={() => setDialog(null)} onSave={saveRecipe} />}
    {movementState && <div className="ps-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setMovementState(null); }}><section className="ps-modal ps-movement-modal" role="dialog" aria-modal="true" aria-labelledby="ps-movement-title"><button className="ps-modal-close" type="button" aria-label="Close movement history" onClick={() => setMovementState(null)}><X size={19} /></button><h2 id="ps-movement-title">{movementState.name} Stock History</h2>{movementError && <p className="ps-form-error" role="alert">{movementError}</p>}{movementLoading ? <p className="ps-empty" role="status">Loading movements…</p> : movementData.movements.length ? <div className="ps-movement-list">{movementData.movements.map((movement) => <article key={movement.id}><span className="ps-movement-icon"><Clock3 size={16} /></span><div><b>{movement.kind.replaceAll('_', ' ')}</b><small>{movement.reason} · {movement.recordedByRole}</small><time>{new Date(movement.occurredAt).toLocaleString('en-IN')}</time></div><strong>{movement.deltaBaseUnits > 0 ? '+' : ''}{movement.deltaBaseUnits} {movementState.baseUnit}<small>Balance {movement.balanceAfterBaseUnits}</small></strong></article>)}</div> : !movementError && <p className="ps-empty">No stock movements recorded.</p>}{movementData.total > 10 && <div className="ps-pagination"><span>{movementData.total} movements</span><div><button type="button" disabled={movementPage <= 1} onClick={() => setMovementPage((current) => current - 1)}>Previous</button><button type="button" disabled={movementPage * 10 >= movementData.total} onClick={() => setMovementPage((current) => current + 1)}>Next</button></div></div>}</section></div>}
  </section>;
}
