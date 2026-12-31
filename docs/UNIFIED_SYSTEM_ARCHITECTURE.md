# Unified Cafe Management System Architecture

## Goals and constraints

The system should add operational channels without replacing the customer ordering path or creating separate order databases. Existing `orders` documents, UUID string IDs, `PICKUP`/`DELIVERY` values, public endpoints, order history and customer UI remain valid while the schema grows additively.

The application is currently a single-cafe deployment: one `cafe_settings` singleton and no tenant/cafe entity. Keep that scope explicit. If multiple cafes become a requirement, introduce a tenant boundary and migrate every record/query before allowing shared deployment; do not bolt `cafeId` onto only new modules.

## Proposed logical architecture

```mermaid
flowchart LR
  Customer[Customer website] --> OrderAPI[Order API]
  POS[POS client] --> OrderAPI
  Admin[Admin dashboard] --> OrderAPI
  Reservation[Reservation API] --> ReservationSvc[Reservation service]
  OrderAPI --> OrderDomain[Shared order domain]
  ReservationSvc --> Tables[Tables and reservations]
  OrderDomain --> Orders[(Orders)]
  OrderDomain --> Payments[(Payment ledger)]
  Payments --> Journal[(Accounting journal)]
  POS --> Sessions[POS register sessions]
  Sessions --> Payments
  OrderDomain --> Kitchen[(Kitchen tickets/events)]
  OrderDomain --> Stock[(Stock movements)]
  Menu[Menu and recipes] --> OrderDomain
  Menu --> Stock
  Suppliers[Supplier and purchasing] --> Stock
  Expenses[Expenses] --> Journal
  Stock --> Journal
  Staff[Staff, roles and shifts] --> OrderDomain
  Orders --> Reports[Reports/read models]
  Payments --> Reports
  Stock --> Reports
  Admin --> Audit[(Audit log)]
  OrderAPI --> Audit
```

Keep Express as the HTTP boundary and Mongoose as persistence. For the next implementation stages, extract domain logic from route files into focused services (`orders`, `payments`, `inventory`, `reservations`) only when a real workflow is being added. Routes should remain thin: authenticate, authorize, validate, call a service, and serialize a response.

## Proposed API boundaries

These route groups are future design boundaries, not current implementations. Keep the existing `/api/orders`, `/api/admin/orders`, menu, auth, staff and settings contracts while adding:

- `/api/admin/pos/sessions` for register open/close and drawer movements; `/api/admin/payments` for payment attempts, ledger entries, refunds and reconciliation.
- `/api/admin/tables` and `/api/admin/reservations` for table configuration, availability, reservation lifecycle and collision-safe slot claims.
- `/api/admin/kitchen/tickets` for station queue and ticket transitions.
- `/api/admin/inventory/ingredients`, `/recipes`, `/movements` and `/balances`; `/api/admin/purchasing/suppliers` and `/orders` for suppliers, purchase orders and receiving.
- `/api/admin/customers` and `/loyalty` for customer privacy-scoped access and loyalty ledger operations.
- `/api/admin/promotions` for promotion policy; `/api/admin/expenses` and `/accounting` for expense approval, journal posting and close; `/api/admin/audit` for policy-scoped audit queries.

Every route is authenticated, permission-checked, scope-checked, input-validated and audited on writes. Public order creation stays on the shared order API; the server determines the allowed channel and never trusts client prices or role claims.

## Shared order contract

Separate the source of an order from how it is fulfilled:

- `channel`: `ONLINE` or `POS`. This says where the order originated; TAKEAWAY and DINE_IN are service modes, not independent order stores.
- `fulfillment`: retain current `PICKUP` and `DELIVERY` values. Add `TAKEAWAY` and `DINE_IN` only as an additive enum extension for new workflows. Do not rename or reinterpret existing values.
- Legacy orders are treated as `channel: ONLINE` at read time/backfill; their original `fulfillment` remains unchanged.
- Dine-in orders can reference a table and a reservation. POS takeaway remains a POS-origin order with `TAKEAWAY` fulfillment.
- Initial valid combinations are legacy/current `ONLINE + PICKUP`, `ONLINE + DELIVERY`, `POS + TAKEAWAY`, and `POS + DINE_IN`. Treat online pickup as the existing PICKUP value. Reject unsupported channel/fulfillment pairs in the domain validator until a concrete workflow is approved.

