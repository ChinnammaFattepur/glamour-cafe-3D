import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChefHat, Eye, EyeOff, Filter, KeyRound, Pencil, Plus, RefreshCw, Search, UserPlus, UserRoundX, Users, UserCheck, X } from 'lucide-react';
import { createAdminRole, createAdminUser, getAdminRoles, getAdminUsers, updateAdminUser } from '../../services/adminUsers.js';
import '../../styles/user-management.css';

const emptyForm = { name: '', email: '', role: 'CASHIER', password: '' };

function formatCreatedOn(account) {
  if (!account.createdAt) return '—';
  const value = new Date(account.createdAt);
  return Number.isNaN(value.getTime()) ? '—' : value.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function SummaryCard({ className, icon: Icon, label, value }) {
  const [displayCount, setDisplayCount] = useState(0);
  const countRef = useRef(0);

  useEffect(() => {
    const target = Math.max(0, Number(value) || 0);
    const start = countRef.current;
    if (start === target) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      countRef.current = target;
      setDisplayCount(target);
      return undefined;
    }

    let frame = 0;
    let startTime;
    const duration = 520;
    const animate = (now) => {
      if (startTime === undefined) startTime = now;
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - ((1 - progress) ** 3);
      const next = Math.round(start + ((target - start) * eased));
      countRef.current = next;
      setDisplayCount(next);
      if (progress < 1) frame = window.requestAnimationFrame(animate);
    };
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [value]);

  return <article className={`um-summary-card ${className}`} tabIndex={0} role="group" aria-label={`${label}: ${value}`}>
    <span className="um-summary-icon"><Icon size={24} strokeWidth={1.8} /></span>
    <span className="um-summary-divider" aria-hidden="true" />
    <span className="um-summary-copy"><span>{label}</span><strong>{displayCount}</strong></span>
  </article>;
}

export default function UserManagementPage() {
  const [form, setForm] = useState(emptyForm);
  const [showPassword, setShowPassword] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [accountsError, setAccountsError] = useState('');
  const [roles, setRoles] = useState([
    { key: 'CASHIER', name: 'Cashier', system: true },
    { key: 'KITCHEN', name: 'Kitchen', system: true },
    { key: 'MANAGER', name: 'Manager', system: true },
  ]);
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [roleNameInput, setRoleNameInput] = useState('');
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');
  const [accountBusy, setAccountBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [editor, setEditor] = useState(null);
  const nameInputRef = useRef(null);

  const refreshAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    setAccountsError('');
    try {
      setAccounts(await getAdminUsers());
      setAccountsLoaded(true);
    } catch (loadError) {
      setAccountsError(loadError.message || 'Managed accounts could not be loaded.');
    } finally {
      setAccountsLoaded(true);
      setLoadingAccounts(false);
    }
  }, []);

  useEffect(() => { void refreshAccounts(); }, [refreshAccounts]);
  useEffect(() => {
    let active = true;
    getAdminRoles().then((items) => { if (active) setRoles(items); }).catch((loadError) => { if (active) setRoleError(loadError.message || 'Roles could not be loaded.'); });
    return () => { active = false; };
  }, []);

  const filteredAccounts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return accounts.filter((account) => {
      const matchesSearch = !query || `${account.name} ${account.email}`.toLowerCase().includes(query);
      const matchesRole = roleFilter === 'ALL' || account.role === roleFilter;
      const matchesStatus = statusFilter === 'ALL' || (statusFilter === 'ACTIVE' ? account.isActive : !account.isActive);
      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [accounts, roleFilter, search, statusFilter]);

  const summary = useMemo(() => ({
    total: accounts.length,
    cashier: accounts.filter((account) => account.role === 'CASHIER').length,
    kitchen: accounts.filter((account) => account.role === 'KITCHEN').length,
    inactive: accounts.filter((account) => !account.isActive).length,
  }), [accounts]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const admin = await createAdminUser(form);
      setNotice(`${admin.role} account created for ${admin.email}.`);
      setForm(emptyForm);
      setShowPassword(false);
      await refreshAccounts();
    } catch (createError) {
      setError(createError.message || 'Account provisioning could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function submitRole(event) {
    event.preventDefault();
    if (roleBusy) return;
    setRoleBusy(true);
    setRoleError('');
    try {
      const role = await createAdminRole(roleNameInput);
      setRoles((current) => [...current.filter((item) => item.key !== role.key), role]);
      setForm((current) => ({ ...current, role: role.key }));
      setRoleNameInput('');
      setRoleDialogOpen(false);
      setNotice(`${role.name} role created with no permissions. It cannot access protected modules until permissions are configured.`);
    } catch (createError) {
      setRoleError(createError.message || 'Role could not be created.');
    } finally {
      setRoleBusy(false);
    }
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editor || accountBusy) return;
    setAccountBusy(editor.id);
    setError('');
    setNotice('');
    try {
      const updated = await updateAdminUser(editor.id, editor.values);
      setAccounts((current) => current.map((account) => account.id === updated.id ? updated : account));
      setEditor(null);
      setShowResetPassword(false);
      setNotice(`Updated ${updated.email}; their current sessions were revoked.`);
    } catch (saveError) {
      setError(saveError.message || 'Account update could not be completed.');
    } finally {
      setAccountBusy('');
    }
  }

  async function resetPassword(event) {
    event.preventDefault();
    if (!editor || accountBusy) return;
    setAccountBusy(editor.id);
    setError('');
    setNotice('');
    try {
      const updated = await updateAdminUser(editor.id, { password: editor.password });
      setAccounts((current) => current.map((account) => account.id === updated.id ? updated : account));
      setEditor(null);
      setNotice(`Password reset for ${updated.email}; their current sessions were revoked.`);
    } catch (saveError) {
      setError(saveError.message || 'Password reset could not be completed.');
    } finally {
      setAccountBusy('');
    }
  }

  async function toggleAccount(account) {
    if (accountBusy) return;
    setAccountBusy(account.id);
    setError('');
    setNotice('');
    try {
      const updated = await updateAdminUser(account.id, { isActive: !account.isActive });
      setAccounts((current) => current.map((item) => item.id === updated.id ? updated : item));
      setNotice(`${updated.email} is ${updated.isActive ? 'active' : 'inactive'}; their current sessions were revoked.`);
    } catch (saveError) {
      setError(saveError.message || 'Account status could not be changed.');
    } finally {
      setAccountBusy('');
    }
  }

  function startEdit(account) {
    setError('');
    setEditor({ mode: 'edit', id: account.id, values: { name: account.name, email: account.email, role: account.role } });
  }

  function startPasswordReset(account) {
    setError('');
    setShowResetPassword(false);
    setEditor({ mode: 'password', id: account.id, password: '' });
  }

  function focusCreateForm() {
    nameInputRef.current?.focus();
    nameInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  return <section className="ps-main-col um-page" aria-labelledby="admin-users-heading">
    <header className="um-heading">
      <span className="um-heading-icon"><Users size={25} strokeWidth={1.8} /></span>
      <div><p className="ps-eyebrow">OWNER ACCESS</p><h1 id="admin-users-heading">User Management</h1><p>Create and manage authentication accounts for approved team roles.</p></div>
    </header>

    {error && <div className="um-feedback um-feedback-error" role="alert"><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
    {notice && <div className="um-feedback um-feedback-success" role="status"><span>{notice}</span><button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={16} /></button></div>}

    <section className="um-summary" aria-label="Account summary">
      {!accountsLoaded ? <>{['Total Accounts', 'Cashier Accounts', 'Kitchen Accounts', 'Inactive Accounts'].map((label) => <div className="um-summary-skeleton" key={label} aria-hidden="true"><span /><span /><span /></div>)}</> : <>
        <SummaryCard className="um-summary-total" icon={Users} label="Total Accounts" value={summary.total} />
        <SummaryCard className="um-summary-cashier" icon={UserPlus} label="Cashier Accounts" value={summary.cashier} />
        <SummaryCard className="um-summary-kitchen" icon={ChefHat} label="Kitchen Accounts" value={summary.kitchen} />
        <SummaryCard className="um-summary-inactive" icon={UserRoundX} label="Inactive Accounts" value={summary.inactive} />
      </>}
    </section>

    <section className="um-panel um-create-panel" aria-labelledby="um-create-heading">
      <div className="um-panel-heading"><span className="um-panel-icon"><UserPlus size={22} /></span><h2 id="um-create-heading">Create New Account</h2></div>
      <form onSubmit={submit} className="um-create-form">
        <label>Name <em>*</em><input ref={nameInputRef} required maxLength={80} autoComplete="name" placeholder="Enter full name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Email <em>*</em><input required type="email" maxLength={254} autoComplete="off" placeholder="Enter email address" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <div className="um-role-field"><label>Role <em>*</em><select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>{roles.map((role) => <option value={role.key} key={role.key}>{role.name}</option>)}</select></label><button className="um-button um-button-secondary um-add-role" type="button" onClick={() => { setRoleError(''); setRoleDialogOpen(true); }}><Plus size={15} />Add Role</button></div>
        <label>Password <em>*</em><span className="um-password-wrap"><input required type={showPassword ? 'text' : 'password'} minLength={12} maxLength={1024} autoComplete="new-password" placeholder="Enter password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /><button className="um-password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>
        <p className="um-password-hint"><span aria-hidden="true">i</span>Use at least 12 characters. The backend hashes the password and the page clears it after submission.</p>
        <div className="um-create-actions"><button className="um-button um-button-secondary" type="button" onClick={() => { setForm(emptyForm); setShowPassword(false); setError(''); setNotice(''); }}><RefreshCw size={16} />Clear</button><button className="um-button um-button-primary" type="submit" disabled={busy}>{busy ? <RefreshCw className="um-button-progress" size={16} /> : <UserPlus size={17} />}{busy ? 'Creating account…' : 'Create Account'}</button></div>
      </form>
    </section>

    {roleDialogOpen && <div className="um-role-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !roleBusy) setRoleDialogOpen(false); }}><section className="um-role-dialog" role="dialog" aria-modal="true" aria-labelledby="um-role-dialog-title"><button className="um-role-dialog-close" type="button" aria-label="Close Add Role dialog" disabled={roleBusy} onClick={() => setRoleDialogOpen(false)}><X size={18} /></button><p className="ps-eyebrow">ROLE MANAGEMENT</p><h2 id="um-role-dialog-title">Add Role</h2><p className="um-role-safety-note">New roles start with no permissions and cannot access protected modules until permissions are configured.</p><form onSubmit={submitRole}><label htmlFor="um-new-role-name">Role name</label><input id="um-new-role-name" autoFocus required minLength={2} maxLength={40} pattern="[A-Za-z][A-Za-z0-9 _-]*" value={roleNameInput} onChange={(event) => setRoleNameInput(event.target.value)} placeholder="For example, Supervisor" />{roleError && <p className="um-role-error" role="alert">{roleError}</p>}<div className="um-role-dialog-actions"><button className="um-button um-button-secondary" type="button" disabled={roleBusy} onClick={() => setRoleDialogOpen(false)}>Cancel</button><button className="um-button um-button-primary" type="submit" disabled={roleBusy}>{roleBusy ? 'Saving…' : 'Save Role'}</button></div></form></section></div>}

    <section className="um-panel um-list-panel" aria-labelledby="um-list-heading">
      <div className="um-list-heading">
        <div className="um-panel-heading"><span className="um-panel-icon"><Users size={22} /></span><h2 id="um-list-heading">Managed Staff Accounts</h2></div>
        <div className="um-filters">
          <label className="um-search"><Search size={17} /><span className="um-visually-hidden">Search accounts by name or email</span><input type="search" placeholder="Search by name or email…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label className="um-filter"><Filter size={16} /><span className="um-visually-hidden">Filter by role</span><select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}><option value="ALL">All Roles</option>{roles.map((role) => <option value={role.key} key={role.key}>{role.name}</option>)}</select></label>
          <label className="um-filter"><span className="um-visually-hidden">Filter by status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">All Status</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label>
        </div>
      </div>

      {loadingAccounts ? <div className="um-table-skeleton" role="status" aria-label="Loading accounts"><div className="um-skeleton-row um-skeleton-head" /><div className="um-skeleton-row" /><div className="um-skeleton-row" /></div> : accountsError ? <div className="um-list-state um-list-error"><p role="alert">{accountsError}</p><button type="button" className="um-button um-button-secondary" onClick={() => void refreshAccounts()}><RefreshCw size={16} />Retry loading accounts</button></div> : filteredAccounts.length === 0 ? <div className="um-list-state"><span className="um-empty-icon"><Users size={34} /></span><h3>{accounts.length === 0 ? 'No accounts found' : 'No matching accounts'}</h3><p>{accounts.length === 0 ? 'Create a Cashier or Kitchen account to get started.' : 'Try changing the search or filters.'}</p>{accounts.length === 0 && <button type="button" className="um-button um-button-primary" onClick={focusCreateForm}><Plus size={17} />Create New Account</button>}</div> : <div className="um-table-scroll"><table className="um-table"><thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Created On</th><th scope="col">Actions</th></tr></thead><tbody>
        {filteredAccounts.map((account, index) => <React.Fragment key={account.id}><tr>
          <td>{index + 1}</td><td className="um-account-name">{account.name}</td><td className="um-account-email">{account.email}</td>
          <td><span className={`um-role-badge ${account.role === 'CASHIER' ? 'um-role-cashier' : account.role === 'KITCHEN' ? 'um-role-kitchen' : 'um-role-custom'}`}>{account.roleName || roles.find((role) => role.key === account.role)?.name || account.role}</span></td>
          <td><span className={`um-status-badge ${account.isActive ? 'um-status-active' : 'um-status-inactive'}`}>{account.isActive ? 'Active' : 'Inactive'}</span></td>
          <td>{formatCreatedOn(account)}</td>
          <td><div className="um-row-actions">
            <button type="button" className="um-icon-button" aria-label={`Edit ${account.name}`} title="Edit account" disabled={Boolean(accountBusy)} onClick={() => startEdit(account)}><Pencil size={15} /></button>
            <button type="button" className="um-icon-button" aria-label={`Reset password for ${account.name}`} title="Reset password" disabled={Boolean(accountBusy)} onClick={() => startPasswordReset(account)}><KeyRound size={15} /></button>
            <button type="button" className={`um-icon-button ${account.isActive ? 'um-icon-deactivate' : 'um-icon-activate'}`} aria-label={`${account.isActive ? 'Deactivate' : 'Activate'} ${account.name}`} title={account.isActive ? 'Deactivate account' : 'Activate account'} disabled={Boolean(accountBusy)} onClick={() => void toggleAccount(account)}>{accountBusy === account.id ? <RefreshCw className="um-button-progress" size={15} /> : account.isActive ? <UserRoundX size={15} /> : <UserCheck size={15} />}</button>
          </div></td>
        </tr>{editor?.id === account.id && <tr className="um-editor-row"><td colSpan={7}>{editor.mode === 'edit' ? <form className="um-inline-editor" onSubmit={saveEdit}>
          <label>Name<input required maxLength={80} value={editor.values.name} onChange={(event) => setEditor({ ...editor, values: { ...editor.values, name: event.target.value } })} /></label>
          <label>Email<input required type="email" maxLength={254} value={editor.values.email} onChange={(event) => setEditor({ ...editor, values: { ...editor.values, email: event.target.value } })} /></label>
          <label>Role<select value={editor.values.role} onChange={(event) => setEditor({ ...editor, values: { ...editor.values, role: event.target.value } })}>{roles.map((role) => <option value={role.key} key={role.key}>{role.name}</option>)}</select></label>
          <button className="um-button um-button-primary" type="submit" disabled={Boolean(accountBusy)}>{accountBusy === account.id ? 'Saving…' : 'Save changes'}</button><button className="um-editor-cancel" type="button" onClick={() => setEditor(null)}>Cancel</button>
        </form> : <form className="um-inline-editor um-password-editor" onSubmit={resetPassword}><label>New password for {account.email}<span className="um-password-wrap"><input required type={showResetPassword ? 'text' : 'password'} minLength={12} maxLength={1024} autoComplete="new-password" value={editor.password} onChange={(event) => setEditor({ ...editor, password: event.target.value })} /><button className="um-password-toggle" type="button" aria-label={showResetPassword ? 'Hide password' : 'Show password'} aria-pressed={showResetPassword} onClick={() => setShowResetPassword((visible) => !visible)}>{showResetPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button></span></label><span>At least 12 characters. Existing sessions will be revoked.</span><button className="um-button um-button-primary" type="submit" disabled={Boolean(accountBusy)}>{accountBusy === account.id ? 'Resetting…' : 'Reset password'}</button><button className="um-editor-cancel" type="button" onClick={() => { setEditor(null); setShowResetPassword(false); }}>Cancel</button></form>}</td></tr>}</React.Fragment>)}
      </tbody></table></div>}
      {!loadingAccounts && !accountsError && accounts.length > 0 && <p className="um-list-count" aria-live="polite">Showing {filteredAccounts.length} of {accounts.length} accounts</p>}
    </section>
  </section>;
}
