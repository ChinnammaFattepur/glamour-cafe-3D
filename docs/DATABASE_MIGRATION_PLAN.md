# Database Migration and Data Safety Plan

## Current audit boundary

This audit inspected Mongoose schemas, route queries and tests. It did not connect to MongoDB, inspect production documents, or change any collection. The configured database name in application source is `glamour_cafe`; actual connection strings and `.env` values were not read or printed.

The current backend test suite uses stubs/injected models and ephemeral HTTP servers. It is not a migration rehearsal against a MongoDB test database. Before any integration test or migration is run, establish `glamour_cafe_test` and add a startup guard that rejects a non-test database name for test/migration commands.

## Required controls before the first migration

1. Capture a verified database backup/snapshot and document restore steps with the operator.
2. Confirm target environment and database name without printing the URI or credentials. Abort unless the migration target is explicitly the intended test DB.
3. Record schema/document counts and duplicate/index preflight results in the protected migration run log (counts only; no PII/secrets in normal logs).
4. Use an idempotent migration with a stable version marker and dry-run mode. Make the default invocation read-only.
5. Test against a representative copy of non-production data, including legacy PICKUP and DELIVERY orders, unknown menu references, missing optional fields and duplicate candidates.
6. Take a fresh backup immediately before production deployment and require a separate owner/operator approval for any production run.

## Additive rollout sequence

### Phase 0: Baseline and contract freeze

- Document current collections, enum values, public/admin API payloads and query indexes.
- Add fixtures for legacy documents and establish `glamour_cafe_test` guard/configuration.
- Do not run seed scripts against an existing database. Avoid creating duplicate admin, menu or category records.

### Phase 1: Order compatibility fields

- Add optional `channel` and pricing metadata to the Mongoose schema; keep old fields and old enum values.
- Choose integer minor units and currency exponent/rounding policy before pricing fields are persisted. A migration dry-run must report conversion failures and safe-amount bounds; never convert existing records in place without a reviewed parity report.
- Deploy readers that treat missing channel as `ONLINE` and continue returning legacy `fulfillment`, `total`, and `payment` fields.
- In a separate dry-run/backfill command, set `channel: ONLINE` for legacy orders only after document counts and value distributions are reviewed. Do not rewrite `_id`, `orderNumber`, item snapshots or status history.
- Make new writes populate both the new representation and compatibility projection from a single server calculation.
- Monitor old/new value parity before changing any client.

### Phase 2: Payment ledger

- Create payment records only for new accepted payment events. Define how existing `payment.method/status` map to a legacy opening event; do not fabricate gateway references or historic settlement events.
- During transition, keep order payment summary updated from the payment service in the same transaction when supported. Define recovery/repair operation if transaction support is absent.
- Reconcile totals by order and test duplicate webhook/request delivery with idempotency keys before enabling external processors.
- Add POS register sessions, expense approval/posting and a balanced journal only after the payment/ledger identifiers and accounting policy are approved. Never treat the existing order payment status as a complete cash ledger.

### Phase 3: Inventory, recipes and kitchen

- Introduce ingredient and recipe collections without deriving stock from old orders unless approved source data exists.
- Create movements for new receiving, adjustments, wastage and consumption only. Historical stock must be opened through an authorized, reasoned opening-balance process.
- Version recipe changes; snapshot the applicable recipe version at consumption.
- Add kitchen tickets after an order-to-ticket idempotency contract is tested.

### Phase 4: Staff shifts, reservations, CRM and remaining domains

- Migrate the embedded current attendance snapshot to history with an explicit date and duplicate-resolution rule. Preserve the snapshot until all reads are moved.
- Add reservations, customers, loyalty, promotions and expenses in independent modules with privacy, retention and audit decisions.
- Do not infer customer identities from matching phone numbers without an approved merge/consent policy.

## Index rollout

Preflight duplicate values before creating unique indexes. Build indexes in the test environment and measure production impact. For large collections, use the database/provider's safe index-build procedure. If new idempotency indexes are partial or compound, document the exact key scope and expiration/replay contract. Do not rely on a Mongoose schema declaration alone to prove a production index exists.

## Transaction compatibility

Verify MongoDB deployment topology before enabling multi-document transaction code. A standalone MongoDB server will not support transactions. On a replica set/sharded deployment, test transient transaction retries and idempotent command behavior. Never call external payment providers while holding a MongoDB transaction open. Use an outbox or a compensating workflow for external side effects.

## Rollback and recovery

The plan is non-destructive and operationally recoverable; additive schema/backfill changes are not automatically reversible in every case. Treat “rollback” as stop/disable plus a verified restore or explicit reverse migration, not as an unconditional command that removes data.

- Additive fields: stop new writes first; legacy readers can ignore new optional fields. Remove newly added fields only after review and backup, never as the first response to an incident.
- New collections: disable the feature and preserve records for diagnosis; do not drop collections during an automated rollback.
- Indexes: remove only an index introduced by the migration after confirming application/query impact.
- Backfills: use checkpoints and conditional updates so reruns do not overwrite operator changes. A rollback should restore from an approved snapshot or apply an explicit reverse migration; no destructive automatic rollback.

## Concurrency and ledger rollout gates

- Do not enable stock deduction until the deployment supports the required atomic balance update plus movement append transaction, or an approved equivalent recovery design. Verify simultaneous last-unit orders, retries, transaction retry, and duplicate movement cases in `glamour_cafe_test`.
- Do not enable reservations until table slot claims are collision-safe under concurrent create/update requests. A transaction containing only a query for overlap followed by an insert is not adequate concurrency control.
- Persist idempotency scope, request hash, replay response, retention period and same-key/different-body behavior before adding indexes or enabling online/POS retry behavior.
- Payment attempts and finalized ledger entries must be distinguishable. Refund, chargeback and correction tests must prove original entries remain unchanged and cumulative refunds cannot exceed the refundable capture.
- POS session close and expense posting must use optimistic concurrency and an idempotent ledger-posting key so retries cannot double-count cash or expenses.

## Migration acceptance checks

- Target DB is `glamour_cafe_test` for test runs; the command refuses any other target.
- Dry-run reports intended counts and sample IDs only where safe, never credentials or full customer PII.
- Rerunning produces zero unintended changes.
- Existing order API fixtures still serialize old documents and preserve pickup/delivery.
- New and old totals reconcile; payment and stock ledgers are internally consistent.
- Money conversion, currency exponent, rounding and maximum safe amounts are proven with boundary tests; old rupee amounts remain readable.
- Concurrent order, reservation, stock, payment and POS close tests prove exactly-once effects at the documented idempotency scope.
- OWNER/MANAGER/STAFF authorization and audit requirements pass.
- Production migration remains a separately approved operational action.
