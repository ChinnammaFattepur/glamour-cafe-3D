import React, { useEffect, useState } from 'react';
import { BarChart3, Bell, Boxes, ChevronDown, Coffee, Grid2X2, LayoutDashboard, LogOut, Mail, Menu, PieChart, Settings, ShoppingCart, Users } from 'lucide-react';
import OrdersManagement from './OrdersManagement.jsx';
import KitchenDisplay from './KitchenDisplay.jsx';
import MenuManagement from './MenuManagement.jsx';
import CategoriesManagement from './CategoriesManagement.jsx';
import { CustomersPage, SalesPage } from './PremiumSections.jsx';
import InventoryManagementPage from './InventoryManagementPage.jsx';
import { ReportsPage, SettingsPage, StaffManagementPage } from './AdminWorkspacePages.jsx';
import ContactEnquiriesPage from './ContactEnquiriesPage.jsx';
import AdminOverview from './AdminOverview.jsx';
import PosBilling from './PosBilling.jsx';
import NotificationsPage from './NotificationsPage.jsx';
import UserManagementPage from './UserManagementPage.jsx';
import { getAdminNotifications, getAdminUnreadNotificationCount, markAllAdminNotificationsRead, markAdminNotificationRead } from '../../services/adminWorkspace.js';
import { clearUnreadCount, createNotificationPoller, decrementUnreadCount, mergeNotifications, NOTIFICATION_POLL_INTERVAL_MS } from '../../services/notificationPolling.js';
import '../../styles/admin-contact-enquiries.css';
import { hasPermission } from '../../auth/permissions.js';
import { getVisibleAdminNavigation, resolveAdminSectionFromHash } from './adminSectionNavigation.js';
import { getCurrentPosSession } from '../../services/adminPos.js';
import GlobalAdminSearch from './GlobalAdminSearch.jsx';

const navItems = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '#dashboard', permission: 'dashboard:read' },
  { label: 'POS Billing', icon: ShoppingCart, href: '#pos', permission: 'pos:use' },
  { label: 'Orders', icon: ShoppingCart, href: '#orders', permission: 'orders:read' },
  { label: 'Kitchen Display', icon: Boxes, href: '#kitchen', permission: 'kitchen:read' },
  { label: 'Menu Management', icon: Coffee, href: '#products', permission: 'menu:read' },
  { label: 'Categories', icon: Grid2X2, href: '#products', permission: 'menu:read' },
  { label: 'Customers', icon: Users, href: '#customers', permission: 'customers:read' },
  { label: 'Inventory', icon: Boxes, href: '#inventory', permission: 'inventory:read' },
  { label: 'Sales & Revenue', icon: BarChart3, href: '#sales', permission: 'reports:read' },
  { label: 'Reports & Analytics', icon: PieChart, href: '#reports', permission: 'reports:read' },
  { label: 'Staff Management', icon: Users, href: '#staff', permission: 'staff:read' },
  { label: 'User Management', icon: Users, href: '#users', permission: 'users:manage' },
  { label: 'Notifications', icon: Bell, href: '#notifications', permission: 'notifications:read' },
  { label: 'Settings', icon: Settings, href: '#settings', permission: 'settings:read' },
  { label: 'Contact Enquiries', icon: Mail, href: '#contact', permission: 'contact:read' },
];

function Brand() {
  return <div className="admin-brand">
    <img src="/assets/images/glamour-logo-Photoroom.png" alt="Glamour Cafe logo" />
    <div><strong>Glamour <em>Cafe</em></strong><span>ADMIN PANEL</span></div>
  </div>;
}

