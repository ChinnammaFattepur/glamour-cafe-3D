# POS Backend Implementation Foundation

## Scope and safety

This is a backend foundation for the Glamour Cafe POS. It reuses the existing `orders` collection and existing HttpOnly-cookie admin authentication. Existing online order requests, IDs, status values, payment summaries, `total` rupee projection, product IDs and category IDs remain supported.

No production or configured application database records were modified. The currently running API was not restarted. The POS migration was not run. New POS session and payment-ledger schemas disable Mongoose automatic index creation; opening a cashier session stays disabled until its reviewed partial unique index has been installed.

## Existing code inspected

- `Order` is the existing unified order document, with string UUID IDs, customer snapshots, item price snapshots, `total`, embedded payment summary, order status and status history.
- Existing online checkout in `server/src/index.js` accepts only PICKUP/DELIVERY, fetches active menu prices on the server, and sets payment DUE. That public contract is unchanged.
- `adminOrders.js` requires the existing admin cookie; status writes add CSRF checks; payment-status writes require OWNER/MANAGER.
- There was no `Payment` model, POS route, POS source field, or cashier-session collection before this implementation.
- `MenuItem` and `MenuCategory` are the authoritative menu/category models.

## Implemented foundations

### Unified order compatibility

`Order` now accepts optional `channel: ONLINE | POS` (default ONLINE for new legacy callers), `fulfillment: DINE_IN | TAKEAWAY | PICKUP | DELIVERY`, optional table/cashier/session references, optional integer-minor-unit pricing snapshots, and optional item line totals. Existing `total` remains the rupee-valued compatibility projection. The embedded payment method enum retains PAY_AT_CAFE/CASH_ON_DELIVERY and adds CASH/UPI/CARD. Existing online checkout continues accepting only PICKUP/DELIVERY and continues deriving prices from active menu records.

POS walk-in customers are stored as an explicit `Walk-in Customer` snapshot with an empty phone. Customer identity/profile records are not inferred. Dine-in can be created as an unassigned dine-in order; the request rejects a table ID because no table collection or table availability API exists. No table records are invented.

The POS order id is a deterministic SHA-256-derived string scoped to authenticated cashier plus the required idempotency key. MongoDB's built-in unique `_id` index serializes concurrent retries without a new order index. The normalized request hash is stored hidden by default. Same-key/same-request retries replay the original order; same-key/different-request retries return 409.

### Menu and order routes

`server/src/routes/adminPos.js` adds authenticated endpoints for active menu/category reads, product search, server-priced checkout preview, POS order creation, POS order history/detail, current and historical cashier sessions, session opening and session closing. STAFF order/session reads are scoped to the authenticated cashier; OWNER/MANAGER can read all session records and POS orders.

Mutations preserve the existing Origin plus `X-Glamour-Admin: 1` CSRF convention. CORS permits the standard `Idempotency-Key` header. No role claims from request bodies are trusted.

### Money and payment boundary

The server re-reads active menu items and computes item line totals, subtotal and grand total in integer INR minor units. It ignores frontend totals, discounts and tax fields. No discount or tax rate is configured, so the current quote uses zero discount and zero tax and says so explicitly. The old rupee `total` is computed by the server from the minor-unit grand total.

POS order creation records the selected tender as CASH, UPI or CARD but keeps `payment.status` at DUE. The new `PaymentLedgerEntry` model describes immutable CAPTURE/REFUND/REVERSAL records with cashier/session/order references and idempotency keys. There is no capture, gateway, cash settlement, refund or split-payment endpoint in this foundation. The existing admin payment-status endpoint explicitly refuses POS orders, so a submitted `paymentStatus: PAID` cannot mark a POS order successful. A verified/authorized ledger posting workflow must precede settlement.

### Cashier sessions

`CashierSession` stores cashier identity snapshot, opening float, open/close timestamps, status and server-derived cash/digital/refund/expected/actual/difference values. Session close aggregates only payment ledger entries for that session; because no payment posting endpoint is enabled yet, totals will be zero until that later workflow exists.

Opening a session checks for the exact partial unique index `pos_one_open_session_per_cashier`. Without it, the route returns 503 instead of relying on a race-prone read-before-write. This index and ledger/history indexes are only created by the guarded migration script.

### Outstanding module limits

- Table configuration/availability and reservation assignment do not exist. Dine-in table selection is unavailable.
- Discounts, promotions and tax calculation have no policy and are not applied.
- Payment capture/settlement/refunds, gateway verification, split tender and ledger posting are not enabled. POS orders remain DUE.
- Staff login accounts and staff directory documents are separate. Cashier identity is the authenticated AdminUser ID; no job-title inference is used.
- No live cashier session can be opened before the unique partial index is approved and applied.
- Existing application database records, indexes and migration state were not inspected or changed by this task.

## Safe migration

`server/scripts/migrate-pos-foundation.js` is read-only by default and targets `glamour_cafe_test` by default. It checks duplicate active cashier sessions and duplicate payment idempotency keys before applying indexes. `--down --apply` drops only indexes named by this migration and does not drop collections or documents. The migration requires `POS_MIGRATION_URI`; it never prints the URI.

Production apply is blocked unless the operator separately supplies `--allow-production`, `POS_PRODUCTION_MIGRATION_APPROVED=YES`, and types `glamour_cafe` at the prompt. This task did not receive that approval and did not invoke the migration. Production deployment also requires backup/restore confirmation and an index build review.

Example separate-test-database flow (not run here):

```powershell
$env:POS_MIGRATION_URI = '<dedicated non-production MongoDB URI>'
node server/scripts/migrate-pos-foundation.js --database glamour_cafe_test
node server/scripts/migrate-pos-foundation.js --database glamour_cafe_test --apply
```

## Files

- Added `server/src/routes/adminPos.js` and `server/src/services/posOrderService.js`.
- Added `server/src/models/CashierSession.js` and `server/src/models/PaymentLedgerEntry.js`.
- Updated `server/src/models/Order.js`, `server/src/routes/adminOrders.js`, and `server/src/index.js` additively.
- Added `server/scripts/migrate-pos-foundation.js` and `server/test/adminPos.test.js`.
- Added `docs/POS_API_REFERENCE.md` and `docs/POS_TEST_REPORT.md`.
- No customer-facing files or frontend code were changed.
