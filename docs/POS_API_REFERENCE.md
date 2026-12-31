# POS API Reference

Base path: `/api/admin/pos`. All routes require the existing active OWNER/MANAGER/STAFF HttpOnly admin session. STAFF reads are scoped to their own orders and cashier sessions. OWNER/MANAGER can read all POS order/session records.

Every POST requires an allowed `Origin` and `X-Glamour-Admin: 1`, matching the existing admin CSRF convention. Order creation also requires an `Idempotency-Key` header containing 16–128 characters from `A-Z`, `a-z`, digits, dot, underscore, colon or hyphen.

Errors use `{ "message": "..." }`. The server never accepts client order totals as authoritative.

## Menu

### `GET /menu`

Optional query: `search` (up to 80 chars), `categoryId` (must identify an active category). Returns active products and active categories from `MenuItem` and `MenuCategory`.

```json
{
  "products": [{
    "id": "menu-id", "name": "Cafe Latte", "description": "...", "price": 123.45,
    "image": "/assets/images/latte.png", "gallery": [], "categoryId": "category-id",
    "categoryName": "Coffee", "isAvailable": true
  }],
  "categories": [{ "id": "category-id", "name": "Coffee" }]
}
```

### `GET /products/search?q=latte&categoryId=...`

Searches active menu records with escaped literal text. Returns `{ "products": [...] }` in the same product shape.

## Checkout preview and order create

### `POST /checkout`

Body:

```json
{
  "fulfillment": "TAKEAWAY",
  "paymentMethod": "CASH",
  "items": [{ "productId": "menu-id", "quantity": 2 }]
}
```

Allowed fulfillment values: DINE_IN, TAKEAWAY, PICKUP, DELIVERY. DELIVERY also requires a nonempty address. Table IDs are rejected until the table module is configured. Customer details are optional; omitted details become the explicit walk-in snapshot.

Returns server-priced product snapshots and a quote. `discountMinor` and `taxMinor` are zero because no pricing policy is configured. Client-provided total/tax/discount values are ignored.

### `POST /orders`

Uses the same body as checkout. Requires an open cashier session for the authenticated cashier and the `Idempotency-Key` header. Creates an existing `Order` document with `channel: POS`, cashier/session references, snapshot items/pricing, `status: RECEIVED`, and `payment.status: DUE`.

First call returns HTTP 201 and `{ "order": ..., "replayed": false }`. An identical retry returns HTTP 200 and the original order with `replayed: true`. Reusing a key with a different normalized request returns 409. Product availability is checked again at create time.

## POS orders

- `GET /orders?page=1&limit=25&status=RECEIVED&cashierId=...&from=YYYY-MM-DD&to=YYYY-MM-DD&search=...` lists channel POS only. `limit` is 1–100. STAFF is always restricted to their own cashier ID regardless of query.
- `GET /orders/:id` reads by POS order ID or order number. STAFF can read only their own orders.

Existing `/api/admin/orders` continues serving online and POS orders. Its fulfillment filter now accepts the additive DINE_IN/TAKEAWAY values. Its legacy payment-status mutation refuses POS orders until ledger settlement is implemented.

## Cashier sessions

- `GET /sessions/current` returns the authenticated cashier's open session or null.
- `GET /sessions?limit=50` lists the authenticated STAFF member's own sessions; OWNER/MANAGER see all. Limit is 1–100.
- `POST /sessions/open` body: `{ "openingCashMinor": 10000 }`. Amount is an integer INR paisa amount. Returns 503 unless the guarded migration's partial unique active-cashier index exists; returns 409 if the cashier already has an open session.
- `POST /sessions/:id/close` body: `{ "actualCashMinor": 12500 }`. The server calculates captured cash, digital sales, refunds, expected cash and difference from posted `PaymentLedgerEntry` records; client-supplied totals are ignored. STAFF can close only their own session. Closing an already closed session returns 409.

## Payment foundation

The `payment_ledger_entries` model supports CAPTURE, REFUND and REVERSAL records with CASH, UPI or CARD, order/session/cashier references, minor-unit amount, idempotency key and provider reference. No endpoint creates these entries in this stage. There is no gateway and no API accepts a client-supplied payment-success status. POS orders remain DUE until a separately reviewed settlement workflow records a ledger event and synchronizes the legacy order summary safely.

## Database prerequisites

Run `server/scripts/migrate-pos-foundation.js` against a dedicated non-production database first. It is dry-run by default. The session-open endpoint remains disabled until `pos_one_open_session_per_cashier` is present. Production migration requires the separate operator approval gates documented in `POS_BACKEND_IMPLEMENTATION.md` and was not run for this delivery.
