import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import OrderConfirmation from '../components/OrderConfirmation.jsx';
import { createOrder, fetchMenu, getOrder } from '../services/orders.js';
import { formatInr } from '../services/formatCurrency.js';
import { clearPublicOrderIdempotencyKey, getOrCreatePublicOrderIdempotencyKey } from '../services/publicOrderIdempotency.js';

const cartStorageKey = 'glamour-cafe-cart-v1';
const currency = { format: formatInr };

function readCart() {
  try {
    const stored = JSON.parse(localStorage.getItem(cartStorageKey) || '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0 && quantity <= 20));
  } catch {
    return {};
  }
}

const originalProductImages = {
  'iced-caramel-macchiato': './assets/images/gallery-iced-drinks.png',
};

function imageSource(image, productId) {
  const source = image || originalProductImages[productId];
  if (!source) return '';
  return source.startsWith('./') ? `/${source.slice(2)}` : source;
}

export default function OrderPage() {
  const [menu, setMenu] = useState([]);
  const [menuState, setMenuState] = useState('loading');
  const [cart, setCart] = useState(readCart);
  const [paymentMethod, setPaymentMethod] = useState('PAY_AT_CAFE');
  const [form, setForm] = useState({ name: '', phone: '', fulfillment: 'PICKUP', address: '' });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [confirmationLoad, setConfirmationLoad] = useState(() => new URLSearchParams(window.location.search).has('order') ? 'loading' : 'idle');
  const [confirmationError, setConfirmationError] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    document.body.classList.add('order-page-body');
    return () => document.body.classList.remove('order-page-body');
  }, []);

  useEffect(() => {
    let active = true;
    fetchMenu().then((items) => {
      if (!active) return;
      setMenu(items);
      setCart((current) => Object.fromEntries(Object.entries(current).filter(([id]) => items.some((item) => item.id === id))));
      setMenuState(items.length ? 'ready' : 'empty');
    }).catch((error) => {
      if (!active) return;
      setMessage(error.message);
      setMenuState('error');
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get('order');
    if (!orderId) return undefined;
    let active = true;
    getOrder(orderId).then((order) => {
      if (!active) return;
      setConfirmation(order);
      setConfirmationLoad('ready');
    }).catch((error) => {
      if (!active) return;
      setConfirmationError(error.message || 'Order details could not be loaded. Please try again.');
      setConfirmationLoad('error');
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(cartStorageKey, JSON.stringify(cart));
    } catch {
      setMessage('Your cart cannot be saved on this device, but you can still place an order while this page stays open.');
    }
  }, [cart]);

  const items = menu.filter((item) => cart[item.id]).map((item) => ({ ...item, quantity: cart[item.id] }));
  const cartCount = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const confirmedSubtotal = confirmation?.items?.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) ?? confirmation?.total ?? 0;

  function changeQuantity(id, delta) {
    if (busyRef.current) return;
    setCart((current) => {
      const nextQuantity = Math.min(20, Math.max(0, (current[id] || 0) + delta));
      if (nextQuantity === 0) {
        const next = { ...current };
        delete next[id];
        return next;
      }
      return { ...current, [id]: nextQuantity };
    });
  }

  function removeItem(id) {
    if (busyRef.current) return;
    setCart((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  async function refreshOrder(id) {
    setLookupBusy(true);
    try {
      const order = await getOrder(id);
      setConfirmation((current) => ({ ...order, ...(order.address ? {} : current?.address ? { address: current.address } : {}) }));
      setMessage('');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLookupBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busyRef.current || items.length === 0) return;
    const phoneDigits = form.phone.replace(/\D/g, '').length;
    if (phoneDigits < 8 || phoneDigits > 15) {
      setMessage('Enter a phone number containing 8 to 15 digits.');
      return;
    }
    if (form.fulfillment === 'DELIVERY' && !form.address.trim()) {
      setMessage('Enter a delivery address to continue.');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setMessage('');
    try {
      const idempotencyKey = getOrCreatePublicOrderIdempotencyKey();
      const created = await createOrder({
        customer: { name: form.name.trim(), phone: form.phone.trim() },
        fulfillment: form.fulfillment,
        ...(form.fulfillment === 'DELIVERY' ? { address: form.address.trim() } : {}),
        items: items.map(({ id, quantity }) => ({ productId: id, quantity })),
        paymentMethod,
      }, idempotencyKey);
      clearPublicOrderIdempotencyKey();
      setCart({});
      window.history.replaceState(null, '', `${window.location.pathname}?order=${encodeURIComponent(created.id)}`);
      setConfirmationLoad('loading');
      setConfirmationError('');
      try {
        const order = await getOrder(created.id);
        setConfirmation({ ...order, ...(order.address ? {} : created.address ? { address: created.address } : {}) });
        setConfirmationLoad('ready');
      } catch {
        // The POST succeeded; retain its confirmation if the follow-up public lookup is unavailable.
        setConfirmation(created);
        setConfirmationLoad('ready');
        setMessage('Your order was placed. The public order details could not be refreshed just now.');
      }
    } catch (error) {
      if (error.status === 400 || error.status === 409) clearPublicOrderIdempotencyKey();
      setMessage(error.message || 'Could not place the order. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function changeFulfillment(fulfillment) {
    setForm((current) => ({ ...current, fulfillment }));
    setPaymentMethod(fulfillment === 'PICKUP' ? 'PAY_AT_CAFE' : 'CASH_ON_DELIVERY');
  }

  return <main className={`order-shell${confirmationLoad !== 'idle' ? ' order-shell-confirmation' : ''}`}>
    <header className="order-header">
      <a className="order-brand" href="/" aria-label="Glamour Cafe home">
        <img src="/assets/images/glamour-logo-Photoroom.png" alt="" />
        <span>Glamour Café</span>
      </a>
      <nav className="order-nav" aria-label="Order page navigation">
        <a href="/">Home</a>
        <a href="#today-menu">Menu</a>
        <a href="#checkout" aria-current="page">Order</a>
        <a href="/#about">About</a>
        <Link to="/contact">Contact</Link>
      </nav>
      <div className="order-header-actions">
        <a className="cart-shortcut" href="#checkout" aria-label={`View cart, ${cartCount} items`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h8.7a2 2 0 0 0 1.9-1.4L22 8H6M10 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" /></svg>
          <span className="cart-count" aria-live="polite">{cartCount}</span>
        </a>
        <a className="guest-ordering" href="#checkout">Guest Ordering</a>
      </div>
    </header>

    {!confirmation && confirmationLoad === 'idle' && <section className="order-intro" aria-labelledby="order-heading">
      <div className="order-intro-copy">
        <p className="eyebrow">HANDCRAFTED IN MYSORE</p>
        <h1 id="order-heading">Your cafe favourites,<br /><em>made for you.</em></h1>
        <span className="hero-underline" aria-hidden="true" />
        <p>Order ahead for pickup or have it brought to your door.</p>
      </div>
      <div className="order-hero-art" aria-hidden="true"><img src="/assets/images/gallery-espresso.png" alt="" /></div>
    </section>}

    {confirmationLoad !== 'idle' || confirmation ? (
      <OrderConfirmation
        confirmation={confirmation}
        confirmationLoad={confirmationLoad}
        confirmationError={confirmationError}
        menu={menu}
        imageSource={imageSource}
        currency={currency}
        confirmedSubtotal={confirmedSubtotal}
        lookupBusy={lookupBusy}
        onRefreshOrder={() => refreshOrder(confirmation.id)}
        message={message}
      />
    ) : <div className="order-layout">
      <section className="menu-panel" id="today-menu" aria-labelledby="menu-heading">
        <div className="panel-heading"><div className="panel-title"><span className="coffee-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 9h13v5.5A5.5 5.5 0 0 1 11.5 20h-2A5.5 5.5 0 0 1 4 14.5V9Z" /><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17M8 5c-1-1 1-2 0-3M12 5c-1-1 1-2 0-3" /></svg></span><h2 id="menu-heading">Today’s Menu</h2></div>{menuState === 'ready' && <span className="menu-count">{menu.length} selections</span>}</div>
        {menuState === 'loading' && <p className="empty-cart" role="status">Loading today’s menu…</p>}
        {menuState === 'error' && <div className="menu-feedback"><p className="order-message" role="alert">{message}</p><button className="text-order-action" type="button" onClick={() => { setMessage(''); setMenuState('loading'); fetchMenu().then((data) => { setMenu(data); setCart((current) => Object.fromEntries(Object.entries(current).filter(([id]) => data.some((item) => item.id === id)))); setMenuState(data.length ? 'ready' : 'empty'); }).catch((error) => { setMessage(error.message); setMenuState('error'); }); }}>Try again</button></div>}
        {menuState === 'empty' && <p className="empty-cart">The menu is empty right now. Please check back soon.</p>}
        {menuState === 'ready' && <div className="menu-list">{menu.map((item, index) => <article className="menu-item" key={item.id} style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}>
          {imageSource(item.image, item.id) && <img className="menu-item-image" src={imageSource(item.image, item.id)} alt={item.name} loading="lazy" />}
          <div className="menu-item-details"><h3>{item.name}</h3><p>{item.description}</p></div>
          <strong className="menu-item-price">{formatInr(item.price)}</strong>
          <div className="quantity" aria-label={`${item.name} quantity`}><button type="button" aria-label={`Remove one ${item.name}`} disabled={busy || !(cart[item.id] > 0)} onClick={() => changeQuantity(item.id, -1)}>−</button><span aria-live="polite">{cart[item.id] || 0}</span><button type="button" aria-label={`Add one ${item.name}`} disabled={busy || (cart[item.id] || 0) >= 20} onClick={() => changeQuantity(item.id, 1)}>+</button></div>
        </article>)}</div>}
      </section>

      <form className="checkout-panel" id="checkout" onSubmit={submit}>
        <div className="checkout-heading"><div className="panel-title"><span className="bag-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 8h14l1 13H4L5 8Z" /><path d="M9 9V6a3 3 0 0 1 6 0v3" /></svg></span><h2>Your Order</h2></div><span className="checkout-count">{cartCount} {cartCount === 1 ? 'Item' : 'Items'}</span></div>
        {items.length ? <ul className="cart-list">{items.map((item) => <li className="order-line" key={item.id}>
          {imageSource(item.image, item.id) && <img className="order-line-image" src={imageSource(item.image, item.id)} alt="" loading="lazy" />}
          <div className="order-line-content"><div className="order-line-main"><div><strong>{item.name}</strong></div><strong className="line-total">{formatInr(item.quantity * item.price)}</strong></div>
          <div className="order-line-controls"><div className="mini-quantity" aria-label={`${item.name} quantity`}><button type="button" aria-label={`Remove one ${item.name}`} disabled={busy} onClick={() => changeQuantity(item.id, -1)}>−</button><span aria-live="polite">{item.quantity}</span><button type="button" aria-label={`Add one ${item.name}`} disabled={busy || item.quantity >= 20} onClick={() => changeQuantity(item.id, 1)}>+</button></div><button className="remove-item" type="button" disabled={busy} onClick={() => removeItem(item.id)} aria-label={`Remove ${item.name} from cart`}>Remove</button></div></div>
        </li>)}</ul> : <p className="empty-cart">Choose something lovely from the menu.</p>}
        <div className="cart-totals" key={subtotal}><div><span>Subtotal</span><strong>{formatInr(subtotal)}</strong></div><div className="total"><span>Estimated total</span><strong>{formatInr(subtotal)}</strong></div></div>
        <p className="estimate-note">The cafe confirms your total using current menu prices.</p>
        <div className="customer-details">
          <div className="customer-heading"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20v-1.2a7 7 0 0 1 14 0V20H5Z" /></svg><h3>Customer Details</h3></div>
          <div className="customer-fields">
            <label>Your name *<input required maxLength="80" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoComplete="name" placeholder="Your name" /></label>
            <label>Mobile number *<input required type="tel" inputMode="tel" pattern="[0-9+() -]{8,20}" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} autoComplete="tel" placeholder="Mobile number" /></label>
          </div>
        </div>
        <fieldset className="choice-fieldset"><legend>Get your order</legend><div className="choice-grid"><label className={`choice-card${form.fulfillment === 'PICKUP' ? ' selected' : ''}`}><input type="radio" name="fulfillment" checked={form.fulfillment === 'PICKUP'} onChange={() => changeFulfillment('PICKUP')} /><span className="choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.2" /></svg></span><span>Pickup at Café</span></label><label className={`choice-card${form.fulfillment === 'DELIVERY' ? ' selected' : ''}`}><input type="radio" name="fulfillment" checked={form.fulfillment === 'DELIVERY'} onChange={() => changeFulfillment('DELIVERY')} /><span className="choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 6h11v11H3zM14 10h4l3 3v4h-7" /><circle cx="7" cy="19" r="1.7" /><circle cx="18" cy="19" r="1.7" /></svg></span><span>Home delivery</span></label></div></fieldset>
        {form.fulfillment === 'DELIVERY' && <label className="address-field">Delivery address<textarea required maxLength="500" rows="3" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} autoComplete="street-address" placeholder="Street, area and nearby landmark" /></label>}
        <fieldset className="choice-fieldset payment-fieldset"><legend>Payment</legend><div className="choice-grid">
          <label className={`choice-card${paymentMethod === 'PAY_AT_CAFE' ? ' selected' : ''}${form.fulfillment !== 'PICKUP' ? ' unavailable' : ''}`}><input type="radio" name="payment" checked={paymentMethod === 'PAY_AT_CAFE'} disabled={form.fulfillment !== 'PICKUP'} onChange={() => setPaymentMethod('PAY_AT_CAFE')} /><span className="choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></svg></span><span>Pay at Café</span></label>
          <label className={`choice-card${paymentMethod === 'CASH_ON_DELIVERY' ? ' selected' : ''}${form.fulfillment !== 'DELIVERY' ? ' unavailable' : ''}`}><input type="radio" name="payment" checked={paymentMethod === 'CASH_ON_DELIVERY'} disabled={form.fulfillment !== 'DELIVERY'} onChange={() => setPaymentMethod('CASH_ON_DELIVERY')} /><span className="choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M6 8h.01M18 16h.01" /></svg></span><span>Cash on delivery</span></label>
        </div></fieldset>
        <button className="place-order" type="submit" disabled={busy || !items.length || menuState !== 'ready'}><span aria-hidden="true" className="button-coffee-mark"><svg viewBox="0 0 24 24"><path d="M4 10h13v4.5A5.5 5.5 0 0 1 11.5 20h-2A5.5 5.5 0 0 1 4 14.5V10Z" /><path d="M17 12h1.5a2.5 2.5 0 0 1 0 5H17M8 6c-1-1 1-2 0-3M12 6c-1-1 1-2 0-3M6 22h12" /></svg></span>{busy ? 'Placing order…' : 'Place Order'}<span className="place-order-arrow" aria-hidden="true">→</span></button>
        {message && menuState !== 'error' && <p className="order-message" role="status">{message}</p>}
      </form>
    </div>}
  </main>;
}
