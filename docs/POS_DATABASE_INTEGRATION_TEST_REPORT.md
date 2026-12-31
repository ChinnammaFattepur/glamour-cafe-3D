# POS Database Integration Test Report

**Date:** 2026-12-28  
**Status:** PASS — real MongoDB integration suite ran against `glamour_cafe_test`.

## Database and execution verification

`MONGO_TEST_URI` was read from `server/.env` without printing its value. Its URI database path was confirmed as exactly `glamour_cafe_test`. The suite explicitly connects with `dbName: 'glamour_cafe_test'` and asserts the selected MongoDB database name before creating fixtures. The guarded migration had already created the expected indexes. Production `glamour_cafe` was not used.

Command: `npm run test:pos:integration` from `server/`  
Result: **4 passed, 0 failed, 0 skipped** (one top-level suite and three integration subtests).

## Verified scenarios

| Area | Result and evidence |
| --- | --- |
| POS menu retrieval and product search | PASS — temporary category and products were read through the authenticated POS API; search returned the matching product |
| Server-priced checkout preview | PASS — supplied fake total/tax/discount values were ignored; checkout total matched active product price and quantity |
| POS order creation and persistence | PASS — API created an order, then a direct MongoDB read from the existing `orders` collection confirmed `channel: POS` and persisted minor-unit total |
| Idempotent retry | PASS — same key and payload replayed the original result; same key with a changed payload returned HTTP 409 |
| Order history and STAFF scoping | PASS — each STAFF user saw their own order; one STAFF user received HTTP 403 for another STAFF user's detail |
| Cashier sessions | PASS — session creation succeeded for OWNER, MANAGER, and STAFF; a second active session request for each returned HTTP 409 |
| OWNER/MANAGER permissions | PASS for exercised paths — OWNER order history and MANAGER session listing succeeded; STAFF scoping was enforced as above |
| Shared Orders compatibility | PASS at model/persistence level — online pickup and delivery fixtures defaulted to `channel: ONLINE` in the same `orders` collection, alongside POS records |
| Required indexes | PASS — migration created all six indexes; the suite also asserted their names before behavioral tests |
| Fixture cleanup | PASS — suite cleanup removes only IDs created by that run |

The test output reported 4 tests, 4 passes, 0 failures, and 0 skips. Test fixtures were created only after the test database-name assertion and cleaned up in the suite's `finally` block.

## Not verified

- No concurrent multi-process session-creation stress test was run; uniqueness is protected by the verified unique partial index and duplicate request behavior was tested sequentially.
- Online pickup/delivery public API flows were not invoked; compatibility was verified at the existing model and collection persistence level.
- Payment capture/refund workflows are outside this suite; only payment idempotency index presence was checked.
- Browser UI behavior was not tested; this task covers backend MongoDB integration only.
