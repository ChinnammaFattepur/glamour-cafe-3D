# Glamour Cafe Project Architecture Audit

**Reviewed:** 2026-12-29  
**Scope:** source-code and database-independent test audit. No production database was connected or modified.

## Executive summary

This is an existing React/Vite customer application and Express/Mongoose API, not a greenfield application. The backend already persists the customer menu, categories, online pickup/delivery orders, administrator accounts, staff directory, cafe settings, and contact enquiries. Admin access uses an HttpOnly cookie containing a short-lived signed token, with server-side session-version checks, role middleware, and an Origin plus custom-header check for state-changing admin requests.

The project has working POS order/session endpoints, ingredient inventory and recipe administration alongside its online ordering system. POS checkout and order creation use active menu records and server-calculated prices; cashier sessions require a guarded partial unique index. Inventory supports item management, opening stock, audited stock adjustments and movement history. Recipes are versioned, but recipe consumption is not connected to order creation. There is no kitchen ticket/KDS workflow, table service/reservation system, supplier purchasing, customer account/loyalty model, split-tender settlement, expense/accounting module, promotions system, or general audit log. Independent customer-profile and conversion analytics are unavailable; the current reports endpoint also marks inventory analytics unavailable despite the implemented inventory collections.

The original Phase 2 audit made no code or database-schema changes. This document was updated after the Phase 3 implementation to reflect existing POS, inventory, recipe, payment-ledger and role-privacy behavior. No database was accessed or changed during that update.

## Repository structure and implementation style

- There is no root `package.json`; frontend and backend have independent package manifests and scripts.
- `client/src/main.jsx` wires React Router pages. The customer homepage is rendered by `OriginalHomepage.jsx` using the protected `client/public/original-home.html` document and `client/src/styles/original-home.css`.
- `server/src/index.js` is the Express composition root. Route handlers contain request validation and persistence logic directly; there are no separate controller/service/repository layers.
- Mongoose models are in `server/src/models`. Routes are in `server/src/routes`; admin auth helpers and middleware are in `server/src/auth` and `server/src/middleware`.
- The admin frontend has separate fetch wrappers in `client/src/services`. They send `credentials: 'include'`; writes include `X-Glamour-Admin: 1`.
- Existing tests use Node's built-in test runner and inject or stub models. They do not require a connection to the configured application database.

## Current module inventory

