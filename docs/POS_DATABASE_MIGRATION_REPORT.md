# POS Database Migration Report

**Date:** 2026-12-28  
**Status:** PASS — guarded migration applied to `glamour_cafe_test` and repeated idempotently.

## Safety and outcome

`MONGO_TEST_URI` was loaded from `server/.env` and its URI database path was verified in memory as exactly `glamour_cafe_test`. Credentials were not printed. The migration source was inspected before connecting: it reads only `MONGO_TEST_URI`, hard-locks `dbName` to `glamour_cafe_test`, rejects another URI database path, and rejects `--database`, `--production`, and `--allow-production`. A deliberate `--database glamour_cafe` invocation was rejected before opening a connection.

The guarded `--apply` migration connected to `glamour_cafe_test` only. It creates indexes only; it does not rewrite documents. No production database connection or mutation occurred.

## Migration results

| Check | Result |
| --- | --- |
| Test URI loaded and database name checked | PASS — exact name `glamour_cafe_test`; credentials suppressed |
| Production database override guard | PASS — `--database` rejected before connection |
| Duplicate open-session and payment-key preflight | PASS — migration proceeded without a duplicate-group error |
| First migration apply | PASS — all six named indexes created |
| Second migration apply | PASS — all six indexes reported present and kept |
| Production database mutation | PASS — none; production was not contacted |

Indexes verified by the migration output:

| Collection | Index | Result |
| --- | --- | --- |
| `orders` | `orders_pos_created_at` | Created, then kept on repeat |
| `pos_cashier_sessions` | `pos_one_open_session_per_cashier` | Created, then kept on repeat; unique partial index for `OPEN` sessions |
| `pos_cashier_sessions` | `pos_cashier_sessions_history` | Created, then kept on repeat |
| `payment_ledger_entries` | `pos_payment_idempotency` | Created, then kept on repeat; unique sparse index |
| `payment_ledger_entries` | `pos_payment_order_history` | Created, then kept on repeat |
| `payment_ledger_entries` | `pos_payment_session_history` | Created, then kept on repeat |

## Remaining limitation

The migration preflight found no duplicate groups that blocked index creation. The integration suite verified application-level duplicate active-session rejection and confirmed the unique index is present. No separate concurrent-writer stress test was run.
