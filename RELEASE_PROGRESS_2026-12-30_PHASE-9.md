# Glamour Cafe Remaining Work — Phase 9 Checkpoint

Date: 2026-12-30
Status: **PASS — provider-neutral plan prepared; host-specific verification BLOCKED**

## Verified project configuration

- `client/package.json`: `npm run build` runs Vite; output is `client/dist` (previous build evidence).
- `server/package.json`: `npm start` runs `node src/index.js`.
- Installed Mongoose 9.13.6 requires Node >=20.19.0; previously observed runtime was Node v24.19.0. No package `engines` field is declared.
- `/api/health` returns 200 only when Mongoose is connected and 503 otherwise. This is static code verification, not a live health check.
- Server database selection defaults to `glamour_cafe`; POS test mode selects `glamour_cafe_test`. Production must not set POS test mode or `MONGO_TEST_URI`.

## Provider-neutral checklist

- Frontend: build in `client/`; publish `client/dist` after the QA diagnostic is excluded.
- Backend: run `npm start` in `server/` on Node >=20.19.0.
- Production variable names only: `MONGODB_URI` or `MONGO_URI` (production database), `ADMIN_JWT_SECRET` (at least 32 bytes), exact `CLIENT_ORIGIN`, `NODE_ENV=production`; optional `PORT` and `BUSINESS_TIMEZONE`; client `VITE_API_URL` (public build-time API base).
- Use a database-scoped runtime principal for `glamour_cafe`. Verify required unique/index definitions before start; production index state was not inspected, and no production migration was run.
- Terminate HTTPS at the approved host/proxy, use the exact CORS origin, and confirm the `Secure`/`SameSite=Strict` admin cookie is compatible with the frontend/API site topology. Set trusted proxy handling only for the actual proxy chain.
- Check `/api/health` and read-only public endpoints after deployment. Use existing release artifacts for rollback; do not couple rollback to destructive DB operations.

## Unknown owner/host inputs

- Hosting provider, runtime selection, production domains/origins, proxy topology, and frontend/API same-site arrangement.
- Production DB index inventory and approved least-privilege credential provisioning.
- TEST Atlas authorization evidence and payment-scope decision remain separate blockers.

## Files changed and exact next phase

- Added this checkpoint only; no hosting, production environment, database, or source changes.
- **Next: Phase 10 — confirm warnings from current evidence, assemble final acceptance, and report packaging/approval blockers.** The diagnostic page cannot be marked absent until Phase 8 is approved and safely completed.