| Module | Classification | Evidence and boundary |
|---|---|---|
| Customer website and ordering | **IMPLEMENTED** | Customer home, order and contact routes exist. Online checkout creates pickup or delivery orders from active menu records. See `client/src/pages/OriginalHomepage.jsx`, `OrderPage.jsx`, `server/src/index.js`. |
| Menu and categories | **IMPLEMENTED** | Authenticated admin CRUD and public active-menu/product endpoints. No product uniqueness rule by normalized name is present. |
| Admin authentication | **IMPLEMENTED** | Login, session and logout endpoints; scrypt password hashes; signed HttpOnly cookie; active-user and session-version checks. |
| RBAC | **PARTIALLY IMPLEMENTED** | OWNER/MANAGER/STAFF guards exist, but permissions are role checks embedded in routes rather than a named permission registry. |
| Order operations | **PARTIALLY IMPLEMENTED** | Online pickup/delivery and POS orders use stored item snapshots. Orders include a channel and POS cashier/session references; admin status/payment transitions exist. There is no table service, kitchen ticket, or recipe-consumption connection. |
| POS counter orders | **PARTIALLY IMPLEMENTED** | Authenticated menu search, server-priced checkout, idempotent POS order creation, cashier sessions and session close summaries are implemented. Payment capture/settlement is not enabled; do not treat order creation as a captured payment. |
| Payments | **PARTIALLY IMPLEMENTED** | Online order DUE/PAID/REFUNDED transitions and an append-only POS payment-ledger model/read API exist. POS capture/refund posting, split tender, provider processing and reconciliation workflows are not enabled. |
| Staff directory | **IMPLEMENTED** | Staff CRUD, status, roles as job-title strings, and one attendance status/date per staff document. Staff records are not admin login accounts. |
| Attendance history and shifts | **PARTIALLY IMPLEMENTED** | The current staff schema stores only one attendance snapshot and a free-text shift. It cannot provide a durable attendance or shift history. |
| Cafe settings | **IMPLEMENTED** | General, branding, hours, and social link sections persist in a singleton `cafe_settings` document. |
| Reports and analytics | **PARTIALLY IMPLEMENTED** | Order totals, trends, category/product sales and order rows are database-backed. Independent customer-profile and conversion metrics are unavailable. The report API currently returns inventory as unavailable even though inventory collections and routes exist. |
| Dashboard overview | **IMPLEMENTED / PARTIALLY IMPLEMENTED** | Main overview data and inventory counts come from APIs and expose unavailable/error states. Customer profile totals are not backed by a dedicated customer model; the separate inventory report's unavailable response does not reflect the implemented inventory module. |
| Contact enquiries | **IMPLEMENTED** | Public submission, duplicate submission ID handling, manager-level listing and status update. `Reservation` is an enquiry type, not a reservation system. |
| Table/dine-in service and reservations | **NOT IMPLEMENTED** | No table/reservation model or table service endpoints. |
| Kitchen Display System | **NOT IMPLEMENTED** | Order states include PREPARING and READY, but there is no kitchen queue/display domain or ticket lifecycle. |
| Ingredient inventory | **IMPLEMENTED** | Inventory items expose base units, current/minimum quantities and status. Manager/owner creation records opening stock; adjustments are validated, transactional, idempotent and produce immutable movement records. No stock is automatically deducted when an order is created. |
| Inventory movements | **IMPLEMENTED** | Opening stock and manual IN/OUT/SET adjustments create movement history with actor, reason, delta and resulting balance. Supplier receiving, wastage-specific workflows and order-linked consumption are not implemented. |
| Recipes/BOM | **PARTIALLY IMPLEMENTED** | Active menu products can have versioned recipes referencing active inventory items. Recipe updates are version-checked. Orders do not snapshot or consume a recipe version; there is no automated stock deduction. |
| Suppliers and purchasing | **NOT IMPLEMENTED** | No supplier or purchase order/receiving model or API. |
| Customer CRM and loyalty | **NOT IMPLEMENTED** | No customer account/profile/loyalty collection; order customer fields are embedded snapshots. |
| Promotions and offers | **NOT IMPLEMENTED** | No promotion model or checkout discount policy. |
| Expenses/accounting | **NOT IMPLEMENTED** | No expense, journal, settlement or accounting ledger. |
| General administrative audit log | **NOT IMPLEMENTED** | Order status history is persisted, but other admin writes have no shared audit event collection. |

## Existing persistence model

| Collection/model | Current important fields |
|---|---|
| `menu` / `MenuItem` | UUID string `_id`; name, description, price, image/gallery, optional string `categoryId`, `isFeatured`, `isActive`; timestamps. |
| `menu_categories` / `MenuCategory` | UUID string `_id`; name, unique `nameKey`, description, image, `isActive`; timestamps. |
| `orders` / `Order` | UUID string `_id`; unique indexed `orderNumber`; embedded customer name/phone; fulfillment (online pickup/delivery and POS takeaway/dine-in); optional address/table reference; item snapshots (`productId`, name, unitPrice, quantity); total and minor-unit pricing; embedded payment method/status; channel and POS cashier/session/idempotency fields; hidden-by-default status history; timestamps. Legacy online records remain valid. |
| `admin_users` / `AdminUser` | Mongo ObjectId; unique email; hidden password hash, role, active flag, last login, hidden session version and recovery-use timestamp; unique partial index permits one OWNER. |
| `staff_members` / `StaffMember` | Mongo ObjectId; unique employee ID and email; contact/job/shift/status/join date; one attendance snapshot; timestamps. |
| `cafe_settings` / `CafeSettings` | Singleton string ID `cafe-settings`; general, branding, opening hours and social links. |
| `contact_enquiries` / `ContactEnquiry` | Mongo ObjectId; contact fields, inquiry type/status, optional sparse unique submission ID; timestamps. |
| `pos_cashier_sessions` / `CashierSession` | String ID; cashier, opening/closing cash and ledger-derived close totals. Opening is disabled unless the guarded partial unique open-session index is present. |
| `payment_ledger_entries` / `PaymentLedgerEntry` | String ID; order/session/cashier references, event kind, method, amount in minor units, idempotency key and optional provider reference. There is no payment-capture API enabled by this model alone. |
| `inventory_items` / `InventoryItem` | Inventory identity, category/base unit, on-hand/minimum quantities and active state. |
| `inventory_movements` / `InventoryMovement` | Immutable stock deltas, balances, reason, actor, reference and idempotency metadata. |
| `inventory_recipes` / `InventoryRecipe` | Menu-product recipe version and inventory-item quantity lines. Consumption snapshots are not yet written to orders. |

