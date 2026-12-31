# Glamour Cafe MERN

The original exported website remains at the repository root with its original `index.html`, `_next/`, and `assets/` files. The Phase 1 ordering client is in `client/` and the API is in `server/`.

## Local development

1. Copy `server/.env.example` to `server/.env`. `MONGODB_URI` is intentionally blank until Phase 2.
2. In `server/`, run `npm install` and `npm run dev`.
3. In `client/`, run `npm install` and `npm run dev`.
4. Open the Vite URL (normally `http://localhost:5173`).

Phase 1 order records are held in server memory and reset when the server restarts. `POST /api/orders` validates the menu, guest details, fulfillment, and payment choice. The API leaves the payment model provider neutral so Razorpay can be added later.

## Featured menu

The homepage reads active, featured products from MongoDB through `GET /api/products/featured`. Use `?category=<categoryId>` to filter that collection, and `GET /api/products/:id` to retrieve details for an active menu item. Product names, descriptions, prices, images, availability, and featured status continue to be managed through the authenticated admin Menu Management screen.
