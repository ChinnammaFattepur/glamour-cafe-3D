# Database Schema Plan

This is a proposal based on the existing Mongoose models. It is not a migration and does not authorize production writes.

## Existing collections

| Collection | Existing design | Compatibility requirement |
|---|---|---|
| `menu` | UUID string ID, product details, string category reference, active/featured flags, timestamps. | Keep IDs, current product fields and active-menu API. Do not rename fields while adding operational snapshots. |
| `menu_categories` | UUID string ID, unique normalized name key, details, active flag. | Keep category ID type and name uniqueness. Preserve current references. |
| `orders` | UUID string ID; unique order number; embedded customer; PICKUP/DELIVERY; item snapshots; total; simple payment summary; status/history. | Keep existing documents valid. Retain `fulfillment`, `total`, `payment`, `items`, status values and public response behavior during migration. |
| `admin_users` | ObjectId, unique email, role, active, hidden password/session/recovery fields. Partial unique OWNER index. | Preserve role values and cookie/session-version behavior. Do not merge this collection with employee records. |
| `staff_members` | ObjectId, unique employee ID/email, job role string, shift text, employment status and one current attendance snapshot. | Keep staff directory compatible; new attendance/shift history should be additive and separate. |
| `cafe_settings` | Singleton `cafe-settings` document. | Preserve singleton ID and existing settings sections. |
| `contact_enquiries` | Contact submission and status; optional unique sparse submission ID. | Keep submissions and status values. Reservation inquiry is not a reservation record. |

## Proposed collections and fields

### Orders (additive evolution)

- Add optional `channel` (`ONLINE`, `POS`); old records read as `ONLINE` and can be backfilled without changing IDs.
- Retain `fulfillment: PICKUP | DELIVERY`; add new values only for supported new service modes (`TAKEAWAY`, `DINE_IN`). Do not convert old PICKUP documents to TAKEAWAY.
- Add optional references `customerId`, `tableId`, `reservationId`, `cashierId` and `assignedStaffId` only after their target model and authorization exist.
- Preserve item snapshots and extend them additively for SKU/name/unit price, selected modifiers, notes, tax class and recipe version when required.
- Add a server-calculated pricing block: currency, subtotal, discount lines, tax lines and grand total. Preserve `total` as a server-maintained compatibility projection until clients no longer depend on it. Never accept monetary totals from clients.
- Add `idempotencyKey` with a scoped unique index for order creation only after the retry contract is defined.
- Keep existing status and `statusHistory`. Introduce a separate kitchen ticket lifecycle rather than overloading order status.

### Payments

Use two distinct records instead of one ambiguous mutable payment record:

- `payment_attempts` tracks an intent/attempt lifecycle: UUID, order reference, amount in minor units, currency, method/provider, current state, safe provider reference, idempotency key, actor and timestamps. State transitions have append-only event history.
- `payment_ledger_entries` records finalized money events (`CASH_RECEIVED`, `CAPTURE`, `REFUND`, `CHARGEBACK`, `REVERSAL`, `CASH_ADJUSTMENT`) as immutable signed amounts with currency, order/payment reference, idempotency key, actor, reason and timestamp. Corrections are compensating entries, never edits/deletes. A refund is linked to its original capture and cannot exceed the refundable amount.

Split tender is multiple attempts/ledger entries for one order. Store provider secrets outside MongoDB; do not persist provider tokens or credentials in plaintext. Reconciliation compares ledger entries with provider statements and POS close totals.

### Tables and reservations

Concurrency note: a query-then-insert overlap check inside a transaction can still allow write skew. Materialize reservable slots and claim each slot using a unique `{ tableId, slotStart }` key in the same transaction as the reservation, or use an equivalent serialized per-table conditional lock. Define duration, buffer, timezone and slot granularity first.

- `tables`: stable ID, display label, capacity, active state, optional area and timestamps.
- `reservations`: stable ID, guest/customer reference and snapshots, party size, start/end, table reference, status, source, notes, actor and timestamps.
- `reservation_slot_claims`: table reference, UTC slot start, reservation reference and claim state. Pre-create only within the booking horizon; create/release claims transactionally with reservation state. A unique `{ tableId, slotStart }` index is the hard collision guard.
- Index reservations by time range/status/table and use the unique slot-claim strategy described above to prevent concurrent overlap.
- Link dine-in orders to a table and optionally a reservation. Keep pickup/delivery orders unlinked.

