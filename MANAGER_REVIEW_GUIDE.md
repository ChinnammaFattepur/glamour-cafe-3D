# Glamour Cafe Manager Review Guide

## Review scope

Glamour Cafe is an existing MERN application with a public website and admin workflows for menu/categories, POS, orders, manual payments, inventory/recipes, Kitchen Display, and reports. Manual cafe cash/card and staff-recorded payment scope is retained; no online payment provider is part of this review.

This guide supports an internal review of the project, code, and existing evidence. A live authenticated demonstration is currently blocked because Docker is unavailable, Atlas TEST access is unresolved, and no verified authorized TEST admin account is available.

## Startup commands

Do not start the normal server for this TEST demonstration: its normal mode selects `glamour_cafe` and reads `MONGODB_URI` or `MONGO_URI`.

An isolated Docker TEST database was not created: the Docker CLI is unavailable, so daemon status and container/volume/port conflicts could not be checked. No container configuration or credentials were created. Do not install Docker or change system services as part of this handoff. Do not inspect, stop, connect to, or use the unidentified existing local MongoDB service.

Start the TEST server only after Docker is available, a dedicated authenticated TEST database is provisioned, and the owner approves the isolated setup. Supply `MONGO_TEST_URI` as a process-level override. Do not use the current Atlas TEST setting while its authorization/connectivity blocker remains unresolved. Do not edit or overwrite `.env`.

`server/src/testServer.js` loads the existing `server/.env` unless a process-level `MONGO_TEST_URI` override is supplied. The current configured Atlas target is blocked, so do not run the command below until the isolated TEST database is provisioned and an approved local TEST URI is supplied for that process.

From `server/`, after that prerequisite is met:

```powershell
node src/testServer.js
```

The TEST server validates the URI database path as `glamour_cafe_test` and listens on port `5001`.

In a separate terminal, from `client/`:

```powershell
npm run dev -- --mode pos-test
```

Vite normally serves on port `5173` and proxies `/api` to the TEST server on port `5001` in `pos-test` mode. Open `http://localhost:5173` only after the TEST server is confirmed healthy. `/api/health` reports Mongoose connection state; it does not prove all database actions are authorized.

Required environment variable names, when an approved TEST environment is available: `MONGO_TEST_URI` and `ADMIN_JWT_SECRET`. Never print their values or place them in screenshots or review notes. No authorized TEST admin credentials are currently available in the evidence.

After the database is available, the existing safe admin provisioner can be run from `server/` with `node scripts/bootstrap-test-admin.js`, using the same process-level TEST URI. It validates database identity, prompts interactively for the account name, reads the password without echoing it, requires confirmation, hashes it through existing password code, and refuses to overwrite an existing TEST admin/OWNER. The owner must retain the resulting password in an approved password manager; do not put it in this guide or `.env`.

## Manager demonstration sequence

The following live workflows are **BLOCKED** until the TEST database and authorized account prerequisites are met. Do not present offline unit tests as completed browser workflows.

| Workflow | Current result | Review note |
| --- | --- | --- |
| Admin login, dashboard, protected routes, logout | BLOCKED | Requires genuine TEST app connectivity and authorized account. |
| Menu, products, categories, availability | BLOCKED | Live menu reads are affected by the documented Atlas denial. |
| POS billing and order creation | BLOCKED | Historical POS integration evidence exists, but later Atlas failures prevent current acceptance. |
| Order management and manual payment recording | BLOCKED | Backend test evidence exists; current authenticated browser workflow is unverified. |
| Inventory and recipe stock behavior | BLOCKED | Requires live TEST data and authenticated browser QA. |
| Kitchen Display and order status synchronization | BLOCKED | Offline route tests exist; live workflow is unverified. |
| Reports and exports | BLOCKED | Live persisted report data is unverified. |

Once access is verified, demonstrate: login and dashboard; menu/category management; POS product selection, totals, order creation, and supported manual cash/card recording; order status/payment views; inventory and recipes; Kitchen Display updates; then reports and exports. Explain database persistence only with current integration evidence. Never use production data for this demonstration.

