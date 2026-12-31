# POS Test Database Setup

**Status (2026-12-28): PASS — dedicated test URI configured and migration/integration verification completed.**

## Database isolation

- Production database: `glamour_cafe` (not used in this verification)
- Dedicated integration-test database: `glamour_cafe_test`
- Required variable: `MONGO_TEST_URI`

`MONGO_TEST_URI` is configured in local `server/.env`. The URI was parsed in memory and its database name verified as exactly `glamour_cafe_test`; credentials were not printed. The migration and integration suite read only `MONGO_TEST_URI`, force the database name with `dbName: 'glamour_cafe_test'`, and do not fall back to `MONGODB_URI` or `MONGO_URI`.

The migration's production-override guard was verified: an invocation with `--database glamour_cafe` exited before opening a connection and reported that override flags are not accepted.

## Verified workflow

From `server/`, the guarded migration was applied once and then applied again. The first run created the six indexes below. The second run reported each index as present and kept it. Then `npm run test:pos:integration` ran against the same test database and reported 4 passed, 0 failed, 0 skipped. See `POS_DATABASE_MIGRATION_REPORT.md` and `POS_DATABASE_INTEGRATION_TEST_REPORT.md` for results and limitations.

Repeat the integration suite with:

```powershell
npm run test:pos:integration
```

To check configuration without revealing credentials:

```powershell
node --input-type=module -e "import 'dotenv/config'; console.log(process.env.MONGO_TEST_URI ? 'MONGO_TEST_URI configured' : 'MONGO_TEST_URI missing')"
```

Before any future state-changing operation, verify that the URI points to a disposable `glamour_cafe_test` database. Never copy a production URI into `MONGO_TEST_URI`.

## Guard and migration behavior

The migration has no database-name override: it reads only `MONGO_TEST_URI`, explicitly selects `glamour_cafe_test`, rejects URI paths naming another database, and rejects `--database`, `--production`, and `--allow-production`. It is dry-run by default; `--apply` only creates the named indexes after duplicate-data preflight. The migration does not create or rewrite documents. Rollback drops only the named POS indexes.

## Indexes verified

| Collection | Index | Purpose |
| --- | --- | --- |
| `orders` | `orders_pos_created_at` | POS order history by channel and creation time |
| `pos_cashier_sessions` | `pos_one_open_session_per_cashier` | Unique partial index for one `OPEN` session per cashier |
| `pos_cashier_sessions` | `pos_cashier_sessions_history` | Cashier session history |
| `payment_ledger_entries` | `pos_payment_idempotency` | Unique sparse payment idempotency keys |
| `payment_ledger_entries` | `pos_payment_order_history` | Payment history by order |
| `payment_ledger_entries` | `pos_payment_session_history` | Payment history by cashier session |