### Kitchen

Use `kitchen_tickets`/ticket items or a ticket subdocument per order, with preparation state, station, item snapshots, queued/started/ready timestamps, assigned staff and status event history. Define one ticket creation idempotency key per order before connecting KDS to checkout.

### Inventory, recipes and purchasing

- `ingredients`: name, normalized key, base unit, conversions, active state, reorder settings and optional supplier references.
- `recipes`: menu item reference, version, effective dates and ingredient lines (quantity/unit). Keep historical versions.
- `stock_movements`: ingredient, signed quantity in canonical unit, movement type (`RECEIPT`, `CONSUMPTION`, `WASTAGE`, `ADJUSTMENT`, `REVERSAL`), source, actor, reason and timestamp. Do not mutate old movements.
- `suppliers`: contact/terms/status.
- `purchase_orders`: supplier, lines, expected/received quantities, costs, status and actor history. Receiving appends stock movements and must be idempotent.
- Current stock is an aggregation/projection from movements; a cached balance may be added later with reconciliation safeguards.

For safe deductions under concurrency, add `inventory_balances` as a transactionally maintained projection keyed by ingredient and location. Deduct with a conditional atomic update that requires available quantity to cover the request, and append the movement in the same MongoDB transaction. Use a unique movement idempotency key so retries cannot consume stock twice. If transactions are unavailable, do not claim strict atomic stock reservation; gate the feature or use an explicitly designed recovery workflow.

### POS sessions and expenses

- `pos_sessions`: UUID, register/device ID, cashier reference, opening float, opening/closing timestamps and actors, expected cash, counted cash, variance, status and reasoned cash movements. Permit at most one OPEN session per register with a partial unique index. Orders and payment ledger entries reference the session. Closing is an optimistic, idempotent transition; record variance as a separate cash adjustment, not an overwritten balance.
- `expenses`: UUID, category, amount in minor units, currency, tax metadata, supplier/reference where applicable, receipt metadata, occurred/recorded dates, status, creator, approver and reason. Approval creates an immutable financial ledger/journal entry; edits after posting require reversal and replacement. Define approval thresholds and receipt retention before launch.
- `chart_of_accounts`: unique account code, name, type, active state and effective dates.
- `journal_entries` and `journal_lines`: source type/ID, posting date, currency, actor, memo, idempotency key, and immutable lines with account reference plus debit/credit minor amounts. A posting has at least two lines and debits equal credits per currency; correction is a reversing entry. Orders, payment entries, expense approvals, supplier bills and POS variance post through an explicit accounting service.
- Define accounting period close, tax treatment, receipt retention, approval thresholds, and whether account balances are computed or safely cached before launch. Orders and expense documents alone do not provide double-entry accounting.

### Customers, loyalty, shifts, promotions and audit

- `customers`: normalized contact identity, consent/preferences and timestamps; avoid creating duplicate customers from guest order submissions without a matching policy.
- `loyalty_accounts` and `loyalty_transactions`: append-oriented earn/redeem/adjustment entries with order reference and actor. Do not keep only a mutable points total.
- `staff_attendance`: one document per staff/date or immutable punch events, with actor and source. Replace the one-day embedded snapshot only after dual-read/dual-write migration planning.
- `staff_shifts`: scheduled and actual start/end, staff ID, role/location and approval history.
- `promotions`: eligibility, time window, limits, combinability and calculation version; persist the applied discount snapshot on orders.
- `audit_logs`: actor ID/role, action, resource type/ID, changed-field summary, reason/request ID, timestamp, and safe before/after values where policy permits. Never include passwords, tokens, secrets, or full payment credentials.

## Reference policy

Current product/category/order IDs are UUID strings; `AdminUser` and `StaffMember` use Mongo ObjectIds. Use UUID string IDs for new cafe-domain records unless they reference an existing ObjectId model. Keep these types explicit in new references: `orders.items[].productId`, `categoryId`, `tableId`, `reservationId`, `customerId` and payment order IDs are strings under the UUID convention; staff/cashier/admin IDs are ObjectIds in MongoDB and serialized as strings at the API boundary. Do not use implicit Mongoose population as a substitute for authorization. Since MongoDB has no foreign keys, check references during writes, restrict deletes or soft-deactivate referenced entities, and never cascade-delete financial history.

