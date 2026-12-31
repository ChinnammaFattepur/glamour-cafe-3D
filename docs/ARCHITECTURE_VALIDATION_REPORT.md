# Architecture Validation Report

**Project:** Glamour Cafe Management System  
**Review date:** 2026-12-28  
**Review scope:** `DATABASE_SCHEMA_PLAN.md`, `UNIFIED_SYSTEM_ARCHITECTURE.md`, `DATABASE_MIGRATION_PLAN.md`, and `RBAC_PERMISSION_MATRIX.md`, cross-checked against current source. No application code, database records, or customer-facing files were changed.

## Overall assessment

**APPROVED WITH RECOMMENDATIONS** for the architecture direction, after the documentation corrections listed below. The four plans now describe one backward-compatible order domain, separate payment and inventory ledgers, explicit concurrency controls, a migration safety gate, and role-scoped future modules. This is not production schema approval or authorization to run migrations. Several business and deployment decisions below must be resolved before implementing their respective modules.

## Findings

### 1. One order architecture for online, POS, takeaway and dine-in

**Classification: APPROVED WITH RECOMMENDATIONS**

The proposed design keeps one `orders` collection and separates `channel` (ONLINE/POS) from `fulfillment` (existing PICKUP/DELIVERY plus additive TAKEAWAY/DINE_IN). This is the right separation: source is not service mode. Legacy pickup and delivery documents remain valid and read as ONLINE without rewriting their fulfillment values.

The unified document now defines initial valid combinations and rejects unsupported combinations in the domain validator. Keep every new channel behind the shared server-side pricing and order-state service; do not create independent POS or dine-in order stores. Before code, confirm whether an online order may request DINE_IN or a POS order may request DELIVERY; the current proposed combinations deliberately reject those cases.

### 2. Coverage of required modules

**Classification: APPROVED WITH RECOMMENDATIONS**

The schema plan now explicitly covers tables, reservations, reservation slot claims, kitchen tickets, ingredients, recipes, stock movements and balances, suppliers, purchase orders, customers, loyalty, payment attempts and ledger entries, POS sessions, expenses, chart of accounts, journals, staff attendance, shifts, promotions, and audit logs. The unified plan also names future API boundaries for those domains.

Current source status remains substantially smaller: the online order workflow, menu, staff directory, one-day attendance snapshot, settings, contact enquiries, and order-based reporting exist. POS, KDS, tables/reservations, inventory, CRM/loyalty, purchasing, promotions, expenses and accounting are not implemented. The dashboard's demo inventory/customer values are not persisted business records. Treat every proposed model/API as future work, not existing functionality.

Accounting is now represented by a chart of accounts and balanced journal entries/lines. Before that module is called accounting, approve account taxonomy, tax treatment, period close, reconciliation, receipt retention and correction policy.

### 3. Relationships, indexes and data integrity

**Classification: APPROVED WITH RECOMMENDATIONS**

The plans now distinguish current UUID-string references from existing ObjectId admin/staff references and state that MongoDB references need application-enforced validation and delete restrictions. They include unique/index candidates for orders, payment idempotency, inventory balance/movements, reservations, POS sessions, recipes, loyalty, expenses, journals and audits.

These are candidate indexes, not deployable definitions. Before index creation, inspect a non-production data copy for duplicates and query shapes. Do not add a unique menu-name index without a product-variant policy. Use soft deactivation/restrict rules for referenced records and never cascade-delete orders, payments, stock or journal history.

Financial amounts are now planned as integer minor units with currency snapshots; current rupee-valued Number fields remain compatibility projections during rollout. Source inspection also found that checkout formats INR while settings accept INR/USD/EUR/GBP. Do not enable non-INR operation until pricing, checkout, admin display, taxes, payments and reports share a verified currency policy.

### 4. Backward compatibility for existing orders, products, categories, users and auth

**Classification: APPROVED WITH RECOMMENDATIONS**

The plans preserve existing UUID IDs, `PICKUP`/`DELIVERY`, order `total`, `payment`, item snapshots, status history, menu/category APIs, admin role names and cookie/session-version authentication. `channel` is optional during rollout, with missing legacy values read as ONLINE. No collection replacement or account merge is proposed.

Add contract fixtures for legacy orders and existing auth/menu/category API shapes before implementation. Current staff employees and admin login identities are separate models; the future cashier/staff linkage must be explicit and must not infer permissions from a job title.

### 5. Migration safety and reversibility

**Classification: APPROVED WITH RECOMMENDATIONS**

The migration plan is additive and non-destructive, requires a dry-run, repeatability, a backup/restore plan, guarded `glamour_cafe_test` usage and separate approval for production. It now describes rollback accurately: additive changes are operationally recoverable but are not necessarily mathematically reversible; rollback means disabling writes plus a verified restore or explicit reverse migration.

