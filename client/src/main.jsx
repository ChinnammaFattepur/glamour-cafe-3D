import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import OrderPage from './pages/OrderPage.jsx';
import OriginalHomepage from './pages/OriginalHomepage.jsx';
import ContactPage from './pages/ContactPage.jsx';
import AdminGate from './pages/admin/AdminGate.jsx';
import AdminLogin from './pages/admin/AdminLogin.jsx';
import './styles/order.css';
import './styles/admin.css';

function HomeRoute() {
  const location = useLocation();
  return new URLSearchParams(location.search).has('order') ? <OrderPage /> : <OriginalHomepage />;
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/order" element={<OrderPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin/*" element={<AdminGate />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