There are no explicit Mongoose relationships for order items; `productId` and `categoryId` are string references. Order item names and unit prices are snapshots, which preserves the historical item display and amount when a menu item changes. Reports currently join the current menu/category data for category attribution, so historical category attribution can change or become unavailable after a menu change/deletion.

## Security and data-integrity observations

- Admin cookies are HttpOnly, SameSite Strict, path-scoped to `/api/admin`, and Secure in production. Tokens have a 15-minute expiry and include issuer, audience, subject, role and session version. Middleware reloads the active admin and checks the session version.
- Login uses scrypt with a random salt, a generic failure message, and a process-local IP failure limiter. The in-memory limiter is not shared across multiple API instances.
- `server/scripts/recover-owner.js` provides a local-terminal, one-time recovery workflow: dry-run or explicit approval, exactly one active OWNER, hidden password input, strength/confirmation checks, password hashing, session-version increment and a password-free recovery log. It is not a public route and was not run in this audit. Its database name is fixed in the script, so it must be treated as an operator-only action and must not be used for tests.
- Admin writes require both an allowed Origin and `X-Glamour-Admin: 1`, in addition to authentication/RBAC. CORS allows credentials only for configured origins.
- Express JSON bodies are capped at 32 KB. Input validation is implemented in route modules.
- There is no general audit trail for menu, staff, settings, or contact-enquiry changes. Order status/payment changes are recorded in order `statusHistory`.
- Public order lookup is by UUID order ID and omits customer and address from its response. A future customer-facing access design should use a purpose-built lookup credential or authenticated customer access before exposing more data.
- Order creation re-reads active menu items and uses database prices, which is a useful integrity boundary. Order and inventory writes are not coupled today.
- Inventory item/opening movement and stock adjustment writes use MongoDB transactions. The POS order-create and payment-ledger flows are separate; order creation is not payment capture or inventory consumption.
- The checked-in root `.env.example` was not used to reveal values. Actual environment files and credentials were not read.

## Test and build audit

- `server/package.json`: `npm test` runs `node scripts/run-unit-tests.js`; the opt-in POS Mongo integration script requires an explicit TEST URI.
- `client/package.json`: `npm run build` runs the Vite production build.
- Current database-independent backend suite: **93 passed, 0 failed**. Tests cover validation, auth/RBAC, customer access, POS, inventory transactions, order transitions, reporting helpers and route behavior using stubs/injected models.
- Frontend service suite: **11 passed, 0 failed**. It covers API error handling, headers, inventory helpers and notification polling.
- Production build: **passed**. Vite emitted React Router directive warnings and the existing >500 kB chunk-size warning.
- Admin routes for orders, staff, enquiries and reports reject invalid pages and cap page numbers at 1,000. Existing route-specific default/maximum page sizes are preserved.
- No TEST API startup or browser workflow requiring database-backed admin data was performed: the earlier TEST Atlas account cannot list collections (MongoDB code 8000). Live role/data QA requires corrected TEST database authorization; production must not be used.

## Recommended next step

Review `UNIFIED_SYSTEM_ARCHITECTURE.md`, `DATABASE_SCHEMA_PLAN.md`, and `DATABASE_MIGRATION_PLAN.md` before adding more operational workflows. POS, inventory and recipes already exist with the boundaries documented above; any further database-backed work must use an authorized isolated TEST database. No production migration or new operational module is approved by this audit document alone.
