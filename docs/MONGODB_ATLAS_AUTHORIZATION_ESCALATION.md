# MongoDB Atlas TEST Authorization Escalation

**Subject:** Atlas code 8000 denies TEST database actions reported as granted to the authenticated user

## Environment and connection

- **Database user:** `glamour_cafe_test_user`
- **Authentication database:** `admin`
- **Selected database:** `glamour_cafe_test`
- **Connection configuration:** The TEST URI database path is `glamour_cafe_test`. It has no explicit `authSource` query option; the MongoDB driver reports effective auth source `admin`, and `connectionStatus` reports the user authenticated on `admin`. The application explicitly connects with `dbName: glamour_cafe_test` in TEST mode.
- **Cluster identifier:** `cluster0.szy2k9c` (SRV seed label from an existing resolver diagnostic; full hostname intentionally omitted).
- **Diagnostic date:** 2026-12-29, Asia/Calcutta. Exact command timestamps in UTC were not retained.

## Network and authentication

- **Network/IP access:** Runtime reachability is confirmed. The client reached the Atlas deployment and completed MongoDB authentication, so the connection source was allowed to reach this cluster. The exact Atlas IP access-list entry was not independently viewed; no client IP is included here.
- **Authentication:** Succeeds. `connectionStatus` reports `glamour_cafe_test_user` authenticated against `admin`. A read-only `usersInfo` query also returned the stored user metadata.
- **Production isolation:** Confirmed. The TEST URI was validated as targeting `glamour_cafe_test`; Mongoose selected `glamour_cafe_test` explicitly. The TEST server uses `MONGO_TEST_URI` and does not fall back to production configuration. No production connection or operation was made, and no production configuration was changed.

## Effective role and reported privileges

Both `connectionStatus` with `showPrivileges: true` and read-only `usersInfo` report:

- **Role:** `readWrite`
- **Database:** `glamour_cafe_test`
- **Scope:** All collections
- **Relevant reported actions:** `listCollections` and `find`

The reported inherited privileges also include `insert`, `update`, `remove`, collection/index management and other built-in `readWrite` actions scoped to `glamour_cafe_test`. No cluster-wide role was reported or requested.

## Reproduced read-only authorization failures

1. `db.listCollections({}, { nameOnly: true }).toArray()` on the selected `glamour_cafe_test` database returns MongoDB code **8000**, code name **AtlasError**:

   ```text
   user is not allowed to do action [listCollections] on [glamour_cafe_test.]
   ```

2. `db.collection("menu").find({}, { projection: { _id: 1 } }).limit(1).toArray()` returns MongoDB code **8000**, code name **AtlasError**:

   ```text
   user is not allowed to do action [find] on [glamour_cafe_test.menu]
   ```

An earlier `listCollections` probe issued through the `admin` database was denied on `[admin.]`. The correctly scoped `glamour_cafe_test` command above was also independently denied.

## Evidence summary

The URI and application select the intended TEST database. Authentication succeeds. The stored user and authenticated session both report `readWrite` on all collections in that database, with the two denied actions included. Atlas nevertheless rejects both correctly scoped operations with code 8000. The available client-side evidence therefore points to an Atlas-side authorization enforcement inconsistency; it does not identify the underlying Atlas cause.

No database records, database users, passwords, roles, permissions, source code, or environment configuration were changed during these checks.

## Questions for MongoDB Atlas Support

1. Why does this deployment return code 8000 for `listCollections` on `glamour_cafe_test` and `find` on `glamour_cafe_test.menu` when both `connectionStatus` and `usersInfo` report an inherited `readWrite` role with those actions on all collections in that database?
2. Do Atlas-side authorization checks, role propagation/cache state, project/cluster user mapping, or another cluster policy explain a denial that is absent from the reported effective privileges?
3. Can you correlate the attempts for `glamour_cafe_test_user` around 2026-12-29 (Asia/Calcutta) using Atlas server-side MongoDB logs and, if enabled, authorization audit records? Please provide the server-observed principal, database, namespace, effective role evaluation and denial reason.
4. Does the Atlas SRV `authSource=admin` behavior or the role database binding contribute to this discrepancy? The driver and `connectionStatus` both report authentication against `admin`, while the stored role is scoped to `glamour_cafe_test`.
5. What is the smallest TEST-only corrective action that restores the two intended database-scoped actions without granting cluster-wide privileges, creating another user, or modifying data?

Please investigate the existing user and authorization state first. No permission change is requested as part of this escalation package.
