# Glamour Cafe Deployment Prerequisites

This checklist records the configuration expected by the current application. It does not provision accounts, change database permissions, or perform deployment.

## Environment configuration

Configure these values in the server runtime environment. Keep credentials in the deployment platform's secret store.

| Variable | Requirement |
| --- | --- |
| `MONGODB_URI` | Required by the normal server. Use the approved production cluster URI. The server explicitly selects the `glamour_cafe` database. |
| `ADMIN_JWT_SECRET` | Required for admin sign-in. Set a randomly generated secret of at least 32 bytes. Do not reuse the TEST secret. |
| `CLIENT_ORIGIN` | Set to the exact HTTPS production frontend origin, without a path. Keep the production allowlist to the confirmed frontend origin. |
| `NODE_ENV` | Set to `production`; this sets the admin cookie `Secure` attribute. |
| `PORT` | Optional; defaults to `5000`. |
| `BUSINESS_TIMEZONE` | Optional; defaults to `Asia/Kolkata`. Set the cafe's intended reporting timezone. |

`MONGO_URI` is a legacy fallback when `MONGODB_URI` is absent. Prefer `MONGODB_URI`.

Use a production database principal scoped to `glamour_cafe` and grant only the database actions the deployed application needs. Do not use a cluster/project administrator or the TEST user for application runtime. Have the database owner verify the runtime's collection, index, and transaction requirements against the production schema; do not broaden production access to address the separate TEST authorization issue.

For the client build, set `VITE_API_URL` to the production API base ending in `/api` (or `/api` when a same-origin reverse proxy handles that path). Vite embeds this public value during the build; it must not contain credentials or secrets. The checked-in client example points to localhost and is not a production value.

Do not set `POS_TEST_SERVER`, `POS_TEST_PORT`, or `MONGO_TEST_URI` in the production server environment or production package. TEST mode deliberately selects `glamour_cafe_test` and port `5001`; the normal server selects `glamour_cafe` and reads `MONGODB_URI` (or the legacy fallback). Keep real server credentials in the host's secret store. Never put secrets in `VITE_*` variables, which are embedded in public client assets.

## Deployment shape

1. Install from the committed lockfiles with `npm ci` in `server` and `client`.
2. Build the client with the production `VITE_API_URL` already configured.
3. Serve `client/dist` from the production static host or CDN.
4. Run the API with `npm start` in `server` and route `/api` to it.
5. Require HTTPS for all public frontend and API traffic. Use a same-site frontend/API or a same-origin reverse proxy where possible. Admin sessions use an HttpOnly, SameSite=Strict, Secure-in-production cookie scoped to `/api/admin`; cross-site frontend/API deployments can prevent that cookie from being sent. Provider and domain are not selected in this project record.
6. Confirm an authorized OWNER account is provisioned through the approved account process before opening admin access. The application does not create an owner during normal startup.
7. Have the database owner review required indexes and any deployment migrations against the production schema before rollout. No production migration was run as part of this work.

`npm run preview` is a local build check, not a production web server.

## Release and rollback

Keep the approved release archive and the currently deployed frontend/backend artifacts until the new release has passed its read-only health and public-route smoke checks. Record which frontend build and backend release are paired. If the new release fails, restore the previous frontend and backend artifacts as a pair using the selected host's documented release mechanism, restart the backend, and repeat the health and read-only smoke checks. Do not roll back database data or schema without an approved, verified backup and a database-owner plan. This work performed no production migration. Hosting-provider-specific commands remain unknown until the provider is confirmed.

## Current security controls

