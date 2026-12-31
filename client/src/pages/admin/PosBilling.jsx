import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Banknote, Check, ChefHat, ChevronDown, ChevronUp, CircleAlert, Clock3,
  Coffee, CreditCard, FlaskConical, Minus, Plus, Receipt, Search, ShoppingBag, ShoppingCart,
  Sparkles, Trash2, User, Utensils, Wallet, X,
} from 'lucide-react';
import {
  capturePosPayment, closePosSession, createPosOrder, createPosSimulatedTransaction,
  getCurrentPosSession, getPosMenu, getPosOrder, openPosSession, previewPosCheckout,
  recordPosCashPayout,
} from '../../services/adminPos.js';
import '../../styles/admin-pos.css';

const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (value) => currency.format(Number(value) || 0);
const toMinor = (value) => {
  const num = Number(value);
  return Math.round((Number.isFinite(num) ? num : 0) * 100);
};
const categoryColor = (index) => ['latte', 'honey', 'rose', 'sage', 'cocoa'][index % 5];

const fallbackProductImages = {
  'iced-caramel-macchiato': '/assets/images/gallery-iced-drinks.png',
};

function resolveProductImage(product) {
  const raw = product?.image || fallbackProductImages[product?.id] || '';
  if (!raw) return '';
  return raw.startsWith('./') ? `/${raw.slice(2)}` : raw;
}

function isValidOptionalPhone(phone) {
  const trimmed = phone.trim();
  if (!trimmed) return true;
  const digits = trimmed.replace(/\D/g, '').length;
  return /^[0-9+() -]{8,20}$/.test(trimmed) && digits >= 8 && digits <= 15;
}

function ProductImage({ product, index }) {
  const src = resolveProductImage(product);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className={`pos-product-photo ${categoryColor(index)}`}>
      {src && !failed ? (
        <img src={src} alt={product.name} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="pos-product-fallback" aria-hidden="true">
          <Coffee size={32} strokeWidth={1.7} />
        </span>
      )}
      <span className="pos-photo-shine" aria-hidden="true" />
    </div>
  );
}

function CartThumb({ product }) {
  const src = resolveProductImage(product);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="pos-cart-thumb">
      {src && !failed ? (
        <img src={src} alt="" onError={() => setFailed(true)} />
      ) : (
        <Coffee size={18} strokeWidth={1.8} />
      )}
    </div>
  );
}

