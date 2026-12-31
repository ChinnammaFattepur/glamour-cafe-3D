import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Coffee, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { getAdminSession, loginAdmin } from '../../services/adminAuth.js';
import '../../styles/admin-auth.css';

export default function AdminLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    document.body.classList.add('admin-route-body');
    let active = true;
    getAdminSession().then(() => {
      if (active) navigate('/admin', { replace: true });
    }).catch(() => {});
    return () => {
      active = false;
      document.body.classList.remove('admin-route-body');
    };
  }, [navigate]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setMessage('');
    setBusy(true);
    try {
      await loginAdmin(email.trim().toLowerCase(), password);
      setPassword('');
      navigate('/admin', { replace: true });
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="admin-auth-page">
    <div className="admin-auth-decoration" aria-hidden="true"><img src="/assets/images/gallery-latte-art.png" alt="" /></div>
    <section className="admin-auth-card">
      <Link className="admin-auth-brand" to="/admin/login" aria-label="Glamour Cafe admin sign in">
        <img src="/assets/images/glamour-logo-Photoroom.png" alt="Glamour Cafe" />
        <span><strong>Glamour <em>Cafe</em></strong><small>ADMIN PANEL</small></span>
      </Link>
      <p className="admin-auth-eyebrow"><ShieldCheck size={15} /> SECURE ADMIN ACCESS</p>
      <h1>Welcome back.</h1>
      <p className="admin-auth-copy">Sign in to continue to your cafe dashboard.</p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="admin-email">Email address</label>
        <input id="admin-email" type="email" autoComplete="username" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
        <label htmlFor="admin-password">Password</label>
        <span className="admin-auth-password">
          <input id="admin-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" maxLength={1024} value={password} onChange={(event) => setPassword(event.target.value)} required />
          <button className="admin-auth-password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}>
            {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        </span>
        {message && <p className="admin-auth-message" role="alert">{message}</p>}
        <button className="admin-auth-submit" type="submit" disabled={busy || !email || !password}>{busy ? 'Signing in…' : <>Sign in <ArrowRight size={17} /></>}</button>
      </form>
      <p className="admin-auth-footnote"><Coffee size={14} /> Authorized Glamour Cafe administrators only</p>
      <Link className="admin-auth-return" to="/">Return to cafe ordering</Link>
    </section>
  </main>;
}