- CORS allows only origins listed in `CLIENT_ORIGIN`, enables credentials, and does not use a wildcard origin.
- Admin cookies are HttpOnly, SameSite=Strict, scoped to `/api/admin`, and Secure when `NODE_ENV=production`.
- Admin write requests require an allowed `Origin` and the `X-Glamour-Admin` request marker.
- Admin sessions use short-lived signed tokens and validate the active user's session version on requests.
- Public order creation is limited in process memory to 30 attempts per Express-resolved IP per 15 minutes by default. `PUBLIC_ORDER_RATE_LIMIT_MAX` and `PUBLIC_ORDER_RATE_LIMIT_WINDOW_MS` allow positive-integer tuning. Contact submissions have a separate in-process limit of five attempts per IP per 15 minutes. Login failures have a separate in-process limit of five per IP per 15 minutes. These counters are not shared between API instances; distributed protection is not implemented or verified. A multi-instance deployment must add an approved shared or edge limiter for order, contact, and login traffic.
- The app currently leaves Express `trust proxy` disabled, so it does not accept arbitrary forwarded-IP headers as the client address. Behind a proxy, keep that default unless the real proxy chain is verified. If `trust proxy` is later enabled, trust only the specific known proxy addresses/hops, and require the proxy to remove client-supplied forwarding headers before setting its own. Do not set blanket trust for an unknown chain. With the current setting, use edge limits for per-client enforcement behind a shared proxy; otherwise requests can share the proxy's socket IP at the app limiter.
- Monitor order/contact/login response rates, HTTP 429 counts, validation failures, and upstream edge-limit events using host access metrics that do not record credentials or unnecessary request bodies. Define an owner/operator response for sustained spikes: investigate source and route patterns, apply verified edge controls, and tune limits from observed traffic. No traffic threshold or provider-specific alert is assumed here.
- The server sets `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options`, and limits JSON request bodies to 32 KB. No application Content Security Policy is configured; any host-level CSP must account for the inline scripts in the embedded static homepage.
- `.env` files are ignored by the repository `.gitignore`; keep real environment files and secrets out of source control and frontend build variables.

## Health checks and release acceptance

`/api/health` reports the Mongoose connection state: HTTP 200 when the connection is open and HTTP 503 otherwise. It is not a query-level authorization, index, transaction, or full-service readiness check. A 200 must not be treated as proof that every database operation is authorized. Use the authorized release smoke checks for the required read paths after access is established.

Before production traffic, verify the exact `CLIENT_ORIGIN`, HTTPS delivery, production cookie attributes, the selected `glamour_cafe` database, database-scoped runtime principal, and the selected proxy/edge behavior. Provider, production domain, and proxy topology remain unknown until confirmed by the project owner.

## Current release blockers

- TEST Atlas evidence: `glamour_cafe_test_user` authenticates to `admin`; the URI path and application-selected database are both `glamour_cafe_test`. `connectionStatus` and read-only `usersInfo` both report `readWrite` on all collections in `glamour_cafe_test`, including `listCollections` and `find`. The selected-TEST-database `listCollections` operation fails with code 8000, `AtlasError`: `user is not allowed to do action [listCollections] on [glamour_cafe_test.]`. A read-only `find` on `glamour_cafe_test.menu` fails with code 8000, `AtlasError`: `user is not allowed to do action [find] on [glamour_cafe_test.menu]`. An earlier cluster-admin-scoped `listCollections` check also failed on `[admin.]`. No credentials, users, permissions, or records were changed. The discrepancy remains an Atlas-side authorization blocker; these client-visible results do not explain why the server rejects actions its reported role grants.
- Authenticated admin workflows and live inventory/report values remain unverified.
- React hydration error #418 is reproducible in the embedded Next static page at `client/public/original-home.html` (loaded by the homepage iframe). In a fresh Chrome context, it occurred with the normal file and with a temporary copy where all post-Flight inline scripts were disabled. Those later scripts are not the cause. The outer Vite client uses `createRoot`; the mismatch is in the embedded Next hydration path. The specific server/client markup difference remains unresolved; no rendering change was made.

  Console stack captured in Chrome:

  ```text
  Error: Minified React error #418; visit https://react.dev/errors/418?args[]=HTML&args[]= for the full message
      at rX (/_next/static/chunks/1upe53-127sm4.js:1:47214)
      at iu (/_next/static/chunks/1upe53-127sm4.js:1:98255)
      at sd (/_next/static/chunks/1upe53-127sm4.js:1:138945)
      at /_next/static/chunks/1upe53-127sm4.js:1:133831
      at se (/_next/static/chunks/1upe53-127sm4.js:1:133932)
      at s$ (/_next/static/chunks/1upe53-127sm4.js:1:160496)
      at MessagePort.O (/_next/static/chunks/1upe53-127sm4.js:1:8661)
  ```
- Historical production build passed with the existing large-chunk warning. The final report records the latest available automated suite counts; this document does not restate earlier counts.