function OrderTypeButton({ selected, icon: Icon, title, subtitle, onClick }) {
  return (
    <button
      type="button"
      className={`pos-order-type${selected ? ' is-selected' : ''}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      <span className="pos-order-type-icon"><Icon size={17} /></span>
      <span className="pos-order-type-copy">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </span>
      {selected && <Check className="pos-order-type-check" size={15} />}
    </button>
  );
}

function MenuLoadingSkeleton() {
  return (
    <div className="pos-skeleton-wrap" role="status" aria-live="polite">
      <div className="pos-skeleton-banner">
        <span className="pos-loader" aria-hidden="true" />
        <div>
          <strong>Preparing today’s menu…</strong>
          <span>Loading active café selections and current prices.</span>
        </div>
      </div>
      <div className="pos-product-grid" aria-hidden="true">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="pos-skeleton-card" key={index} style={{ '--pos-card-delay': `${index * 45}ms` }}>
            <div className="pos-skeleton-media pos-shimmer" />
            <div className="pos-skeleton-body">
              <span className="pos-skeleton-line short pos-shimmer" />
              <span className="pos-skeleton-line title pos-shimmer" />
              <span className="pos-skeleton-line desc pos-shimmer" />
              <div className="pos-skeleton-foot">
                <span className="pos-skeleton-line price pos-shimmer" />
                <span className="pos-skeleton-line btn pos-shimmer" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const ORDER_TYPE_META = {
  TAKEAWAY: { label: 'Takeaway', badge: 'To go' },
  PICKUP: { label: 'Pickup', badge: 'Collect here' },
  DINE_IN: { label: 'Dine-in', badge: 'At the café' },
};

const SHIFT_MODE_META = {
  PHYSICAL: { label: 'Physical Cash', badge: 'Physical Cash Mode', hint: 'Live orders, cash ledger & drawer payouts' },
  SIMULATION: { label: 'Simulation', badge: 'Simulation Mode', hint: 'Practice billing without saving live orders' },
  LEGACY: { label: 'Legacy Shift', badge: 'Legacy Shift', hint: 'Historical shift record' },
};

function notifyPosSessionChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('glamour:pos-session-changed'));
}

export default function PosBilling({ admin, onBack }) {
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [menu, setMenu] = useState({ categories: [], products: [] });
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState('');
  const [menuRefresh, setMenuRefresh] = useState(0);

  const [session, setSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [selectedMode, setSelectedMode] = useState('PHYSICAL');
  const [openingCash, setOpeningCash] = useState('0');
  const [closingCash, setClosingCash] = useState('');
  const [confirmCloseShift, setConfirmCloseShift] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);

  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutReason, setPayoutReason] = useState('');
  const [payoutAttempt, setPayoutAttempt] = useState(null);
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [payoutError, setPayoutError] = useState('');
  const [payoutNotice, setPayoutNotice] = useState('');

  const [cart, setCart] = useState([]);
  const [pendingRemoveId, setPendingRemoveId] = useState('');
  const [fulfillment, setFulfillment] = useState('TAKEAWAY');
  const [customerName, setCustomerName] = useState('Walk-in Customer');
  const [customerPhone, setCustomerPhone] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [createdOrder, setCreatedOrder] = useState(null);
  const [simulatedResult, setSimulatedResult] = useState(null);
  const [simCashReceived, setSimCashReceived] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [paymentAttempt, setPaymentAttempt] = useState(null);
  const [paymentResult, setPaymentResult] = useState(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [mobileBillExpanded, setMobileBillExpanded] = useState(true);

  const searchInputRef = useRef(null);
  const billPanelRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let active = true;
    getCurrentPosSession()
      .then((result) => { if (active) setSession(result.session); })
      .catch((error) => { if (active) setSessionError(error.message); })
      .finally(() => { if (active) setSessionLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setMenuLoading(true);
      setMenuError('');
      getPosMenu({ search: search.trim(), categoryId, signal: controller.signal })
        .then((result) => setMenu({ categories: result.categories || [], products: result.products || [] }))
        .catch((error) => { if (error.name !== 'AbortError') setMenuError(error.message); })
        .finally(() => { if (!controller.signal.aborted) setMenuLoading(false); });
    }, search ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, categoryId, menuRefresh]);

  const previewPayload = useMemo(() => ({
    fulfillment,
    paymentMethod: 'CASH',
    customer: {
      name: customerName.trim() || 'Walk-in Customer',
      phone: isValidOptionalPhone(customerPhone) ? customerPhone.trim() : '',
    },
    items: cart.map(({ product, quantity }) => ({ productId: product.id, quantity })),
  }), [cart, customerName, customerPhone, fulfillment]);

  const submitPayload = useMemo(() => ({
    fulfillment,
    paymentMethod: 'CASH',
    customer: {
      name: customerName.trim() || 'Walk-in Customer',
      phone: customerPhone.trim(),
    },
    items: cart.map(({ product, quantity }) => ({ productId: product.id, quantity })),
  }), [cart, customerName, customerPhone, fulfillment]);

  useEffect(() => {
    if (!cart.length) {
      setPreview(null);
      setPreviewLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      previewPosCheckout(previewPayload, controller.signal)
        .then((result) => {
          setPreview(result);
          setOrderError('');
        })
        .catch((error) => {
          if (error.name !== 'AbortError') {
            setPreview(null);
            setOrderError(error.message);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setPreviewLoading(false);
        });
    }, 110);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [previewPayload, cart.length]);

  const cartQuantities = useMemo(
    () => new Map(cart.map((item) => [item.product.id, item.quantity])),
    [cart],
  );
  const totalItemsCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );
  const localSubtotal = useMemo(
    () => cart.reduce((sum, { product, quantity }) => sum + (Number(product.price) || 0) * quantity, 0),
    [cart],
  );

  const addProduct = useCallback((product) => {
    setCreatedOrder(null);
    setSimulatedResult(null);
    setOrderError('');
    setIdempotencyKey('');
    setConfirmClear(false);
    setPendingRemoveId('');
    setCart((current) => {
      const existing = current.find((item) => item.product.id === product.id);
      if (existing) {
        return current.map((item) => (item.product.id === product.id
          ? { ...item, quantity: Math.min(20, item.quantity + 1) }
          : item));
      }
      if (current.length >= 30) return current;
      return [...current, { product, quantity: 1 }];
    });
  }, []);

  function changeQuantity(id, delta) {
    setCreatedOrder(null);
    setSimulatedResult(null);
    setOrderError('');
    setIdempotencyKey('');
    setConfirmClear(false);
    const currentItem = cart.find((item) => item.product.id === id);
    if (!currentItem) return;
    if (currentItem.quantity + delta <= 0) {
      setPendingRemoveId(id);
      return;
    }
    setPendingRemoveId('');
    setCart((current) => current.map((item) => (item.product.id === id
      ? { ...item, quantity: Math.max(1, Math.min(20, item.quantity + delta)) }
      : item)));
  }

  function handleQuantityInput(id, rawValue) {
    setCreatedOrder(null);
    setSimulatedResult(null);
    setOrderError('');
    setIdempotencyKey('');
    setConfirmClear(false);
    if (rawValue === '') return;
    const parsed = Number.parseInt(rawValue, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    if (parsed === 0) {
      setPendingRemoveId(id);
      return;
    }
    setPendingRemoveId('');
    setCart((current) => current.map((item) => (item.product.id === id
      ? { ...item, quantity: Math.max(1, Math.min(20, parsed)) }
      : item)));
  }

  function removeProduct(id) {
    setCreatedOrder(null);
    setSimulatedResult(null);
    setOrderError('');
    setIdempotencyKey('');
    setConfirmClear(false);
    setPendingRemoveId('');
    setCart((current) => current.filter((item) => item.product.id !== id));
  }

  function handleClearCart() {
    if (!cart.length) return;
    setCart([]);
    setPreview(null);
    setCreatedOrder(null);
    setSimulatedResult(null);
    setSimCashReceived('');
    setOrderError('');
    setIdempotencyKey('');
    setConfirmClear(false);
    setPendingRemoveId('');
  }

  async function startSession(event) {
    event.preventDefault();
    setSessionBusy(true);
    setSessionError('');
    setConfirmCloseShift(false);
    setPayoutOpen(false);
    setPayoutError('');
    setPayoutNotice('');
    setPayoutAttempt(null);
    setCreatedOrder(null);
    setSimulatedResult(null);
    setOrderError('');
    setIdempotencyKey('');
    try {
      const result = await openPosSession(toMinor(openingCash), selectedMode);
      setSession(result.session);
      notifyPosSessionChanged();
    } catch (error) {
      setSessionError(error.message);
    } finally {
      setSessionBusy(false);
    }
  }

  async function endSession(event) {
    event.preventDefault();
    if (!session || closingCash === '') return;
    if (!confirmCloseShift) {
      setConfirmCloseShift(true);
      return;
    }
    setSessionBusy(true);
    setSessionError('');
    try {
      const result = await closePosSession(session.id, toMinor(closingCash));
      setSession(result.session);
      setClosingCash('');
      setConfirmCloseShift(false);
      setPayoutOpen(false);
      setPayoutAttempt(null);
      setPayoutError('');
      setPayoutNotice('');
      setCreatedOrder(null);
      setSimulatedResult(null);
      setPaymentAttempt(null);
      setPaymentResult(null);
      setIdempotencyKey('');
      notifyPosSessionChanged();
    } catch (error) {
      setSessionError(error.message);
    } finally {
      setSessionBusy(false);
    }
  }

  async function submitCashPayout(event) {
    event.preventDefault();
    if (!session || session.status !== 'OPEN' || session.mode === 'SIMULATION' || payoutBusy) return;
    const amountMinor = payoutAttempt?.amountMinor ?? toMinor(payoutAmount);
    const reason = payoutAttempt?.reason ?? payoutReason.trim();
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) {
      setPayoutError('Enter a cash payout amount greater than ₹0.00.');
      return;
    }
    if (!reason || reason.length > 240) {
      setPayoutError('Enter a payout reason (1 to 240 characters).');
      return;
    }
    const attempt = payoutAttempt || {
      amountMinor,
      reason,
      key: `pos-payout-${window.crypto.randomUUID()}`,
    };
    setPayoutAttempt(attempt);
    setPayoutBusy(true);
    setPayoutError('');
    setPayoutNotice('');
    try {
      const result = await recordPosCashPayout(session.id, {
        amountMinor: attempt.amountMinor,
        reason: attempt.reason,
      }, attempt.key);
      setSession(result.session);
      setPayoutAttempt(null);
      setPayoutAmount('');
      setPayoutReason('');
      setPayoutNotice(
        result.replayed
          ? `Confirmed existing payout of ${money(result.payout.amountMinor / 100)}.`
          : `Recorded cash payout of ${money(result.payout.amountMinor / 100)} (${result.payout.reason}).`,
      );
      notifyPosSessionChanged();
    } catch (error) {
      if (error.status === 400 || error.status === 409 || error.status === 403 || error.status === 404) {
        setPayoutAttempt(null);
      }
      setPayoutError(error.message || 'Could not record cash payout.');
    } finally {
      setPayoutBusy(false);
    }
  }

  async function submitOrder() {
    if (!cart.length || !session || checkoutBusy) return;
    if (!isValidOptionalPhone(customerPhone)) {
      setOrderError('Enter a valid 8 to 15 digit phone number, or leave it blank.');
      return;
    }
    const isSimulation = session.mode === 'SIMULATION';
    const simCashMinor = isSimulation && simCashReceived !== '' ? toMinor(simCashReceived) : undefined;
    const dueMinor = preview?.pricing?.grandTotalMinor ?? toMinor(localSubtotal);
    if (isSimulation && simCashMinor !== undefined) {
      if (!Number.isSafeInteger(simCashMinor) || simCashMinor < 1) {
        setOrderError('Enter a valid simulated cash received amount, or leave it blank for exact cash.');
        return;
      }
      if (simCashMinor < dueMinor) {
        setOrderError('Simulated cash received is less than the order total.');
        return;
      }
    }

    setCheckoutBusy(true);
    setOrderError('');
    const key = idempotencyKey || `${isSimulation ? 'pos-sim' : 'pos'}-${window.crypto.randomUUID()}`;
    setIdempotencyKey(key);
    try {
      const checked = await previewPosCheckout(submitPayload);
      setPreview(checked);
      if (isSimulation) {
        const simPayload = simCashMinor !== undefined
          ? { ...submitPayload, cashReceivedMinor: simCashMinor }
          : submitPayload;
        const result = await createPosSimulatedTransaction(session.id, simPayload, key);
        setSession(result.session);
        setSimulatedResult({ ...result.simulatedOrder, replayed: result.replayed });
        setCreatedOrder(null);
        setSimCashReceived('');
        notifyPosSessionChanged();
      } else {
        const result = await createPosOrder(submitPayload, key);
        setCreatedOrder(result.order);
        setSimulatedResult(null);
      }
      setCart([]);
      setPreview(null);
      setIdempotencyKey('');
      setCashReceived('');
      setPaymentAttempt(null);
      setPaymentResult(null);
      setPaymentError('');
      setConfirmClear(false);
    } catch (error) {
      if (error.status === 400 || error.status === 409) setIdempotencyKey('');
      setOrderError(error.message);
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function captureCashPayment() {
    if (!createdOrder || paymentBusy || createdOrder.payment?.status === 'PAID') return;
    const amountDueMinor = Number.isSafeInteger(createdOrder.pricing?.grandTotalMinor)
      ? createdOrder.pricing.grandTotalMinor
      : toMinor(createdOrder.total);
    const amountReceivedMinor = paymentAttempt?.amountReceivedMinor ?? toMinor(cashReceived);
    if (!Number.isSafeInteger(amountReceivedMinor) || amountReceivedMinor < 1) {
      setPaymentError('Enter the cash amount received.');
      return;
    }
    if (amountReceivedMinor < amountDueMinor) {
      setPaymentError('Cash received is less than the order total.');
      return;
    }
    const attempt = paymentAttempt || {
      amountReceivedMinor,
      key: `pos-payment-${window.crypto.randomUUID()}`,
    };
    setPaymentAttempt(attempt);
    setPaymentBusy(true);
    setPaymentError('');
    try {
      const result = await capturePosPayment(createdOrder.id, attempt.amountReceivedMinor, attempt.key);
      setCreatedOrder(result.order);
      setPaymentResult(result.payment);
      setPaymentAttempt(null);
      try {
        const refreshedSession = await getCurrentPosSession();
        if (refreshedSession?.session) setSession(refreshedSession.session);
        notifyPosSessionChanged();
      } catch { /* Payment is already recorded; live drawer summary refreshes on next poll or shift action. */ }
    } catch (error) {
      if (error.status === 400) setPaymentAttempt(null);
      if (error.status === 409) {
        try {
          const refreshed = await getPosOrder(createdOrder.id);
          setCreatedOrder(refreshed.order);
          if (refreshed.order.payment?.status === 'PAID') {
            setPaymentAttempt(null);
            setPaymentResult(null);
          } else {
            setPaymentAttempt(null);
          }
        } catch { /* Keep the original retry key if order state cannot be confirmed. */ }
      }
      setPaymentError(error.message || 'Payment could not be recorded. Retry with the same amount.');
    } finally {
      setPaymentBusy(false);
    }
  }

  function startNextOrder() {
    setCart([]);
    setPreview(null);
    setCreatedOrder(null);
    setSimulatedResult(null);
    setSimCashReceived('');
    setCashReceived('');
    setPaymentAttempt(null);
    setPaymentResult(null);
    setPaymentError('');
    setOrderError('');
    setIdempotencyKey('');
    setConfirmClear(false);
    setCustomerName('Walk-in Customer');
    setCustomerPhone('');
    setFulfillment('TAKEAWAY');
  }

  function jumpToMobileBill() {
    setMobileBillExpanded(true);
    window.requestAnimationFrame(() => {
      billPanelRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }

  const subtotal = preview?.pricing?.subtotalMinor != null ? preview.pricing.subtotalMinor / 100 : localSubtotal;
  const discount = preview?.pricing?.discountMinor != null ? preview.pricing.discountMinor / 100 : 0;
  const tax = preview?.pricing?.taxMinor != null ? preview.pricing.taxMinor / 100 : 0;
  const total = preview?.pricing?.grandTotalMinor != null ? preview.pricing.grandTotalMinor / 100 : localSubtotal;
  const createdOrderDueMinor = Number.isSafeInteger(createdOrder?.pricing?.grandTotalMinor)
    ? createdOrder.pricing.grandTotalMinor
    : toMinor(createdOrder?.total);
  const visibleCashMinor = paymentAttempt?.amountReceivedMinor ?? toMinor(cashReceived);
  const sessionOpen = session?.status === 'OPEN';
  const sessionClosed = session?.status === 'CLOSED';
  const sessionMode = session?.mode === 'SIMULATION' ? 'SIMULATION' : session?.mode === 'LEGACY' ? 'LEGACY' : 'PHYSICAL';
  const isSimulationMode = sessionOpen && sessionMode === 'SIMULATION';
  const isPhysicalMode = sessionOpen && sessionMode !== 'SIMULATION';
  const shiftModeInfo = SHIFT_MODE_META[sessionMode] || SHIFT_MODE_META.PHYSICAL;
  const orderTypeInfo = ORDER_TYPE_META[fulfillment] || ORDER_TYPE_META.TAKEAWAY;
  const activeCategoryName = categoryId
    ? menu.categories.find((cat) => cat.id === categoryId)?.name || 'Category'
    : 'All Items';
  const simTotalMinor = preview?.pricing?.grandTotalMinor ?? toMinor(localSubtotal);
  const simCashMinor = simCashReceived !== '' ? toMinor(simCashReceived) : null;

  return (
    <section className="pos-page" aria-label="POS billing workspace">
      <header className="pos-heading">
        <div className="pos-heading-top">
          <p className="pos-eyebrow pos-header-eyebrow">
            <Sparkles size={13} aria-hidden="true" />
            <span>GLAMOUR CAFÉ · COUNTER POS</span>
          </p>
          <button type="button" className="pos-back" onClick={onBack}>
            <ArrowLeft size={14} strokeWidth={2.2} />
            <span>Back to Dashboard</span>
          </button>
        </div>

        <div className="pos-heading-main">
          <div className="pos-heading-copy">
            <h1>POS Billing</h1>
            <p className="pos-heading-subtitle">
              A seamless counter experience for takeaway, pickup and dine-in orders.
            </p>
          </div>

          <div className="pos-cashier-card" aria-label="Cashier details">
            <span className="pos-cashier-avatar" aria-hidden="true">
              <Coffee size={19} strokeWidth={1.9} />
            </span>
            <span className="pos-cashier-sep" aria-hidden="true" />
            <div className="pos-cashier-identity">
              <small>{admin?.role ? `${admin.role} · Cashier` : 'Cashier'}</small>
              <strong>{admin?.name || 'Admin'}</strong>
            </div>
            <span className={`pos-session-pill${sessionOpen ? (isSimulationMode ? ' is-simulation' : ' is-open') : sessionClosed ? ' is-closed' : ''}`}>
              <i aria-hidden="true" />
              <span>
                {sessionLoading
                  ? 'Checking shift'
                  : sessionOpen
                    ? `Active Shift · ${shiftModeInfo.label}`
                    : sessionClosed
                      ? `Closed · ${shiftModeInfo.label}`
                      : 'No active shift'}
              </span>
            </span>
          </div>
        </div>
      </header>

      {sessionError && (
        <div className="pos-alert" role="alert">
          <CircleAlert size={17} />
          <span>{sessionError}</span>
        </div>
      )}

      <section className={`pos-shift-strip${sessionOpen ? (isSimulationMode ? ' is-simulation' : ' is-active') : sessionClosed ? ' is-closed' : ''}`} aria-label="Cashier session">
        <div className="pos-shift-main">
          <div className="pos-shift-left">
            <div className="pos-shift-mark" aria-hidden="true">
              {isSimulationMode ? <FlaskConical size={18} /> : <Clock3 size={18} />}
            </div>
            <div className="pos-shift-copy">
              <div className="pos-shift-title-row">
                <strong>
                  {sessionOpen
                    ? isSimulationMode
                      ? 'Simulation Mode shift is active'
                      : sessionMode === 'LEGACY'
                        ? 'Legacy cashier shift is active'
                        : 'Physical Cash shift is active'
                    : sessionClosed
                      ? `Previous ${shiftModeInfo.label.toLowerCase()} shift closed`
                      : 'Open a cashier session to begin billing'}
                </strong>
                {(sessionOpen || sessionClosed) && (
                  <span className={`pos-mode-badge is-${sessionMode.toLowerCase()}`}>
                    {shiftModeInfo.badge}
                  </span>
                )}
              </div>
              <span>
                {sessionOpen
                  ? isSimulationMode
                    ? `Started ${new Date(session.openedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} · Simulated float ${money((session.openingCashMinor || 0) / 100)} · Simulated sales ${money((session.simulatedCashSalesMinor || 0) / 100)} (${session.simulatedTransactionCount || 0} tx) · Expected drawer ${money((session.expectedCashMinor || 0) / 100)}`
                    : `Started ${new Date(session.openedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} · Opening float ${money((session.openingCashMinor || 0) / 100)} · Cash sales ${money((session.cashSalesMinor || 0) / 100)}${(session.digitalSalesMinor || 0) > 0 ? ` · Digital ${money((session.digitalSalesMinor || 0) / 100)}` : ''}${(session.cashRefundsMinor || 0) > 0 ? ` · Cash refunds ${money((session.cashRefundsMinor || 0) / 100)}` : ''} · Payouts ${money((session.cashPayoutsMinor || 0) / 100)} · Expected drawer ${money((session.expectedCashMinor || 0) / 100)}`
                  : sessionClosed
                    ? `Closed ${session.closedAt ? new Date(session.closedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : ''} · ${sessionMode === 'SIMULATION' ? `Simulated sales ${money((session.simulatedCashSalesMinor || 0) / 100)}` : `Cash sales ${money((session.cashSalesMinor || 0) / 100)} · Payouts ${money((session.cashPayoutsMinor || 0) / 100)}`} · Expected ${money((session.expectedCashMinor || 0) / 100)} · Counted ${money((session.actualCashMinor || 0) / 100)} · Variance ${money((session.cashDifferenceMinor || 0) / 100)}. Open a new shift to bill.`
                    : 'Choose Physical Cash Mode for live counter billing or Simulation Mode for practice runs.'}
              </span>
            </div>
          </div>

          {sessionOpen ? (
            <div className="pos-shift-actions">
              {isPhysicalMode && (
                <button
                  type="button"
                  className={`pos-payout-toggle${payoutOpen ? ' is-open' : ''}`}
                  aria-expanded={payoutOpen}
                  onClick={() => {
                    setPayoutOpen((open) => !open);
                    setPayoutError('');
                    setPayoutNotice('');
                  }}
                >
                  <Wallet size={15} />
                  <span>Cash Payout</span>
                </button>
              )}

              <form className="pos-session-form" onSubmit={endSession}>
                <label className="pos-cash-input">
                  <span>Counted cash</span>
                  <b>₹</b>
                  <input
                    aria-label="Counted cash to close session"
                    type="number"
                    min="0"
                    step="0.01"
                    value={closingCash}
                    onChange={(event) => {
                      setClosingCash(event.target.value);
                      setConfirmCloseShift(false);
                    }}
                    placeholder={((session.expectedCashMinor || 0) / 100).toFixed(2)}
                    required
                  />
                </label>
                {confirmCloseShift ? (
                  <div className="pos-shift-confirm">
                    <button type="submit" className="pos-session-button is-confirm" disabled={sessionBusy}>
                      {sessionBusy ? 'Closing…' : 'Confirm close'}
                    </button>
                    <button
                      type="button"
                      className="pos-shift-cancel"
                      disabled={sessionBusy}
                      onClick={() => setConfirmCloseShift(false)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button type="submit" className="pos-session-button" disabled={sessionBusy}>
                    {sessionBusy ? 'Closing…' : 'Close shift'}
                  </button>
                )}
              </form>
            </div>
          ) : (
            <form className="pos-session-form pos-open-shift-form" onSubmit={startSession}>
              <div className="pos-mode-switch" role="group" aria-label="Shift mode">
                <button
                  type="button"
                  aria-pressed={selectedMode === 'PHYSICAL'}
                  className={selectedMode === 'PHYSICAL' ? 'is-selected' : ''}
                  onClick={() => setSelectedMode('PHYSICAL')}
                >
                  <Banknote size={15} />
                  <span>Physical Cash</span>
                </button>
                <button
                  type="button"
                  aria-pressed={selectedMode === 'SIMULATION'}
                  className={selectedMode === 'SIMULATION' ? 'is-selected' : ''}
                  onClick={() => setSelectedMode('SIMULATION')}
                >
                  <FlaskConical size={15} />
                  <span>Simulation</span>
                </button>
              </div>
              <label className="pos-cash-input">
                <span>{selectedMode === 'SIMULATION' ? 'Simulated float' : 'Opening float'}</span>
                <b>₹</b>
                <input
                  aria-label="Opening cash float"
                  type="number"
                  min="0"
                  step="0.01"
                  value={openingCash}
                  onChange={(event) => setOpeningCash(event.target.value)}
                  required
                />
              </label>
              <button type="submit" className="pos-session-button" disabled={sessionBusy || sessionLoading}>
                {sessionBusy ? 'Opening…' : selectedMode === 'SIMULATION' ? 'Start simulation' : 'Open shift'}
              </button>
            </form>
          )}
        </div>

        {isPhysicalMode && payoutOpen && (
          <div className="pos-payout-drawer" aria-label="Cash drawer payout">
            <div className="pos-payout-head">
              <div>
                <strong>Record Cash Drawer Payout</strong>
                <span>Deducted from expected physical drawer balance ({money((session.expectedCashMinor || 0) / 100)} available).</span>
              </div>
            </div>
            <form className="pos-payout-form" onSubmit={submitCashPayout}>
              <label className="pos-cash-input">
                <span>Amount</span>
                <b>₹</b>
                <input
                  aria-label="Cash payout amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={payoutAttempt ? (payoutAttempt.amountMinor / 100).toFixed(2) : payoutAmount}
                  onChange={(event) => { setPayoutAmount(event.target.value); setPayoutError(''); setPayoutNotice(''); }}
                  disabled={Boolean(payoutAttempt) || payoutBusy}
                  placeholder="0.00"
                  required
                />
              </label>
              <label className="pos-payout-reason">
                <span>Reason</span>
                <input
                  aria-label="Cash payout reason"
                  type="text"
                  maxLength={240}
                  value={payoutAttempt ? payoutAttempt.reason : payoutReason}
                  onChange={(event) => { setPayoutReason(event.target.value); setPayoutError(''); setPayoutNotice(''); }}
                  disabled={Boolean(payoutAttempt) || payoutBusy}
                  placeholder="Milk, ice, courier or petty cash expense"
                  required
                />
              </label>
              <button type="submit" className="pos-session-button" disabled={payoutBusy}>
                {payoutBusy ? 'Recording…' : payoutAttempt ? 'Retry payout' : 'Record payout'}
              </button>
            </form>
            {payoutError && <p className="pos-order-error" role="alert"><CircleAlert size={15} /><span>{payoutError}</span></p>}
            {payoutNotice && <p className="pos-payout-notice" role="status"><Check size={15} /><span>{payoutNotice}</span></p>}
            {Array.isArray(session.cashPayouts) && session.cashPayouts.length > 0 && (
              <ul className="pos-payout-list">
                {session.cashPayouts.slice(-5).reverse().map((payout) => (
                  <li key={payout.id}>
                    <span>{payout.reason}</span>
                    <small>{new Date(payout.recordedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</small>
                    <strong>−{money((payout.amountMinor || 0) / 100)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {isSimulationMode && Array.isArray(session.simulatedTransactions) && session.simulatedTransactions.length > 0 && (
          <div className="pos-sim-history" aria-label="Recent simulated transactions">
            <span>Recent simulations in this shift:</span>
            <div>
              {session.simulatedTransactions.slice(-4).reverse().map((tx) => (
                <em key={tx.id}>
                  {tx.id} · {tx.itemCount} {tx.itemCount === 1 ? 'item' : 'items'} · {money((tx.amountMinor || 0) / 100)}
                </em>
              ))}
            </div>
          </div>
        )}
      </section>

      {isSimulationMode && (
        <div className="pos-sim-banner" role="status">
          <FlaskConical size={17} aria-hidden="true" />
          <div>
            <strong>Simulation Mode Active</strong>
            <span>Practice orders and drawer totals stay inside this shift and never create live Orders, Kitchen tickets, Inventory deductions, or Revenue records.</span>
          </div>
        </div>
      )}

      <div className="pos-workspace">
        <section className="pos-menu-area" aria-label="Menu products">
          <div className="pos-menu-panel">
            <div className="pos-menu-toolbar">
              <div>
                <p className="pos-eyebrow">CURATED MENU</p>
                <h2>
                  {activeCategoryName}
                  {!menuLoading && (
                    <span className="pos-menu-count">
                      {menu.products.length} {menu.products.length === 1 ? 'item' : 'items'}
                    </span>
                  )}
                </h2>
              </div>

              <label className="pos-search">
                <Search size={17} />
                <input
                  ref={searchInputRef}
                  type="search"
                  aria-label="Search menu products"
                  placeholder="Search coffee, pastries, coolers…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {search ? (
                  <button
                    type="button"
                    className="pos-search-clear"
                    aria-label="Clear menu search"
                    onClick={() => setSearch('')}
                  >
                    <X size={14} />
                  </button>
                ) : (
                  <kbd title="Press / to search">/</kbd>
                )}
              </label>
            </div>

            <div className="pos-category-tabs" role="group" aria-label="Filter menu by category">
              <button
                type="button"
                aria-pressed={!categoryId}
                className={!categoryId ? 'is-selected' : ''}
                onClick={() => setCategoryId('')}
              >
                All Items
              </button>
              {menu.categories.map((category) => (
                <button
                  type="button"
                  key={category.id}
                  aria-pressed={categoryId === category.id}
                  className={categoryId === category.id ? 'is-selected' : ''}
                  onClick={() => setCategoryId(category.id)}
                >
                  {category.name}
                </button>
              ))}
            </div>

            {menuError ? (
              <div className="pos-state-card is-error" role="alert">
                <CircleAlert size={26} />
                <strong>Menu unavailable</strong>
                <p>{menuError}</p>
                <button type="button" onClick={() => setMenuRefresh((value) => value + 1)}>
                  Try again
                </button>
              </div>
            ) : menuLoading && !menu.products.length ? (
              <MenuLoadingSkeleton />
            ) : !menu.products.length ? (
              <div className="pos-state-card">
                <ShoppingBag size={28} />
                <strong>{search ? 'No menu items match your search' : 'No active items in this category'}</strong>
                <p>
                  {search
                    ? 'Try another keyword or clear your filters to see all active selections.'
                    : 'Active menu items will appear here as soon as they are available.'}
                </p>
                {(search || categoryId) && (
                  <button type="button" onClick={() => { setSearch(''); setCategoryId(''); }}>
                    Show all items
                  </button>
                )}
              </div>
            ) : (
              <div
                key={categoryId || 'all'}
                className={`pos-product-grid${menuLoading ? ' is-updating' : ''}`}
              >
                {menu.products.map((product, index) => {
                  const inCartQty = cartQuantities.get(product.id) || 0;
                  const maxCartLinesReached = cart.length >= 30 && !inCartQty;
                  const maxQtyReached = inCartQty >= 20;

                  return (
                    <article
                      className={`pos-product-card${inCartQty ? ' is-in-cart' : ''}`}
                      key={product.id}
                      style={{ '--pos-card-delay': `${Math.min(index, 9) * 40}ms` }}
                    >
                      <div className="pos-product-media">
                        <ProductImage product={product} index={index} />
                        {inCartQty > 0 && (
                          <span className="pos-in-cart-badge" aria-label={`${inCartQty} in bill`}>
                            {inCartQty} in bill
                          </span>
                        )}
                      </div>

                      <div className="pos-product-info">
                        <span className="pos-product-category">{product.categoryName}</span>
                        <h3>{product.name}</h3>
                        <p>{product.description}</p>
                        <div className="pos-product-foot">
                          <strong>{money(product.price)}</strong>
                          <button
                            type="button"
                            aria-label={`Add ${product.name} to order`}
                            onClick={() => addProduct(product)}
                            disabled={!product.isAvailable || maxCartLinesReached || maxQtyReached}
                          >
                            <Plus size={15} />
                            <span>{maxQtyReached ? 'Max 20' : inCartQty ? 'Add more' : 'Add'}</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <aside
          ref={billPanelRef}
          className={`pos-bill-panel${mobileBillExpanded ? ' is-expanded' : ' is-collapsed'}`}
          aria-label="Billing cart"
        >
          <div className="pos-bill-head">
            <div>
              <p className="pos-eyebrow">
                <Receipt size={12} />
                <span>BILLING CART</span>
              </p>
              <h2>Current Order</h2>
            </div>

            <div className="pos-bill-head-right">
              <span className={`pos-draft-number${createdOrder ? ' is-created' : simulatedResult ? ' is-simulated' : ''}`}>
                {createdOrder ? `#${createdOrder.orderNumber}` : simulatedResult ? `#${simulatedResult.simulationNumber}` : isSimulationMode ? 'SIMULATION' : 'DRAFT BILL'}
              </span>
              <button
                type="button"
                className="pos-mobile-toggle"
                aria-expanded={mobileBillExpanded}
                aria-label={mobileBillExpanded ? 'Collapse billing cart' : 'Expand billing cart'}
                onClick={() => setMobileBillExpanded((open) => !open)}
              >
                {mobileBillExpanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
              </button>
            </div>
          </div>

          <div className="pos-bill-body">
            <div className="pos-order-meta-bar">
              <span>Order Type</span>
              <strong>{orderTypeInfo.label} · {orderTypeInfo.badge}</strong>
            </div>

            <div className="pos-type-picker" role="group" aria-label="Order type">
              <OrderTypeButton
                selected={fulfillment === 'TAKEAWAY'}
                icon={ShoppingBag}
                title="Takeaway"
                subtitle="To go"
                onClick={() => { setFulfillment('TAKEAWAY'); setIdempotencyKey(''); }}
              />
              <OrderTypeButton
                selected={fulfillment === 'PICKUP'}
                icon={Coffee}
                title="Pickup"
                subtitle="Collect here"
                onClick={() => { setFulfillment('PICKUP'); setIdempotencyKey(''); }}
              />
              <OrderTypeButton
                selected={fulfillment === 'DINE_IN'}
                icon={Utensils}
                title="Dine-in"
                subtitle="At the café"
                onClick={() => { setFulfillment('DINE_IN'); setIdempotencyKey(''); }}
              />
            </div>

            {fulfillment === 'DINE_IN' && (
              <p className="pos-dine-note">
                <ChefHat size={15} />
                <span>Table assignment is not configured in the backend yet; dine-in orders are recorded without a table number.</span>
              </p>
            )}

            <div className="pos-customer-section">
              <div className="pos-customer-title">
                <User size={14} />
                <span>Customer Details</span>
              </div>
              <div className="pos-customer-fields">
                <label>
                  Name
                  <input
                    value={customerName}
                    onChange={(event) => {
                      setCustomerName(event.target.value);
                      setIdempotencyKey('');
                      setOrderError('');
                    }}
                    maxLength={80}
                    placeholder="Walk-in Customer"
                  />
                </label>
                <label>
                  Phone <span>optional</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={customerPhone}
                    onChange={(event) => {
                      setCustomerPhone(event.target.value);
                      setIdempotencyKey('');
                      setOrderError('');
                    }}
                    maxLength={20}
                    placeholder="Mobile number"
                  />
                </label>
              </div>
            </div>

            <div className="pos-cart-heading">
              <span>
                Items in Bill <b>{totalItemsCount}</b>
              </span>
              {confirmClear ? (
                <div className="pos-clear-confirm">
                  <button type="button" className="is-confirm" onClick={handleClearCart}>
                    Clear all
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)}>
                    Keep
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="pos-clear-trigger"
                  onClick={() => setConfirmClear(true)}
                  disabled={!cart.length}
                >
                  <Trash2 size={14} />
                  <span>Clear Cart</span>
                </button>
              )}
            </div>

            <div className={`pos-cart-list${cart.length ? ' has-items' : ''}`} aria-live="polite">
              {cart.length ? (
                cart.map(({ product, quantity }) => (
                  <article className="pos-cart-item" key={product.id}>
                    <CartThumb product={product} />
                    <div className="pos-cart-copy">
                      <strong>{product.name}</strong>
                      <small>{money(product.price)} each</small>
                      <div className="pos-quantity" aria-label={`${product.name} quantity`}>
                        <button
                          type="button"
                          aria-label={`Decrease ${product.name} quantity`}
                          onClick={() => changeQuantity(product.id, -1)}
                        >
                          <Minus size={13} />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          aria-label={`Quantity for ${product.name}`}
                          value={quantity}
                          onChange={(event) => handleQuantityInput(product.id, event.target.value)}
                        />
                        <button
                          type="button"
                          aria-label={`Increase ${product.name} quantity`}
                          onClick={() => changeQuantity(product.id, 1)}
                          disabled={quantity >= 20}
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                      {pendingRemoveId === product.id && (
                        <div className="pos-cart-confirm" role="alert">
                          <span>Remove item?</span>
                          <button type="button" className="is-remove" onClick={() => removeProduct(product.id)}>
                            Remove
                          </button>
                          <button type="button" onClick={() => setPendingRemoveId('')}>
                            Keep
                          </button>
                        </div>
                      )}
                    </div>
                    <strong className="pos-line-total">{money(product.price * quantity)}</strong>
                    <button
                      type="button"
                      className="pos-remove"
                      aria-label={`Remove ${product.name}`}
                      title={`Remove ${product.name}`}
                      onClick={() => removeProduct(product.id)}
                    >
                      <X size={15} />
                    </button>
                  </article>
                ))
              ) : (
                <div className="pos-cart-empty">
                  <span><ShoppingCart size={24} /></span>
                  <strong>Your bill is empty</strong>
                  <p>Select drinks or pastries from the menu to start a counter bill.</p>
                </div>
              )}
            </div>

            <div className="pos-totals">
              <div>
                <span>Subtotal</span>
                <strong>{cart.length ? money(subtotal) : '—'}</strong>
              </div>
              <div>
                <span>
                  {preview && !preview.pricingPolicy?.discountConfigured ? 'Discount · Not configured' : 'Discount'}
                </span>
                <strong>
                  {!cart.length
                    ? '—'
                    : preview && !preview.pricingPolicy?.discountConfigured
                      ? 'Not configured'
                      : money(discount)}
                </strong>
              </div>
              <div>
                <span>
                  {preview && !preview.pricingPolicy?.taxConfigured ? 'Tax · Not configured' : 'Tax'}
                </span>
                <strong>
                  {!cart.length
                    ? '—'
                    : preview && !preview.pricingPolicy?.taxConfigured
                      ? 'Not configured'
                      : money(tax)}
                </strong>
              </div>
              <div className="pos-grand-total">
                <span>
                  Grand Total
                  {previewLoading && cart.length > 0 && <small className="pos-calc-note"> · Updating</small>}
                </span>
                <strong>{cart.length ? money(total) : '—'}</strong>
              </div>
            </div>

            {orderError && (
              <p className="pos-order-error" role="alert">
                <CircleAlert size={15} />
                <span>{orderError}</span>
              </p>
            )}

            {createdOrder && (
              <div className="pos-order-success" role="status">
                <div className="pos-order-success-head">
                  <div>
                    <Check size={16} />
                    <span>
                      Order <strong>#{createdOrder.orderNumber}</strong> created
                    </span>
                  </div>
                  <button type="button" onClick={startNextOrder} disabled={Boolean(paymentAttempt) || paymentBusy}>
                    New Order
                  </button>
                </div>

                <div className="pos-order-success-meta">
                  <span>
                    {ORDER_TYPE_META[createdOrder.fulfillment]?.label || createdOrder.fulfillment}
                    {' · '}
                    {createdOrder.customer?.name || 'Walk-in Customer'}
                    {createdOrder.customer?.phone ? ` (${createdOrder.customer.phone})` : ''}
                  </span>
                  <div className="pos-order-success-badges">
                    <span>{createdOrder.status || 'RECEIVED'}</span>
                    <span>Payment: {createdOrder.payment?.status || 'DUE'}</span>
                  </div>
                </div>

                {Array.isArray(createdOrder.items) && createdOrder.items.length > 0 && (
                  <ul className="pos-order-success-items">
                    {createdOrder.items.map((item, idx) => (
                      <li key={`${item.productId || item.name}-${idx}`}>
                        <span>{item.name} × {item.quantity}</span>
                        <strong>{money(item.lineTotalMinor != null ? item.lineTotalMinor / 100 : (Number(item.unitPrice) || 0) * item.quantity)}</strong>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="pos-order-success-total">
                  <span>Server Total</span>
                  <strong>{money(createdOrder.total)}</strong>
                </div>

                {createdOrder.payment?.status === 'DUE' ? (
                  <div className="pos-cash-capture">
                    <label htmlFor="pos-cash-received">Cash received</label>
                    <div className="pos-cash-input-row">
                      <span>₹</span>
                      <input
                        id="pos-cash-received"
                        type="number"
                        min="0.01"
                        step="0.01"
                        inputMode="decimal"
                        value={paymentAttempt ? (paymentAttempt.amountReceivedMinor / 100).toFixed(2) : cashReceived}
                        onChange={(event) => { setCashReceived(event.target.value); setPaymentError(''); }}
                        disabled={Boolean(paymentAttempt) || paymentBusy}
                        aria-describedby="pos-cash-summary"
                      />
                    </div>
                    <div className="pos-cash-summary" id="pos-cash-summary">
                      <span>Due {money(createdOrderDueMinor / 100)}</span>
                      {visibleCashMinor >= createdOrderDueMinor && visibleCashMinor > 0 && (
                        <strong>Change {money((visibleCashMinor - createdOrderDueMinor) / 100)}</strong>
                      )}
                    </div>
                    {paymentError && <p className="pos-order-error" role="alert"><CircleAlert size={15} />{paymentError}</p>}
                    <button
                      type="button"
                      className="pos-capture-payment"
                      onClick={captureCashPayment}
                      disabled={!sessionOpen || paymentBusy || !cashReceived || visibleCashMinor < createdOrderDueMinor}
                    >
                      {paymentBusy ? 'Recording cash…' : paymentAttempt ? 'Retry cash recording' : 'Record cash payment'}
                    </button>
                    {paymentAttempt && <small className="pos-payment-retry-note">Retry with this same amount to confirm the saved result.</small>}
                  </div>
                ) : createdOrder.payment?.status === 'PAID' ? (
                  <div className="pos-cash-captured">
                    <strong>Cash payment recorded</strong>
                    {paymentResult && <span>Received {money(paymentResult.amountReceivedMinor / 100)} · Change {money(paymentResult.changeDueMinor / 100)}</span>}
                  </div>
                ) : (
                  <div className="pos-cash-captured"><strong>Payment status: {createdOrder.payment?.status || 'DUE'}</strong></div>
                )}
              </div>
            )}

            {simulatedResult && (
              <div className="pos-sim-success" role="status">
                <div className="pos-order-success-head">
                  <div>
                    <FlaskConical size={16} />
                    <span>
                      Simulated <strong>#{simulatedResult.simulationNumber}</strong> recorded
                    </span>
                  </div>
                  <button type="button" onClick={startNextOrder}>
                    New Simulation
                  </button>
                </div>

                <div className="pos-order-success-meta">
                  <span>
                    {ORDER_TYPE_META[simulatedResult.fulfillment]?.label || simulatedResult.fulfillment}
                    {' · '}
                    {simulatedResult.customer?.name || 'Walk-in Customer'}
                  </span>
                  <div className="pos-order-success-badges">
                    <span>SIMULATED</span>
                    <span>NOT SAVED TO LIVE ORDERS</span>
                  </div>
                </div>

                {Array.isArray(simulatedResult.items) && simulatedResult.items.length > 0 && (
                  <ul className="pos-order-success-items">
                    {simulatedResult.items.map((item, idx) => (
                      <li key={`${item.productId || item.name}-${idx}`}>
                        <span>{item.name} × {item.quantity}</span>
                        <strong>{money(item.lineTotalMinor != null ? item.lineTotalMinor / 100 : (Number(item.unitPrice) || 0) * item.quantity)}</strong>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="pos-order-success-total">
                  <span>Simulated Total</span>
                  <strong>{money(simulatedResult.total)}</strong>
                </div>

                {simulatedResult.payment && (
                  <div className="pos-cash-captured">
                    <strong>Simulated cash drawer updated</strong>
                    <span>
                      Received {money((simulatedResult.payment.amountReceivedMinor || 0) / 100)}
                      {' · '}
                      Change {money((simulatedResult.payment.changeDueMinor || 0) / 100)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {isSimulationMode && cart.length > 0 && (
              <div className="pos-sim-cash-box">
                <label htmlFor="pos-sim-cash-received">Simulated cash received (optional)</label>
                <div className="pos-cash-input-row">
                  <span>₹</span>
                  <input
                    id="pos-sim-cash-received"
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={simCashReceived}
                    onChange={(event) => { setSimCashReceived(event.target.value); setOrderError(''); setIdempotencyKey(''); }}
                    placeholder={(simTotalMinor / 100).toFixed(2)}
                  />
                </div>
                {simCashMinor !== null && simCashMinor >= simTotalMinor && (
                  <div className="pos-cash-summary">
                    <span>Simulated due {money(simTotalMinor / 100)}</span>
                    <strong>Change {money((simCashMinor - simTotalMinor) / 100)}</strong>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              className={`pos-submit${isSimulationMode ? ' is-simulation' : ''}`}
              disabled={!cart.length || !sessionOpen || checkoutBusy}
              onClick={submitOrder}
            >
              {checkoutBusy ? (
                <>
                  <span className="pos-button-loader" aria-hidden="true" />
                  <span>{isSimulationMode ? 'Recording simulation…' : 'Creating order…'}</span>
                </>
              ) : (
                <>
                  {isSimulationMode ? <FlaskConical size={18} /> : <CreditCard size={18} />}
                  <span>{isSimulationMode ? 'Simulate Cash Order' : 'Checkout Order'}</span>
                  {cart.length > 0 && <span className="pos-submit-total">{money(total)}</span>}
                </>
              )}
            </button>

            <p className="pos-payment-note">
              {!sessionOpen
                ? 'Open your cashier shift above before checking out or recording payment.'
                : isSimulationMode
                  ? 'Simulation Mode computes server menu pricing and updates only this shift’s simulated drawer.'
                  : createdOrder?.payment?.status === 'DUE'
                    ? 'Enter the cash actually received. The saved order total is used to calculate the amount due and change.'
                    : 'Cash is recorded in the payment ledger. UPI capture requires a verified provider reference.'}
            </p>
          </div>
        </aside>
      </div>

      {cart.length > 0 && (
        <div className="pos-mobile-bar" role="region" aria-label="Quick bill summary">
          <div>
            <small>{totalItemsCount} {totalItemsCount === 1 ? 'item' : 'items'} · {orderTypeInfo.label}</small>
            <strong>{money(total)}</strong>
          </div>
          <button type="button" onClick={jumpToMobileBill}>
            <ShoppingCart size={16} />
            <span>View Bill</span>
          </button>
        </div>
      )}
    </section>
  );
}