Expected results: login creates a real authenticated session and logout invalidates it; protected routes reject unauthenticated requests; menu changes persist and availability is reflected in ordering; POS totals are server-derived and repeated idempotency keys do not duplicate orders/payments; manual cash/card entries update the intended order and ledger; stock changes and recipe consumption create the expected movement/low-stock state; Kitchen Display transitions synchronize with order status; reports reflect the same TEST records. Verify persistence after a TEST backend restart before claiming it.

## Existing evidence

- Backend suite: 134 passed, 0 failed, 0 skipped (latest recorded run).
- Frontend suite: 32 passed, 0 failed, 0 skipped (latest recorded run).
- Focused order/contact limiter tests: 15 passed, 0 failed.
- Frontend production build passed; existing chunk-size and React Router notices remain.
- Historical POS MongoDB integration report: 4 passed on 2026-12-28. Later Atlas authorization and connection failures mean it is not current live acceptance evidence.
- Current package review candidate: `release-package-2026-12-30.zip`; existing report records the package inventory and exclusions.

## Database and known limitations

- Atlas TEST target: `glamour_cafe_test`, user `glamour_cafe_test_user`. Existing correctly scoped operations returned code 8000 / `AtlasError`; a later connection attempt timed out before commands ran. Do not repeat those diagnostics as part of manager review.
- Existing evidence notes an unidentified local MongoDB service that is not confirmed isolated. It remains off limits; do not inspect its databases or use its data for this project.
- Docker CLI is unavailable, so no new container or database was created. The unidentified local MongoDB service remains off limits. Exact setup requirement: install/enable Docker Desktop or Docker Engine and make its daemon available; then check proposed unique container/volume names and localhost port for conflicts before creating an authenticated, pinned TEST container. Owner approval is required for local TEST database and demo fixture provisioning.
- No TEST container exists to start or stop. No command should target or stop the unrelated local service.
- Production remains blocked by unresolved Atlas TEST authorization/connectivity, live integration, authenticated browser QA, and unknown hosting/domain/proxy configuration.

## OWNER authentication account management (implemented 2026-12-31)

After signing in through `/admin/login` as the existing OWNER, open **User Management** directly below **Staff Management**. The page lists only provisioned CASHIER and KITCHEN authentication accounts. OWNER can create an account, update its name/email/role, set a new password, and activate or deactivate it. Updates revoke the managed account's current sessions. The existing OWNER and legacy OWNER/MANAGER/STAFF accounts are not available for editing through this interface. Passwords use the existing hash function and are never returned by the API.

The User Management GET route is read-only. Account creation and updates are POST/PATCH writes and are blocked while `MANAGER_REVIEW_READ_ONLY=true`; disable the mode only for an explicitly authorized write-testing window. No cashier or kitchen account has been created as part of this implementation. These endpoints were verified with mocked account models, not against live MongoDB.

Cashier POS payment capture currently records cash only; no card-capture path is implemented. Kitchen accounts see the sanitized active queue because the current order model has no per-user assignment field. Do not claim individual kitchen assignment or card capture during a manual demo.

## Existing populated Atlas database review — 2026-12-31

The owner-requested target for this review is the existing `glamour_cafe` database. A credential-redacted in-memory inspection selected the legacy `MONGO_URI` fallback (no non-empty `MONGODB_URI` was selected); the URI uses a valid MongoDB protocol, its database path is `glamour_cafe`, and it has no explicit `authSource` option. Application source selects `glamour_cafe` explicitly in normal mode. No URI value, host, username, or credential is recorded here.

One Mongoose connection attempt to that configured URI, explicitly selecting `glamour_cafe` with `autoIndex:false` and `autoCreate:false`, ended with `ETIMEOUT` before any database command. It was not retried. Production database authorization and all collection reads remain unverified. Atlas Data Explorer screenshots are owner-context evidence, not proof that the application principal can read.

The model source explicitly maps `AdminUser` to `admin_users`, `MenuItem` to `menu`, `MenuCategory` to `menu_categories`, `Order` to `orders`, `CashierSession` to `pos_cashier_sessions`, and inventory/payment/staff models to their named project collections. These static names align with the collection names in the supplied Data Explorer evidence; actual document and index compatibility was not verified.

