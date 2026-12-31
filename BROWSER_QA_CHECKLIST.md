# Glamour Cafe Admin Browser QA

## TEST preflight

- If the TEST frontend is stopped, from `client` run `npm run dev -- --mode pos-test --host 127.0.0.1 --port 5173 --strictPort`.
- If the TEST backend is stopped, from `server` run `node src/testServer.js`; it requires `MONGO_TEST_URI` and validates the database path before connecting.
- [ ] Confirm `http://127.0.0.1:5001/api/health` returns HTTP 200 and database `glamour_cafe_test`.
- [ ] Confirm the TEST frontend at `http://127.0.0.1:5173/` responds.
- [ ] Confirm `http://127.0.0.1:5173/api/health` returns the same TEST health response, proving the Vite proxy targets port 5001.
- [ ] Do not use production credentials, production URLs, or production data.
- [ ] Do not attempt login until the known account/rate-limit issue is resolved. Do not create/reset an account for QA.
- [ ] Keep collection-dependent workflows blocked while Atlas collection authorization is unresolved. Do not use fake records to complete the checks.

## Login and protected routes

- [ ] At desktop, tablet, and mobile widths, inspect the login page, logo, labels, focus states, required-field feedback, and disabled blank submit button.
- [ ] Do not submit credentials while account provisioning or rate limiting is unresolved.
- [ ] After the blocker is resolved, use existing authorized OWNER, MANAGER, and STAFF accounts to verify protected-route redirects, session expiry, and logout.

## Dashboard and navigation

- [ ] Check one sidebar and one topbar; navigate to Dashboard, Orders, Menu Management, Inventory, and Reports & Analytics.
- [ ] Check database loading, unavailable, retry, empty, and populated states. Confirm unavailable data is not shown as real records.
- [ ] Verify current database-backed dashboard metrics remain unchanged and inventory totals come from the inventory API.

## Orders, receipts, and payments

- [ ] Check Orders listing, search, status/payment/fulfillment filters, sorting, pagination, and order detail.
- [ ] Open a receipt; verify stored item snapshots, quantities, unit prices, totals, payment details, and business information.
- [ ] For legacy orders, confirm absent tax/discount breakdowns are labeled unavailable and not inferred.
- [ ] Use print preview and confirm only the receipt content is printed.
- [ ] Check payment-history entries, references, dates, empty state, and pagination. Confirm this panel has no capture, refund, or settlement controls.

## Inventory

- [ ] Check list loading, search, category/status filters, pagination, low-stock and out-of-stock states.
- [ ] For OWNER/MANAGER, verify create/edit forms validate and successful responses refresh the list.
- [ ] For OWNER/MANAGER, verify stock adjustments require direction, whole-unit quantity, reason, and a fresh idempotency key. Confirm errors do not change displayed stock.
- [ ] Retry an adjustment after a simulated lost response and confirm the same dialog reuses its idempotency key; confirm the movement appears only once.
- [ ] Check movement history, empty/error states, and pagination.
- [ ] Check recipe list, add/edit validation, menu product selection, ingredient quantities, and permission errors.
- [ ] For STAFF, confirm item create/edit, adjustment, and recipe-write controls are absent; read-only list/history remain available.

## Responsive and browser diagnostics

- [ ] Check desktop (1440x900), tablet (768x1024), and mobile (390x844) without horizontal overflow or clipped modal controls.
- [ ] Confirm no duplicated sidebar/header, broken images, console exceptions, or unexpected theme changes.
- [ ] In Network, verify admin requests include cookies and writes include the existing admin CSRF marker; check API status codes and response messages.
- [ ] Record expected Atlas authorization failures separately from frontend defects.

## Current execution status

The TEST frontend, TEST backend health endpoint, and frontend-to-backend TEST proxy have returned HTTP 200. No login, business writes, or collection reads were attempted for this checklist run. Browser automation was unavailable in the execution environment, so visual and interactive items above remain manual QA steps.