## Index plan (validate against real data before deployment)

- Existing: unique order number; unique admin email; partial unique OWNER role; unique menu category `nameKey`; unique staff employee ID/email; staff status/role/createdAt.
- Orders: `{ createdAt: -1 }`, `{ status: 1, createdAt: -1 }`, `{ fulfillment: 1, createdAt: -1 }`, `{ 'payment.status': 1, createdAt: -1 }`, and `{ channel: 1, createdAt: -1 }`; compound filters should match actual query patterns. Add a unique scoped idempotency key after defining principal scope; store request hash and result reference so identical retries replay, and same-key/different-body requests return conflict.
- Payments: `{ orderId: 1, occurredAt: 1 }`; unique `{ principalScope: 1, idempotencyKey: 1 }` for payment commands; unique provider event/reference where provider semantics permit.
- Inventory: `{ ingredientId: 1, locationId: 1, occurredAt: 1 }`, `{ sourceType: 1, sourceId: 1 }`; unique source/line/movement or dedicated idempotency key; `inventory_balances` unique `{ ingredientId: 1, locationId: 1 }`.
- POS sessions: unique partial `{ registerId: 1 }` where status is OPEN; `{ cashierId: 1, openedAt: -1 }` for history.
- Expenses: `{ status: 1, occurredAt: -1 }`, `{ supplierId: 1, occurredAt: -1 }` where used, and a source/idempotency key for posted ledger entries.
- Accounting: unique chart-of-accounts code; unique journal-posting idempotency key; `{ sourceType: 1, sourceId: 1 }`, `{ postedAt: 1 }`, `{ accountId: 1, postedAt: 1 }` for journal queries.
- Reservations: unique `{ tableId: 1, slotStart: 1 }` in the slot-claim collection, plus `{ status: 1, startAt: 1 }` for reservation lists.
- Recipes: unique `{ menuItemId: 1, version: 1 }`; active/effective lookup index. Loyalty transactions: unique event/idempotency key and `{ customerId: 1, occurredAt: 1 }`.
- Audit: `{ resourceType: 1, resourceId: 1, occurredAt: -1 }` and `{ actorId: 1, occurredAt: -1 }`; define retention and access policy first.
- Do not add a unique normalized menu-name index until duplicate existing names are audited and a business rule for variants is approved.

## Data invariants

1. An order line price and name are server-owned snapshots at order acceptance.
2. `total` equals the server-calculated grand total. Compatibility fields are projections from one calculation, not independently accepted values.
3. Payment events sum and reconcile according to an explicit payment state machine; refunds cannot exceed captured/paid amounts.
4. Stock movement reversals are new movements. Historical movements and recipe versions are not rewritten.
5. A reservation cannot be assigned to overlapping active reservations for the same table.
6. Every privileged write has an authenticated actor and is audit-recorded.
7. Existing category/product/order IDs and references remain UUID strings. References to current `StaffMember` or `AdminUser` documents use Mongo ObjectIds internally and strings only at the API boundary; do not change either convention without a separately approved migration.
8. Store money as integer minor units (paise for INR) with a currency snapshot and defined rounding. Existing rupee-valued Number fields remain compatibility projections during rollout and require reviewed conversion, bounded safe-integer checks and parity tests.
9. Current checkout formats INR while `CafeSettings` accepts INR/USD/EUR/GBP. Treat the setting as UI configuration, not proof of multi-currency support. Keep INR as the supported operational currency until menu pricing, order APIs, admin displays, taxes, payments and reports all use a consistent currency snapshot and minor-unit policy; then validate each enabled currency end to end.
10. Stock cannot go below policy limits; movement and balance changes are atomic/idempotent. Reservation slot claims are unique so concurrent requests cannot book the same table interval.
11. POS close variance, expenses, payments and refunds are traceable financial events with actor, source and reason. Posted entries are corrected only by reversal/adjustment entries.
12. Every posted journal entry balances debits and credits per currency; ledger lines and source references are immutable after posting.