The existing test suite stubs/injects models and is not a MongoDB migration rehearsal. Before integration tests, build a test-database guard that refuses the configured production database. Never use the existing owner-recovery script for tests; it targets the fixed `glamour_cafe` database and is an operator-only recovery utility.

### 6. OWNER/MANAGER/STAFF permission clarity

**Classification: APPROVED WITH RECOMMENDATIONS**

The matrix distinguishes current route behavior from future permission keys and now covers POS sessions, tables, reservations, KDS, recipes, inventory receiving/adjustments, purchasing approval, expenses, accounting, customers/exports, loyalty, reports and audit access. It also states that permission checks and object scope must be enforced by the backend.

One current risk remains visible in the source: all authenticated roles can read staff records containing name, email and phone. The corrected matrix recommends full directory access for OWNER/MANAGER and a minimal assigned/team view for STAFF. That change is an application security-policy change and was not implemented because this review is documentation-only. Approve and implement the field-scope policy with tests before exposing staff management broadly. Also decide refund, expense/purchase approval, customer export and manual loyalty-adjustment authority.

### 7. Payment, refund, inventory and financial traceability

**Classification: APPROVED WITH RECOMMENDATIONS**

The corrected design separates in-flight `payment_attempts` from immutable `payment_ledger_entries`; refunds and corrections are linked compensating records. It adds expense records, POS cash sessions and variance events, stock movements, purchase receiving, and balanced accounting journals. Actors, source references, reasons and idempotency keys are called out.

Before implementation, define payment provider/cash tender states, settlement/reconciliation timing, refund rules, tax jurisdiction, expense approval thresholds and account mappings. Do not claim split tender, reconciliation or accounting is complete merely because the collections exist; acceptance tests must prove ledger balancing and exactly-once posting.

### 8. Concurrent requests, retries and stock deductions

**Classification: APPROVED WITH RECOMMENDATIONS**

The corrected plan defines order idempotency scope, stored request hash/result, replay for identical retries and conflict for a reused key with a different body. It adds collision-safe reservation slot claims and a conditional ingredient/location balance decrement paired with an immutable stock movement in a MongoDB transaction.

Transactions require a replica-set or sharded deployment. A read-then-insert reservation overlap check inside a transaction alone is not enough to prevent write skew. Do not enable inventory deductions if transaction support or the approved equivalent recovery workflow is absent. Add concurrent last-unit, duplicate retry, transaction retry, duplicate receiving and reservation collision tests before launch.

### 9. Missing models, APIs, workflows and permissions

**Classification: APPROVED WITH RECOMMENDATIONS**

The main missing model/API gaps found in the first draft are now named: POS register sessions and cash movements, expenses and journals, reservation slot claims, inventory balances, and granular permissions for those areas. Future route boundaries are recorded in the unified architecture document.

Implementation still needs concrete workflows for register open/close, kitchen station routing, purchase approval/partial receiving, reservation cancellation/no-show, stock valuation, customer consent/identity merge, loyalty expiration, promotion stacking and journal period close. The separate `API_ARCHITECTURE_PLAN.md` was outside the four-document edit scope; reconcile its proposed routes with the new unified API boundaries before route implementation.

### 10. Contradictions across the four documents

**Classification: APPROVED WITH RECOMMENDATIONS**

Two material wording conflicts were corrected:

- The unified order plan no longer says the existing `total` is “accepted” during compatibility. It is retained and returned, but is computed server-side and never trusted from the client.
- The payment design now uses consistent names and roles for mutable payment attempts, immutable finalized ledger entries, and the existing `payment.method/status` compatibility projection.

The plans now also agree that source channel is separate from fulfillment and that a transaction-only overlap query is insufficient for reservations. Keep the valid channel/fulfillment combinations consistent in schema validators, API docs and tests.

## Implementation gates

Resolve these before the relevant module is implemented:

1. Confirm INR-only operation or approve complete multi-currency support, including minor units and rounding.
2. Approve tax calculation, discount stacking, refund/chargeback, tender and reconciliation rules.
3. Confirm MongoDB transaction topology and test-database isolation.
4. Approve reservation timezone, slot size, buffer, capacity and no-show/cancellation rules.
5. Approve staff PII scope, staff-to-admin identity linkage, cashier assignment and high-risk permissions.
6. Approve inventory unit conversions, negative-stock policy, recipe versioning and cost valuation method.
7. Approve accounting chart, balanced posting rules, period close and retention policy.

## Files changed in this validation

- Updated only `DATABASE_SCHEMA_PLAN.md`, `UNIFIED_SYSTEM_ARCHITECTURE.md`, `DATABASE_MIGRATION_PLAN.md`, and `RBAC_PERMISSION_MATRIX.md`.
- Created this report.
- No application files, database records, environment files, credentials or customer-facing files were modified.
- No tests were rerun because the changes are documentation-only. The preceding project audit recorded 33/33 backend tests passing and a successful frontend production build; those results validate application code at that audit point, not the proposed future modules.
