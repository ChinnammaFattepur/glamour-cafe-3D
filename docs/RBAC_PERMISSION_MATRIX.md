# RBAC Permission Matrix

## Existing route enforcement

The backend is authoritative. Admin routes call `requireAdmin`; mutations add `requireAdminCsrf`; route-level `requireRole` guards decide access. Frontend hidden/disabled controls are not the security boundary.

| Capability | OWNER | MANAGER | STAFF | Source behavior |
|---|---:|---:|---:|---|
| Admin login/session/logout | Yes | Yes | Yes | Account must be active; token role is checked against current DB account and session version. |
| Read menu and categories in admin | Yes | Yes | Yes | `requireAdmin` on management router. |
| Create/update menu item | Yes | Yes | No | `requireRole('OWNER','MANAGER')`. |
| Delete menu item | Yes | No | No | OWNER only. |
| Create/update category | Yes | Yes | No | `requireRole('OWNER','MANAGER')`. |
| Delete category | Yes | No | No | OWNER only; assigned categories cannot be deleted. |
| Read/list/view orders | Yes | Yes | Yes | All three roles. |
| Update order status | Yes | Yes | Yes | All three; server transition table applies. |
| Cancel order | Yes | Yes | No | Role check in status transition validation. |
| Update payment status | Yes | Yes | No | Payment transition helper restricts OWNER/MANAGER. |
| Read staff directory | Full | Full | Limited | OWNER/MANAGER receive contact details. STAFF can read basic directory fields but email/phone are omitted, including from detail responses; STAFF search excludes private contact fields. No staff-account-to-directory profile link exists for a private self-profile. |
| Create/update staff and attendance | Yes | Yes | No | OWNER/MANAGER. |
| Delete staff | Yes | No | No | OWNER only. |
| Read customer directory, history and spending summaries | Yes | Yes | No | Customer routes require OWNER/MANAGER. Existing POS order creation continues to accept the minimum customer name/optional phone fields needed for an order. |
| Read POS payment history | Yes | Yes | Yes, without provider reference | Payment history remains read-only and available to POS roles; STAFF responses mask provider references. |
| Read/write cafe settings | Read/write | Read/write | Read | OWNER/MANAGER writes. |
| Read reports | Yes | Yes | Yes | `requireAdmin`, no narrower role guard. |
| Read/update contact enquiries | Yes | Yes | No | Router requires OWNER/MANAGER. |
| Public customer order/contact actions | No admin role required | No admin role required | No admin role required | Public routes use their own input validation. |

## Proposed granular permission keys

Keep role-to-permission mapping on the backend. These names are a planning baseline; they do not change current authorization.

