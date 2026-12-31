# Glamour Cafe Remaining Work — Phase 4 Checkpoint

Date/time: 2026-12-30 15:35 UTC
Status: **PASS — static review complete; runtime controls BLOCKED on hosting details**

## Read-only findings

- No application-level order/contact throttler was found. `publicOrders.js` and `contact.js` expose public POST routes. No recognized Docker, reverse-proxy, CDN, or hosting config was found at the workspace root or client/server roots; hosting/provider controls cannot be verified.
- Admin login limiter is per-process in-memory, with 5 failures per 15 minutes and a 10,000-key cap. `req.ip` is used; the server does not configure Express `trust proxy`. Do not trust forwarded client IPs until the actual trusted proxy topology is known.
- General API error handling calls `log(error)` (default `console.error`) for unexpected errors. Known menu/login Atlas code-8000 paths log sanitized route/operation and code, but generic failures may include database-driver details in server logs.
- Static controls found: signed short-lived admin token validation; active-user/session-version check; role middleware; origin plus `X-Glamour-Admin` check on admin writes; JSON body limit 32 KB; exact configured CORS origin list; HttpOnly, SameSite=Strict cookie, Secure when `NODE_ENV=production`; public client config uses `VITE_API_URL` only.
- HTTPS enforcement and HSTS are not established by application code; hosting must terminate HTTPS and define trusted proxy behavior. No payment webhook/signature integration was found. These are code-review findings, not runtime verification.

## Severity and minimal recommendations (no changes made)

- **Medium — public endpoint abuse:** add an owner-approved route-specific rate-control layer at a configured trusted edge or application gateway for order/contact POSTs. Select limits from expected traffic; return 429 with `Retry-After`; preserve order idempotency and legitimate retries. Do not use arbitrary forwarded IP values.
- **Low — scaled login throttling:** retain current limiter; if hosting is multi-instance, use a shared edge/store only after topology and dependency approval.
- **Low — error log exposure:** replace raw unexpected-error logging only after owner approval with structured, redacted fields (correlation ID, route, safe error class/code); never log request bodies or connection details.
- **Informational — runtime:** validate production CORS, HTTPS, cookie, proxy, and limiter behavior after host/domains are known.
- **Payment capability gate:** no gateway-backed charge/webhook verification is established; describe only currently tested manual/recorded workflows as supported.

## Commands/results

- Read-only `rg` inspection of route, limiter, CSRF, and error-handler code: completed. No tests or runtime deployment checks were run.
- Read-only config filename check at workspace/client/server roots: exit 0; no matching hosting/proxy configuration files found.

## Files changed

- Added this checkpoint only. No source/configuration files changed.

## Exact next phase

**Phase 5 — Live MongoDB integration. BLOCKED** until an authorized Atlas administrator confirms TEST access, transaction support, required indexes, and the TEST-only connection. Do not run the integration command. Save the blocked checkpoint, then proceed to Phase 6 only if its independent prerequisites can be met.
