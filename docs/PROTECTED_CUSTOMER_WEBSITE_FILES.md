# Protected Customer Website Files

These files define the existing customer-facing design and behavior. They are out of scope for management-system architecture work and must not be changed unless a specific backend integration requirement cannot be met otherwise and the operator approves that change.

## Protected customer surface

| File/path | Protected responsibility |
|---|---|
| `client/public/original-home.html` | Customer homepage markup, sections, embedded menu renderer, category controls, product cards, carousel and inline styling/behavior. |
| `client/src/pages/OriginalHomepage.jsx` | Loads the original homepage document and bridges React navigation/GSAP behavior. |
| `client/src/styles/original-home.css` | Homepage brand styling, layout, responsive behavior, animation and scroll behavior. |
| `client/src/pages/OrderPage.jsx` | Customer cart, checkout form, pickup/delivery choice and order confirmation flow. |
| `client/src/styles/order.css` | Customer order/checkout styling. |
| `client/src/components/OrderConfirmation.jsx` | Customer order confirmation rendering. |
| `client/src/styles/order-confirmation.css` | Confirmation styling. |
| `client/src/pages/ContactPage.jsx` | Customer contact/enquiry form and related navigation. |
| `client/src/styles/contact.css` | Customer contact styling. |
| `client/src/main.jsx` | Shared route composition for customer and admin routes. A change here can affect both surfaces. |
| `client/public/assets/images/**` | Existing logo, product, gallery, hero and decorative image assets and paths. Preserve unless an explicitly scoped asset task authorizes a change. |
| Root `index.html`, `index.html.before-image-fix.bak` | Root entry/backup artifacts; do not replace during admin-only work. |

`client/src/services/orders.js` and `client/src/services/contact.js` are customer integration code. Treat them as protected unless a backward-compatible backend contract requires a specific reviewed change.

## Management-side files

Management work should usually stay in `client/src/pages/admin/**`, `client/src/services/admin*.js`, `client/src/styles/admin*.css`, and new backend models/routes/services/tests. `client/src/main.jsx` is shared and should be avoided where route additions can be made without changing customer behavior.

Backend files are not part of the visual customer-site surface, but public API behavior is still customer functionality. Preserve the existing `/api/menu`, `/api/products`, `/api/orders`, and `/api/contact` contracts unless changes are additive and covered by compatibility tests.

## Change protocol

1. State the specific customer file and the required integration reason before editing it.
2. Prefer a backend-compatible additive response or admin-only component/service change.
3. If a protected customer file must change, stop and request approval with a concrete diff/result; do not make the edit as an incidental cleanup.
4. Verify the protected file list has no unintended changes (use `git diff` if repository metadata is available; otherwise compare explicit file hashes/backups). Do not use generated backup folders as permission to overwrite customer files.
