# API Architecture Plan

## Existing API surface

Base path is `/api`; Vite proxies `/api` to the local Express server. The browser uses `VITE_API_URL` when configured, otherwise the existing local/default base.

| Endpoint | Access | Current behavior |
|---|---|---|
| `GET /health` | Public | Reports app/database connection state and configured database name. |
| `GET /menu` | Public | Active menu records, with category labels when assigned to an active category. |
| `GET /products/featured` | Public | Featured active records, falling back to active records when there are no featured matches; accepts an optional category ID. |
| `GET /products/:id` | Public | One active product. |
| `POST /orders` | Public | Validates guest identity, PICKUP/DELIVERY, current payment-method constraints and line quantities; re-reads active menu prices; creates an order. |
| `GET /orders/:id` | Public by UUID | Returns public order details without customer name/address. |
| `POST /contact` | Public | Validates and saves an enquiry; optional submission ID supports duplicate submission handling. |
| `POST /admin/auth/login` | CSRF-origin checked | Verifies credentials and issues an HttpOnly cookie. |
| `GET /admin/auth/session` | Authenticated | Returns the current admin identity. |
| `POST /admin/auth/logout` | CSRF-origin checked | Increments session version and clears the cookie. |
| `/admin/management/menu`, `/categories` | Authenticated reads; OWNER/MANAGER writes; OWNER deletes | Menu and category CRUD. |
| `/admin/orders` | OWNER/MANAGER/STAFF reads and status writes; OWNER/MANAGER payment writes | List/detail, status transition and payment transition APIs. Cancellation is restricted in domain validation. |
| `/admin/workspace/staff`, `/settings` | Authenticated reads; OWNER/MANAGER writes; OWNER staff delete | Staff directory, current attendance snapshot and settings. |
| `/admin/reports/summary` | Authenticated | Date-bounded order-based summaries and explicit availability flags. |
| `/admin/contact` | OWNER/MANAGER | Contact enquiry list/detail/status. |

## Proposed API organization

Keep existing routes and contracts stable. Add bounded domain route groups only when their data models and permissions are approved:

```text
/api/orders                    shared order create/read commands
/api/admin/orders              existing operational order list/state updates
/api/admin/payments             payment records, reconciliation, refunds
/api/admin/pos/sessions         register open/close and cashier scope
/api/admin/tables               table state and configuration
/api/admin/reservations         reservation create/list/update/cancel
/api/admin/kitchen/tickets      queue, claim, start, ready, recall
/api/admin/inventory/ingredients
/api/admin/inventory/recipes
/api/admin/inventory/movements
/api/admin/purchasing/suppliers
/api/admin/purchasing/orders
/api/admin/customers            customer records and privacy operations
/api/admin/loyalty               loyalty ledger
/api/admin/promotions            promotion rules and lifecycle
/api/admin/audit                 permission-scoped audit queries
```

These are planning names, not existing routes. API names should be finalized with the module UI and permission contract before implementation.

## Request and response conventions

- Continue JSON request/response envelopes and current error style (`{ message }`) for existing APIs.
- Validate every body, path identifier, query filter and enum server-side. Bound pagination and search, escape user search strings, and use explicit allowlists.
- Never accept client-supplied order totals as authoritative. Price using server-side menu/price rules and return the calculation result.
- Use a request id/correlation id in server logs and audit records; do not log cookies, passwords, tokens or raw payment credentials.
- For retriable order/POS/payment commands, use an idempotency key with an explicit scope and persisted outcome. Define conflict responses and replay behavior.
- Use optimistic concurrency/version predicates for state transitions. Return `409` on stale state instead of silently overwriting concurrent work.
- Keep PII responses role-scoped. Public order lookup needs an approved access token or customer authentication before returning additional private details.
- Admin writes continue to require cookie authentication, role authorization, allowed Origin and the custom CSRF header. Do not move admin auth to localStorage bearer tokens.

## Service boundaries

The present project puts validation and persistence in route modules. During new feature work, extract a service when it owns cross-collection rules or can be reused by a second channel. Initial candidates: `orderService` (price snapshots and transition rules), `paymentService` (ledger/reconciliation), `inventoryService` (stock movements/recipe consumption), and `reservationService` (overlap checks). A service should receive repositories/models as dependencies where needed for isolated tests; routes should not duplicate business rules.

## Versioning and compatibility

Do not change current response keys or remove PICKUP/DELIVERY. Add fields as optional, dual-read old and new representations, and only remove legacy fields after usage is measured and client migrations are complete. Use a versioned API only when a contract cannot evolve additively; do not create `/v2` preemptively.