Do not use `node src/testServer.js` for this database: it hard-selects `glamour_cafe_test` and reads `MONGO_TEST_URI`. Do not start the normal application against populated `glamour_cafe` for a read-only review: its connection call does not disable Mongoose automatic index or collection creation, and normal HTTP routes include write workflows. No read-only application server mode is established. The frontend was not started because its live API behavior could not be verified safely.

The admin collection was read through the configured Mongoose connection; one account exists. No identifying account fields were displayed and no login was attempted. Creating orders, payments, inventory movements, recipe deductions, menu edits, kitchen status changes, or admin accounts remains unauthorized and untested.

### New read-only database evidence

- Outside-sandbox SRV resolution returned three Atlas targets; each target resolved and accepted TCP `27017` and TLS. A Mongoose connection using the configured URI succeeded for `glamour_cafe`. The earlier sandbox DNS/Mongoose `ETIMEOUT` reflects sandbox network restrictions; no application code correction was needed.
- `connectionStatus` reported one authenticated principal with role `readWriteAnyDatabase` on `admin`, broader than least privilege. No identity was printed and no role was changed. Do not expose this principal to an interactive manager demo until the owner provides an approved least-privilege review credential or a read-only app mode.
- Read-only `listCollections`, model-backed counts, projected sample reads, and `listIndexes` succeeded with Mongoose `autoIndex:false` and `autoCreate:false`. Counts: admin users 1; contact enquiries 3; menu 16; menu categories 3; orders 9; cashier sessions 3. Inventory items/movements/recipes, payment ledger, staff, settings, and notifications were empty. No document values were displayed.
- An additional `menus` collection exists but is not the collection mapped by `MenuItem` (`menu`). Do not merge or alter either collection without owner review.
- Missing observed model/migration index expectations include the inventory item/movement/recipe indexes, `orders_pos_created_at`, `pos_cashier_sessions_history`, and the three `pos_payment_*` indexes. Do not apply migrations under this read-only approval.

## Safe manager-review application mode

The application supports an explicit HTTP write block for review against the existing `glamour_cafe` database. It does not change database records or credentials. Startup keeps the existing URI precedence (`MONGODB_URI`, then `MONGO_URI`), explicitly selects `glamour_cafe`, and disables Mongoose automatic index and collection creation while this mode is enabled. `POS_TEST_SERVER=1` is rejected in this mode so review cannot select `glamour_cafe_test`.

From PowerShell, in the backend directory, enable the mode for the current shell and start the normal backend:

```powershell
$env:MANAGER_REVIEW_READ_ONLY = 'true'
npm start
```

Use the project's already configured `MONGODB_URI` or `MONGO_URI`; do not copy credentials into commands or documentation. Authenticate with a real existing admin account. CSRF, origin checks, session validation, and RBAC remain active. GET, HEAD, and OPTIONS requests continue through normal route authentication and authorization. Every other POST, PUT, PATCH, or DELETE request receives HTTP 403 with code `MANAGER_REVIEW_READ_ONLY`, across public and admin route groups. The exact authenticated login POST is the sole method exception: it still verifies the real account and CSRF/origin, but does not persist `lastLoginAt`. Logout is blocked because its existing behavior changes the persistent session version. Close the browser session and let its configured expiration take effect, or use normal logout after disabling review mode.

Disable the mode for the current PowerShell shell with:

```powershell
$env:MANAGER_REVIEW_READ_ONLY = 'false'
```

Restart the backend after either change. Closing the shell also removes this process-scoped setting. When the flag is absent or any value other than `true` (case-insensitive), existing normal write behavior is retained. This application guard is per process; do not treat it as database least-privilege enforcement or as a substitute for restricting network access to the review process.

Protected route groups include public orders and contact; admin orders and sales; POS and payment/cashier operations; kitchen; inventory and recipes; product/menu/category management; staff/admin management and other admin features; admin contact; notifications; and any future or currently unlisted route. The guard runs before every API route mount, so method-based write endpoints are covered centrally. No route group was left unprotected. GET/HEAD/OPTIONS are allowed as requested; their handlers must remain read-only.
- Historical note (superseded by the read-only mode documented below): the existing app HTTP server was not started because its normal path did not disable automatic index/collection creation and exposed writes. `node src/testServer.js` targets the separate TEST database.