function Sidebar({ open, onClose, active, setActive, onLogout, logoutBusy, logoutError, admin }) {
  const visibleItems = getVisibleAdminNavigation(admin, navItems);
  const isCashier = admin?.role === 'CASHIER';
  const [shiftStatus, setShiftStatus] = useState('checking');

  useEffect(() => {
    if (!isCashier) return undefined;
    let current = true;
    const refreshShift = () => {
      getCurrentPosSession()
        .then((result) => {
          if (!current) return;
          const status = result?.session?.status;
          const mode = result?.session?.mode;
          setShiftStatus(status === 'OPEN' ? (mode === 'SIMULATION' ? 'simulation' : 'active') : status === 'CLOSED' ? 'closed' : 'none');
        })
        .catch(() => { if (current) setShiftStatus('unavailable'); });
    };
    setShiftStatus('checking');
    refreshShift();
    window.addEventListener('glamour:pos-session-changed', refreshShift);
    return () => {
      current = false;
      window.removeEventListener('glamour:pos-session-changed', refreshShift);
    };
  }, [active, admin?.id, isCashier]);

  return <>
    <button className={`admin-scrim ${open ? 'is-open' : ''}`} aria-label="Close navigation" onClick={onClose} />
    <aside className={`admin-sidebar${isCashier ? ' cashier-sidebar' : ''} ${open ? 'is-open' : ''}`}>
      <Brand />
      {isCashier && <div className="cashier-sidebar-profile" aria-label="Cashier profile">
        <span className="cashier-sidebar-avatar" aria-hidden="true"><Coffee size={18} strokeWidth={1.9} /></span>
        <span className="cashier-sidebar-identity"><strong>{admin?.name || 'Cashier'}</strong><small>Cashier Administrator</small></span>
        <span className={`cashier-sidebar-shift is-${shiftStatus}`} aria-live="polite"><i aria-hidden="true" />{shiftStatus === 'checking' ? 'Checking Shift' : shiftStatus === 'simulation' ? 'Simulation Shift' : shiftStatus === 'active' ? 'Active Shift' : shiftStatus === 'closed' ? 'Closed Shift' : shiftStatus === 'none' ? 'No Active Shift' : 'Shift Unavailable'}</span>
      </div>}
      <nav className="admin-nav" aria-label="Admin sections">
        {visibleItems.map(({ label, icon: Icon, href }, index) => <a key={label} className={`${active === label ? 'is-active' : ''} ${index === 1 || index === 4 || index === 6 || index === 8 ? 'nav-gap' : ''}`} href={href} onClick={() => { setActive(label); onClose(); }}><Icon size={20} strokeWidth={1.8} /><span>{label}</span></a>)}
      </nav>
      <div className={`admin-sidebar-bottom${isCashier ? ' cashier-sidebar-bottom' : ''}`}>
        <div className="sidebar-coffee-art"><img src="/assets/images/gallery-latte-art.png" alt="" /><span>Freshly brewed, thoughtfully served.</span></div>
        {logoutError && <p className="admin-logout-error" role="alert">{logoutError}</p>}
        <button className="admin-logout" type="button" disabled={logoutBusy} onClick={onLogout}><LogOut size={19} />{logoutBusy ? 'Signing outâ€¦' : 'Logout'}</button>
      </div>
    </aside>
  </>;
}