| Permission key | Purpose | Suggested default roles |
|---|---|---|
| `orders.read` | View orders in permitted cafe scope | OWNER, MANAGER, STAFF |
| `orders.create.online` | Accept public online orders | Public customer flow; backend policy, not an admin grant |
| `orders.create.pos` | Create counter orders | OWNER, MANAGER, STAFF with POS assignment |
| `orders.update.status` | Advance allowed operational states | OWNER, MANAGER, STAFF |
| `orders.cancel` | Cancel according to policy | OWNER, MANAGER |
| `payments.read` | View payment details | OWNER, MANAGER; STAFF limited summary without provider references |
| `payments.record` | Record cash/digital tender | OWNER, MANAGER; assigned cashier via explicit scope |
| `payments.refund` | Refund or reverse a payment | OWNER (initial), possible MANAGER with limits after approval |
| `menu.read` | Read menu and categories | all authenticated roles |
| `menu.write` | Create/update menu and categories | OWNER, MANAGER |
| `menu.delete` | Delete product/category | OWNER |
| `staff.read` | Read staff records | OWNER/MANAGER full directory; STAFF basic team directory without contact details |
| `staff.write` | Create/update staff, attendance and shifts | OWNER, MANAGER |
| `staff.delete` | Delete/deactivate staff | OWNER |
| `settings.read` / `settings.write` | Cafe configuration | all admin / OWNER, MANAGER |
| `reservations.read` / `reservations.write` | Reservation work | OWNER, MANAGER; assigned STAFF with limited guest fields and scoped operations |
| `kitchen.read` / `kitchen.update` | KDS tickets | OWNER, MANAGER; kitchen-assigned STAFF |
| `inventory.read` | Ingredients and stock projections | OWNER, MANAGER; selected operational STAFF with limited cost visibility |
| `inventory.receive` / `inventory.adjust` | Receiving, wastage and stock adjustments | OWNER/MANAGER; receiving STAFF can receive only; adjustments require manager/owner and reason |
| `recipes.read` / `recipes.write` | Recipe versions | OWNER, MANAGER; selected kitchen STAFF read only |
| `purchasing.read` / `purchasing.write` / `purchasing.approve` | Supplier and purchase lifecycle | OWNER, MANAGER; separate approval from creation where policy requires |
| `expenses.read` / `expenses.create` / `expenses.approve` | Expense recording and approval | OWNER/MANAGER; STAFF may submit drafts only if approved |
| `accounting.read` / `accounting.post` / `accounting.close` | Journal review, posting and period close | OWNER; MANAGER only with explicit approval and scoped duties |
| `customers.read` / `customers.export` | CRM and data export | OWNER/MANAGER; no customer directory/history or spending summaries for STAFF; export OWNER by default |
| `reports.read` / `reports.export` | Analytics/export | OWNER, MANAGER; STAFF only limited operational reports |
| `audit.read` / `audit.export` | Query or export sensitive action history | OWNER; MANAGER only with explicit approval |
| `promotions.write` | Manage offers and discount policy | OWNER, MANAGER |
| `pos.sessions.read` | View register sessions and close totals | OWNER, MANAGER; assigned STAFF sees own/assigned register |
| `pos.sessions.open` / `pos.sessions.close` | Open/close a cash drawer and record variance | OWNER, MANAGER; assigned cashier STAFF within own session |
| `tables.read` / `tables.write` | Configure tables and view occupancy | OWNER, MANAGER; assigned service STAFF has scoped occupancy only |
| `loyalty.read` / `loyalty.adjust` | View loyalty ledger and make adjustments | OWNER/MANAGER; manual adjustment OWNER or dual approval |

## Permission design rules

1. Keep `requireAdmin` as identity authentication and add a central permission guard (for example `requirePermission('menu.write')`) only as a deliberate refactor with equivalent route tests.
2. Define default-deny behavior for unrecognized permission keys.
3. Keep record scope (assigned cashier/staff, cafe/tenant, customer ownership) separate from role capability. A role grant must not reveal another user's/customer's data.
4. Use server-side constraints for cancellation, discounts, refunds, stock adjustments and exports, including amount limits and reason requirements where applicable.
5. Audit successful sensitive writes with actor, role, target, reason and safe changed-field summary. Denied requests should be logged without request secrets.
6. Preserve behavior outside explicitly approved policy changes. Add regression tests for each route and role before changing guards or response fields.
7. Admin list routes covered by the application audit accept pages 1–1,000. Route-specific page sizes remain unchanged; limits must be positive integers and are capped at each route's existing maximum.

## Permission decisions required before implementation

- STAFF directory access is limited to basic team information; email and phone are omitted. The current AdminUser model has no StaffMember link, so a private self-profile cannot be safely resolved.
- Decide whether OWNER and MANAGER can both refund, approve expenses/purchases, export customer data and adjust loyalty; the suggested defaults above intentionally reserve or constrain some high-risk actions.
- Define whether STAFF login accounts are linked to `StaffMember` records and how cashier/kitchen assignment is represented. Do not infer that a job title automatically grants an admin permission.
- Every new API route needs capability and object-scope checks; role membership alone does not authorize access to a different register, staff assignment, cafe or customer.