Order item records stay immutable snapshots: product ID, name, unit price, quantity, and optionally SKU/notes/modifiers snapshots. The server owns pricing. Keep the existing `total` field and response shape for compatibility, but never accept it as trusted client input: compute it from item snapshots and pricing rules. During transition, `total` is a server-maintained projection of the new pricing block's grand total. New totals use one domain calculation for line amounts, tax rules, discounts and currency rounding.

Proposed order shape (planning only):

```text
Order
  _id: UUID string (preserve current convention)
  orderNumber: unique human-readable identifier
  channel: ONLINE | POS (optional during rollout; legacy reads as ONLINE)
  fulfillment: PICKUP | DELIVERY | TAKEAWAY | DINE_IN
  customerId?: reference; customer: existing name/phone snapshot and optional guest email
  items[]: productId, productSnapshot, quantity, unitPrice, modifiers/notes snapshots
  pricing: currency, subtotalMinor, discountLines[], taxLines[], grandTotalMinor
  total: compatibility projection of pricing.grandTotalMinor (server-maintained)
  payment: existing compatibility projection while payment ledger migrates
  tableId?/reservationId?/cashierId?/assignedStaffId?
  kitchenStatus?/deliveryOrPickupDetails?
  status + statusHistory[] + createdAt/updatedAt
  idempotencyKey? (unique in its defined scope)
```

Use a mutable `payment_attempts` lifecycle record only for in-flight provider/cash workflow state, paired with immutable `payment_ledger_entries` for finalized captures, cash receipts, refunds, chargebacks and reversals. Split tender uses multiple attempts/entries. Maintain the existing `payment.method` and `payment.status` as compatibility summaries until clients migrate; they are not the financial source of truth. Refunds link to their original capture and are new entries, never destructive rewrites. Use integer minor units (paise for INR) and a currency snapshot; current Number/rupee fields remain compatibility projections.

Keep kitchen state/events separate from customer order status. KDS readiness must not cause a kitchen event to silently mutate payment state. All status changes are checked on the server and retain actor, time and reason.

## Inventory and financial boundaries

Inventory counts should be projections of immutable stock movements, not editable totals without history. A stock movement records ingredient, quantity/unit, movement type, source reference, actor and timestamp. Recipe/BOM versions are snapshotted onto the order or kitchen item when consumption is recorded, so a later recipe edit does not rewrite old consumption.

Prevent concurrent overselling with a unique ingredient/location balance projection and conditional atomic decrement. Append the stock movement and balance update in one MongoDB transaction with a unique command idempotency key. If transactions are unavailable, disable strict reservation/deduction workflows until an equivalent recovery protocol is approved. A ledger-only append does not prevent two orders from consuming the same last units.

Purchasing records need supplier, purchase order lines, receiving events and cost snapshots. Receiving creates stock movements. Wastage and manual adjustments require a reason and actor. POS register sessions track opening float, cashier, tender totals, counted close and variance. Expenses have category, receipt/reference, approval state and creator/approver; posting writes a traceable financial journal entry. If the requirement includes formal accounting, define a balanced double-entry chart and period-close/reconciliation model before calling the system an accounting system.

## Transactions and asynchronous work

Use MongoDB transactions for a workflow that must atomically persist an order, payment intent/record, kitchen ticket and stock reservation, after the deployment is confirmed to support transactions (replica set or sharded cluster). For external payment providers or other non-Mongo side effects, use an outbox/idempotent worker pattern rather than holding a database transaction open across network calls.

Before transactions are implemented, make each command idempotent and define recovery behavior for partial external effects. The current single-document online order insert does not require a transaction.

For order creation, scope idempotency to a server-issued, high-entropy checkout context for anonymous ONLINE orders, or an authenticated principal plus key; POS scope includes register session and cashier. Persist a request hash and order/result reference, and replay the first response for an identical retry. Reusing the key with a different request body returns `409`. Do not scope guest retries by IP address alone. A unique index handles simultaneous duplicate requests; the losing request reads/replays the winning result. For reservation overlap, use unique materialized table/time slot claims (or an equivalent serialized table lock); a transaction around a read-then-insert by itself is not sufficient to prevent write skew.

## Deployment boundaries

- React/Vite remains the browser client; it never connects to MongoDB.
- Express validates and authorizes every write; hiding controls is only a UX behavior.
- Admin credentials remain in HttpOnly cookies and are not stored in frontend local storage.
- MongoDB collections are accessed only by backend services/routes.
- Each environment gets a distinct Mongo database, with automated test guards preventing a test process from targeting `glamour_cafe`.
- Do not add websockets for KDS until the ticket/event model and authorization scope are defined. Polling can be an initial UI transport; event transport is a later implementation choice.