function AdminDashboard({ admin, onLogout }) {
  const defaultSection = hasPermission(admin, 'dashboard:read')
    ? 'Dashboard'
    : hasPermission(admin, 'pos:use') ? 'POS Billing' : 'Kitchen Display';
  const [active, setActive] = useState(() => typeof window === 'undefined'
    ? defaultSection
    : resolveAdminSectionFromHash(window.location.hash, admin, navItems, defaultSection));
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [noticeItems, setNoticeItems] = useState([]);
  const [noticeLoading, setNoticeLoading] = useState(false);
  const [noticeError, setNoticeError] = useState('');
  const currentSection = navItems.some((item) => item.label === active && hasPermission(admin, item.permission))
    ? active
    : defaultSection;
  const showProfileMenu = active === 'Sales & Revenue' || ['KITCHEN', 'MANAGER'].includes(admin?.role);
  useEffect(() => {
    if (!admin?.id || !hasPermission(admin, 'notifications:read')) return undefined;
    const refreshCount = async (signal) => {
      try {
        const data = await getAdminUnreadNotificationCount(signal);
        setUnreadCount(Number.isFinite(data?.unreadCount) ? data.unreadCount : 0);
      } catch (error) {
        if (error?.name !== 'AbortError') setUnreadCount((count) => count);
      }
    };
    const poller = createNotificationPoller({
      intervalMs: NOTIFICATION_POLL_INTERVAL_MS,
      documentRef: document,
      refresh: refreshCount,
    });
    refreshCount();
    const refreshFromPage = () => refreshCount();
    window.addEventListener('glamour:notifications-changed', refreshFromPage);
    return () => {
      window.removeEventListener('glamour:notifications-changed', refreshFromPage);
      poller.stop();
    };
  }, [admin?.id, admin?.permissions]);
  useEffect(() => {
    if (!noticeOpen || !admin?.id || !hasPermission(admin, 'notifications:read')) return undefined;
    const refreshPopover = async (signal) => {
      try {
        const data = await getAdminNotifications({ page: 1, limit: 5, read: 'all' }, signal);
        setNoticeItems((current) => mergeNotifications(current, data.notifications || []));
      } catch (error) {
        if (error?.name !== 'AbortError') setNoticeError(error.message);
      } finally {
        if (signal?.aborted !== true) setNoticeLoading(false);
      }
    };
    setNoticeLoading(true);
    setNoticeError('');
    const poller = createNotificationPoller({
      intervalMs: NOTIFICATION_POLL_INTERVAL_MS,
      documentRef: document,
      refresh: refreshPopover,
    });
    refreshPopover();
    return () => poller.stop();
  }, [noticeOpen, admin?.id, admin?.permissions]);
  useEffect(() => {
    if (active !== 'Sales & Revenue' && !['KITCHEN', 'MANAGER'].includes(admin?.role)) { setProfileOpen(false); return undefined; }
    if (!profileOpen) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') setProfileOpen(false); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [active, profileOpen]);
  async function signOut() {
    if (logoutBusy || !onLogout) return;
    setLogoutBusy(true);
    setLogoutError('');
    try { await onLogout(); }
    catch (error) { setLogoutError(error.message || 'Sign out could not be completed. Try again.'); }
    finally { setLogoutBusy(false); }
  }
  async function markNoticeRead(id) {
    try {
      const target = noticeItems.find((item) => item.id === id);
      await markAdminNotificationRead(id);
      setNoticeItems((items) => items.map((item) => item.id === id ? { ...item, isRead: true } : item));
      setUnreadCount((count) => decrementUnreadCount(count, target));
      window.dispatchEvent(new Event('glamour:notifications-changed'));
    } catch (error) { setNoticeError(error.message); }
  }
  async function markAllNoticesRead() {
    try {
      await markAllAdminNotificationsRead();
      setNoticeItems((items) => items.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(clearUnreadCount());
      window.dispatchEvent(new Event('glamour:notifications-changed'));
    } catch (error) { setNoticeError(error.message); }
  }
  return <div className="admin-app" id="dashboard">
    <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} active={currentSection} setActive={setActive} onLogout={signOut} logoutBusy={logoutBusy} logoutError={logoutError} admin={admin} />
    <main className="admin-main">
      <header className={`admin-topbar${admin?.role === 'CASHIER' ? ' cashier-topbar' : ''}${admin?.role === 'KITCHEN' ? ' kitchen-topbar' : ''}${currentSection === 'Orders' ? ' orders-topbar' : ['POS Billing', 'Kitchen Display', 'Menu Management', 'Categories', 'Customers', 'Inventory', 'Sales & Revenue', 'Reports & Analytics', 'Staff Management', 'User Management', 'Notifications', 'Settings', 'Contact Enquiries'].includes(currentSection) ? ' management-topbar' : ''}${currentSection === 'Sales & Revenue' ? ' sales-revenue-topbar' : ''}`}>
        <button type="button" className="admin-menu-toggle" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button>
        {!['Orders', 'POS Billing', 'Kitchen Display', 'Menu Management', 'Categories', 'Customers', 'Inventory', 'Sales & Revenue', 'Reports & Analytics', 'Staff Management', 'User Management', 'Notifications', 'Settings', 'Contact Enquiries'].includes(currentSection) && <div className="admin-welcome"><p className="demo-label">DATABASE-BACKED OVERVIEW</p><h1>Welcome back, {admin?.name || 'Admin'}!</h1><p>Order and payment activity from Glamour Cafe.</p></div>}
        <GlobalAdminSearch admin={admin} onNavigate={setActive} />
        <div className="admin-user-tools">
          <div className="admin-notification-wrap" hidden={!hasPermission(admin, 'notifications:read')}><button className="admin-icon-button" type="button" aria-label={`Notifications, ${unreadCount} unread`} aria-expanded={noticeOpen} onClick={() => setNoticeOpen(!noticeOpen)}><Bell size={19} />{unreadCount > 0 && <i />}</button>{noticeOpen && <div className="notification-popover"><div className="notification-popover-heading"><strong>Notifications</strong>{unreadCount > 0 && <button type="button" onClick={markAllNoticesRead}>Mark all read</button>}</div>{noticeLoading ? <span>Loading notificationsâ€¦</span> : noticeError ? <span role="alert">{noticeError}</span> : noticeItems.length ? noticeItems.map((item) => <button type="button" className={`notification-popover-item ${item.isRead ? '' : 'is-unread'}`} key={item.id} onClick={() => !item.isRead && markNoticeRead(item.id)}><strong>{item.title}</strong><span>{item.message}</span></button>) : <span>No notifications available.</span>}<button type="button" className="notification-view-all" onClick={() => { setNoticeOpen(false); setActive('Notifications'); }}>View all notifications</button></div>}</div>
          <button type="button" className="admin-profile" aria-expanded={showProfileMenu ? profileOpen : undefined} aria-haspopup={showProfileMenu ? 'menu' : undefined} onClick={showProfileMenu ? () => setProfileOpen((open) => !open) : undefined}><span className="admin-avatar"><Coffee size={22} /></span><span><strong>{active === 'Sales & Revenue' ? 'Glamour Cafe Admin' : admin?.name || 'Admin'}</strong><small>{active === 'Sales & Revenue' ? 'Owner Administrator' : admin?.role ? `${admin.role[0]}${admin.role.slice(1).toLowerCase()} Administrator` : 'Cafe Administrator'}</small></span><ChevronDown size={17} /></button>
          {showProfileMenu && profileOpen && <div className="sales-profile-menu" role="menu"><strong>{admin?.role === 'KITCHEN' || admin?.role === 'MANAGER' ? admin?.name || admin.role : 'Glamour Cafe Admin'}</strong><span>{admin?.role === 'KITCHEN' ? 'Kitchen Administrator' : admin?.role === 'MANAGER' ? 'Manager Administrator' : 'Owner Administrator'}</span><button type="button" role="menuitem" onClick={signOut}><LogOut size={15} />Sign out</button></div>}
        </div>
      </header>

      {active !== currentSection ? <section className="admin-panel" role="alert"><h2>Access denied</h2><p>This account does not have access to that section.</p></section> : currentSection === 'POS Billing' && hasPermission(admin, 'pos:use') ? <PosBilling admin={admin} onBack={() => setActive(defaultSection)} /> : currentSection === 'Orders' && hasPermission(admin, 'orders:read') ? <OrdersManagement admin={admin} /> : currentSection === 'Kitchen Display' && hasPermission(admin, 'kitchen:read') ? <KitchenDisplay admin={admin} /> : currentSection === 'Menu Management' && hasPermission(admin, 'menu:read') ? <MenuManagement admin={admin} /> : currentSection === 'Categories' && hasPermission(admin, 'menu:read') ? <CategoriesManagement admin={admin} /> : currentSection === 'Customers' && hasPermission(admin, 'customers:read') ? <CustomersPage /> : currentSection === 'Inventory' && hasPermission(admin, 'inventory:read') ? <InventoryManagementPage admin={admin} /> : currentSection === 'Sales & Revenue' && hasPermission(admin, 'reports:read') ? <SalesPage /> : currentSection === 'Reports & Analytics' && hasPermission(admin, 'reports:read') ? <ReportsPage /> : currentSection === 'Staff Management' && hasPermission(admin, 'staff:read') ? <StaffManagementPage admin={admin} /> : currentSection === 'User Management' && hasPermission(admin, 'users:manage') ? <UserManagementPage /> : currentSection === 'Notifications' && hasPermission(admin, 'notifications:read') ? <NotificationsPage admin={admin} /> : currentSection === 'Settings' && hasPermission(admin, 'settings:read') ? <SettingsPage /> : currentSection === 'Contact Enquiries' && hasPermission(admin, 'contact:read') ? <ContactEnquiriesPage admin={admin} /> : hasPermission(admin, 'dashboard:read') ? <AdminOverview setActive={setActive} /> : <section className="admin-panel" role="alert"><h2>Access denied</h2><p>This account does not have access to that section.</p></section>}
    </main>
  </div>;
}

export default AdminDashboard;
