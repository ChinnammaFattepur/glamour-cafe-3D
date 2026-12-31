import React, { useEffect, useRef } from 'react';
import '../styles/order-confirmation.css';

function CheckBadgeIcon() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle className="emblem-outer-ring" cx="32" cy="32" r="28" />
      <circle className="emblem-inner-ring" cx="32" cy="32" r="22" />
      <path className="emblem-check" d="M21 32.5l7.5 7.5 15-16" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 3h12v18l-2.5-1.6L13 21l-2.5-1.6L8 21l-2-1.4V3Z" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </svg>
  );
}

function CupIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h13v5.5A5.5 5.5 0 0 1 11.5 20h-2A5.5 5.5 0 0 1 4 14.5V9Z" />
      <path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17M8 5c-1-1 1-2 0-3M12 5c-1-1 1-2 0-3" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
      <circle cx="12" cy="10" r="2.3" />
    </svg>
  );
}

function StoreIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9Z" />
      <path d="M3 10l1.5-5h15L21 10M9 20v-5h6v5" />
    </svg>
  );
}

function TruckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 6h11v10H3zM14 9h4l3 3v4h-7" />
      <circle cx="7" cy="18.5" r="1.75" />
      <circle cx="18" cy="18.5" r="1.75" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
      <path d="M3 10h18M7 14.5h4" />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.5Z" />
      <path d="M9.5 20.5v-6h5v6" />
    </svg>
  );
}

