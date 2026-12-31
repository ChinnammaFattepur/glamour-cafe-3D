import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ADMIN_SESSION_EXPIRED_EVENT, getAdminSession, logoutAdmin } from '../../services/adminAuth.js';
import AdminDashboard from './AdminDashboard.jsx';
import '../../styles/admin-auth.css';

export default function AdminGate() {
  const [state, setState] = useState({ status: 'loading', admin: null, error: '' });
  const navigate = useNavigate();

  useEffect(() => {
    document.body.classList.add('admin-route-body');
    let active = true;
    let expired = false;
    const handleSessionExpired = () => {
      if (!active || expired) return;
      expired = true;
      setState({ status: 'unauthenticated', admin: null, error: '' });
      navigate('/admin/login', { replace: true });
    };
    window.addEventListener(ADMIN_SESSION_EXPIRED_EVENT, handleSessionExpired);
    getAdminSession().then((admin) => {
      if (active) setState({ status: 'ready', admin, error: '' });
    }).catch((error) => {
      if (!active) return;
      if (error.status === 401) setState({ status: 'unauthenticated', admin: null, error: '' });
      else setState({ status: 'error', admin: null, error: error.message });
    });
    return () => {
      active = false;
      window.removeEventListener(ADMIN_SESSION_EXPIRED_EVENT, handleSessionExpired);
      document.body.classList.remove('admin-route-body');
    };
  }, []);

  async function handleLogout() {
    await logoutAdmin();
    setState({ status: 'unauthenticated', admin: null, error: '' });
    navigate('/admin/login', { replace: true });
  }

  if (state.status === 'loading') return <main className="admin-auth-page"><section className="admin-auth-card" role="status">Verifying admin session…</section></main>;
  if (state.status === 'unauthenticated') return <Navigate to="/admin/login" replace />;
  if (state.status === 'error') return <main className="admin-auth-page"><section className="admin-auth-card"><p className="admin-auth-eyebrow">ADMIN ACCESS</p><h1>Session unavailable</h1><p className="admin-auth-message" role="alert">{state.error}</p><button className="admin-auth-submit" type="button" onClick={() => window.location.reload()}>Try again</button><a className="admin-auth-return" href="/">Return to cafe ordering</a></section></main>;
  return <AdminDashboard admin={state.admin} onLogout={handleLogout} />;
}
