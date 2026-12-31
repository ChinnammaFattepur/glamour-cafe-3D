# Batch 2 backend feature readiness

This document records the receipt, inventory, and read-only payment APIs now mounted by the application. They have database-independent mocked route tests, but have not been verified against MongoDB because Atlas authorization remains blocked.

## Receipt management

`src/services/receiptService.js` builds a versioned receipt from the order's stored item and pricing snapshots plus supplied cafe settings. It never looks up current menu prices. It prefers stored minor-unit line/pricing values; older orders without a pricing breakdown retain their stored total and report tax/discount breakdown as unavailable rather than guessing.

Implemented route:

- `GET /api/admin/orders/:id/receipt` — authenticated admin roles; response `{ receipt }`; `404` for an unknown order; `422` for corrupt historical pricing; `500` for unavailable required data.
- Data sources: `Order` snapshot and `CafeSettings` business fields only. No `MenuItem` lookup.
- The route is mounted and covered by mocked route tests. Database-backed verification is pending.

The receipt object includes `version`, `orderNumber`, `issuedAt`, business contact/branding fields, item snapshots (`productId`, `name`, `quantity`, `unitPriceMinor`, `lineTotalMinor`), pricing (`currency`, subtotal/discount/tax/total in minor units and `breakdownAvailable`), and payment method/status/transaction reference.

## Inventory management

Inventory schemas and routes are implemented. No collections or indexes have been created:

- `inventory_items`: ingredient identity, category, canonical base unit (`g`, `ml`, `each`), on-hand quantity, minimum quantity, active flag.
- `inventory_movements`: immutable stock delta, resulting balance, reason, actor, reference, timestamp, and idempotency key.
- `inventory_recipes`: menu product to ingredient quantities in base units, versioned for future POS consumption.

Implemented routes:

- `GET /api/admin/inventory/items?search=&category=&belowMinimum=&stockStatus=&page=&limit=` - authenticated roles. `stockStatus` accepts `IN_STOCK`, `LOW_STOCK`, or `OUT_OF_STOCK`.
- `GET /api/admin/inventory/items/:id` - authenticated roles.
- `POST /api/admin/inventory/items` and `PATCH /api/admin/inventory/items/:id` — OWNER/MANAGER; stock is not directly editable in the general item update.
- `POST /api/admin/inventory/items/:id/adjustments` — OWNER/MANAGER with CSRF and an idempotency key; records the adjustment and movement together.
- `GET /api/admin/inventory/items/:id/movements?page=&limit=` — authenticated roles.
- `GET /api/admin/inventory/recipes` and `GET /api/admin/inventory/recipes/:menuProductId` - authenticated roles.
- `PUT /api/admin/inventory/recipes/:menuProductId` — OWNER/MANAGER; validates unique ingredient lines and positive base-unit consumption.

All endpoints use the existing admin session, CSRF protection on writes, standard `{ message }` validation errors, and existing role middleware. Stock quantities are integer canonical base units (`g`, `ml`, `each`); display-unit conversion belongs in a future UI/API adapter. Create/update and adjustment responses return an item; movement history returns a paginated `{ movements, page, limit, total }` envelope. These routes have mocked tests only until MongoDB verification.

Adjustment and opening-stock writes use MongoDB transactions and deterministic movement IDs plus a unique item/idempotency index. The routes fail closed when transaction support is unavailable. Transaction/index behavior is mocked, not live-verified. No inventory records were created.

## Payment management

`src/services/paymentService.js` validates a future ledger event and derives a deterministic ledger ID from order ID plus idempotency key. Digital events require a provider transaction reference; refunds and reversals require an original ledger reference and reason. This service does not contact a provider or write records.

`GET /api/admin/orders/:id/payments` is implemented as read-only history. No capture, refund, reversal, webhook, or payment-status write endpoint was added. Future provider integration must verify signatures, enforce amount/currency/order matching and idempotency, and atomically persist an append-only ledger entry with any permitted order payment-state change. Existing POS payment settlement remains disabled, and no real payment was processed.

## API readiness notes

- Existing menu, orders, auth, reports, workspace, contact, dashboard, and POS modules remain in place.
- Existing customer menu responses use `{ menu }`; admin POS menu responses include categories/products, and checkout returns the server-priced order contract used by the current client.
- POS has server-owned price calculation, idempotency, audit-safe status transitions, and cashier-session index guards.
- Receipt and inventory routes plus read-only payment history are mounted. Provider-backed payment capture/refund and POS payment-ledger writes remain unavailable.
- The existing inventory UI is local demonstration state; reports explicitly mark inventory unavailable. No design or client behavior was changed.
- The existing customer receipt presentation renders order snapshots in the client. The new API does not alter that presentation.

## Deployment gates

Customer receipts cannot be ownership-checked because there is no customer authentication or verified ownership credential; receipt access is admin-only. Before deploying inventory operations, resolve Atlas authorization, create reviewed TEST-only collections/indexes, verify replica-set transaction support, and run database-backed integration tests. Before payment processing, approve a provider, signature-verification policy, idempotency storage, refund policy, and session/audit behavior. Do not use production configuration for these checks.