export default function OrderConfirmation({
  confirmation,
  confirmationLoad,
  confirmationError,
  menu,
  imageSource,
  currency,
  confirmedSubtotal,
  lookupBusy,
  onRefreshOrder,
  message,
}) {
  const rootRef = useRef(null);

  useEffect(() => {
    const container = rootRef.current;
    if (!container) return undefined;

    const revealNodes = Array.from(container.querySelectorAll('[data-confirm-reveal]'));
    if (!revealNodes.length) return undefined;

    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || typeof IntersectionObserver === 'undefined') {
      revealNodes.forEach((node) => node.setAttribute('data-confirm-revealed', 'true'));
      return undefined;
    }

    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 900;
    revealNodes.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.top <= viewportHeight * 0.96) {
        node.setAttribute('data-confirm-revealed', 'true');
      }
    });

    const pendingNodes = revealNodes.filter((node) => node.getAttribute('data-confirm-revealed') !== 'true');
    if (!pendingNodes.length) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.setAttribute('data-confirm-revealed', 'true');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -16px 0px' },
    );

    pendingNodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [confirmation?.id, confirmationLoad]);

  if (confirmationLoad === 'loading') {
    return (
      <section className="confirmation-panel confirmation-feedback" role="status">
        <p className="eyebrow">ORDER DETAILS</p>
        <h2>Loading your order…</h2>
      </section>
    );
  }

  if (confirmationLoad === 'error') {
    return (
      <section className="confirmation-panel confirmation-feedback" aria-live="polite">
        <p className="eyebrow">ORDER DETAILS</p>
        <h2>Order details unavailable.</h2>
        <p className="order-message" role="alert">{confirmationError}</p>
        <a className="text-order-action" href="/">Return to menu</a>
      </section>
    );
  }

  if (!confirmation) return null;

  const isDelivery = confirmation.fulfillment === 'DELIVERY';
  const orderItems = Array.isArray(confirmation.items) ? confirmation.items : [];
  const totalQuantity = orderItems.reduce((sum, item) => sum + (item.quantity || 0), 0);
  const orderedTimestamp = confirmation.createdAt
    ? new Date(confirmation.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Just now';

  return (
    <section ref={rootRef} className="order-confirmation" aria-live="polite">
      <div className="confirmation-intro">
        <div className="confirmation-emblem" aria-hidden="true">
          <CheckBadgeIcon />
        </div>
        <h1 className="confirmation-title">Order Confirmed!</h1>
        <p className="confirmation-subtitle">
          Thank you for your order. We’re preparing your café favourites and will have them ready for{' '}
          {isDelivery ? 'delivery shortly.' : 'pickup shortly.'}
        </p>
        <div className="confirmation-number">
          <span className="confirmation-number-icon" aria-hidden="true">
            <ReceiptIcon />
          </span>
          <span>Order #{confirmation.orderNumber || confirmation.id}</span>
        </div>
      </div>

      <div className="confirmation-card" data-confirm-reveal="card">
        <section className="confirmation-order-details" aria-labelledby="confirmed-items-heading">
          <div className="confirmation-section-header">
            <h2 id="confirmed-items-heading">
              <span className="confirmation-section-icon" aria-hidden="true">
                <CupIcon />
              </span>
              <span>Order Details</span>
            </h2>
            <span className="confirmation-item-count">
              {totalQuantity} {totalQuantity === 1 ? 'item' : 'items'}
            </span>
          </div>

          <ul className={`confirmed-items${orderItems.length > 5 ? ' confirmed-items-scrollable' : ''}`}>
            {orderItems.map((item, index) => {
              const product = menu.find((menuItem) => menuItem.id === item.productId);
              const src = product ? imageSource(product.image, product.id) : '';
              return (
                <li
                  key={`${item.productId}-${index}`}
                  style={{ animationDelay: `${140 + Math.min(index, 6) * 55}ms` }}
                >
                  {src ? (
                    <img src={src} alt={item.name} />
                  ) : (
                    <span className="confirmed-item-thumb-fallback" aria-hidden="true">
                      <CupIcon />
                    </span>
                  )}
                  <div className="confirmed-item-copy">
                    <strong>{item.name}</strong>
                    <span>
                      Qty: {item.quantity} · {currency.format(item.unitPrice)} each
                    </span>
                  </div>
                  <strong className="confirmed-item-total">
                    {currency.format(item.quantity * item.unitPrice)}
                  </strong>
                </li>
              );
            })}
          </ul>

          <div className="confirmed-summary">
            <div className="confirmed-subtotal">
              <span>Subtotal</span>
              <strong>{currency.format(confirmedSubtotal)}</strong>
            </div>
            <div className="confirmed-total">
              <span>Total Amount</span>
              <strong>{currency.format(confirmation.total)}</strong>
            </div>
          </div>
        </section>

        <section
          className="confirmation-pickup-details"
          aria-labelledby="pickup-details-heading"
          data-confirm-reveal="details"
        >
          <div className="confirmation-section-header">
            <h2 id="pickup-details-heading">
              <span className="confirmation-section-icon" aria-hidden="true">
                {isDelivery ? <TruckIcon /> : <PinIcon />}
              </span>
              <span>{isDelivery ? 'Delivery Details' : 'Pickup Details'}</span>
            </h2>
          </div>

          <div className="confirmed-detail-list">
            <div className="confirmed-detail-row">
              <span className="confirmation-detail-icon" aria-hidden="true">
                {isDelivery ? <TruckIcon /> : <StoreIcon />}
              </span>
              <div className="confirmed-detail-copy">
                <span className="confirmed-detail-label">Fulfillment</span>
                <span className="confirmed-detail-value">
                  {isDelivery ? 'Home delivery' : 'Pickup at Café'}
                </span>
              </div>
            </div>

            {isDelivery && confirmation.address && (
              <div className="confirmed-detail-row">
                <span className="confirmation-detail-icon" aria-hidden="true">
                  <PinIcon />
                </span>
                <div className="confirmed-detail-copy">
                  <span className="confirmed-detail-label">Delivery Address</span>
                  <span className="confirmed-detail-value">{confirmation.address}</span>
                </div>
              </div>
            )}

            <div className="confirmed-detail-row">
              <span className="confirmation-detail-icon" aria-hidden="true">
                <ClockIcon />
              </span>
              <div className="confirmed-detail-copy">
                <span className="confirmed-detail-label">Order Status</span>
                <span className="confirmed-detail-value">
                  <span className="confirmed-status-badge">{confirmation.status}</span>
                </span>
              </div>
            </div>

            <div className="confirmed-detail-row">
              <span className="confirmation-detail-icon" aria-hidden="true">
                <CalendarIcon />
              </span>
              <div className="confirmed-detail-copy">
                <span className="confirmed-detail-label">Ordered On</span>
                <span className="confirmed-detail-value">{orderedTimestamp}</span>
              </div>
            </div>
          </div>

          <div className="confirmed-payment">
            <span className="confirmation-payment-icon" aria-hidden="true">
              <WalletIcon />
            </span>
            <span>
              Payment:{' '}
              <strong>
                {confirmation.payment?.method === 'CASH_ON_DELIVERY'
                  ? 'Cash on Delivery'
                  : 'Pay at Café'}
              </strong>{' '}
              · {confirmation.payment?.status || 'DUE'}
            </span>
          </div>
        </section>
      </div>

      <div className="confirmation-actions" data-confirm-reveal="actions">
        <a className="confirmation-home" href="/">
          <span className="confirmation-action-icon" aria-hidden="true">
            <HomeIcon />
          </span>
          <span>Back to Home</span>
        </a>
        <button
          className="confirmation-view-order"
          type="button"
          disabled={lookupBusy}
          onClick={onRefreshOrder}
        >
          <span className="confirmation-action-icon" aria-hidden="true">
            <ReceiptIcon />
          </span>
          <span>{lookupBusy ? 'Refreshing…' : 'View My Order'}</span>
        </button>
      </div>

      {message && (
        <p className="confirmation-message" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
