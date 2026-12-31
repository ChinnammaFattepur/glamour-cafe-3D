# TEST Menu Read Authorization

The homepage Featured Creations endpoint queries `glamour_cafe_test.menu` for active featured products and `glamour_cafe_test.menu_categories` for category labels. The full public menu endpoint queries both collections. Product details query `menu` and may query `menu_categories`.

An observed Atlas code 8000 denial states that `glamour_cafe_test_user` is not allowed to perform `find` on `glamour_cafe_test.menu`. The homepage cannot load real featured data until that TEST-only database read succeeds. The configured role has previously reported `readWrite` on the TEST database, so an authorized Atlas administrator should verify the effective permission and resolve the discrepancy rather than broaden access or assume that the reported role is effective.

For these public read routes, the minimum required action is `find` on `glamour_cafe_test.menu` and `glamour_cafe_test.menu_categories`. A database-scoped built-in `read` role on `glamour_cafe_test` is an appropriate way to grant those reads if consistent with the TEST environment's existing write needs. No production user or role should be changed for this issue. After the TEST-only correction, verify read access to both collections and repeat the homepage/API checks.

Application behavior on Atlas code 8000 is an explicit HTTP 503 with `retryable: false`; no menu or product data is fabricated. The homepage offers only user-triggered retry and does not automatically repeat a persistent authorization failure.
