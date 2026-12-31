import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { MenuItem } from './models/MenuItem.js';
import { MenuCategory } from './models/MenuCategory.js';
import { Order } from './models/Order.js';
import { createAdminAuthRouter } from './routes/adminAuth.js';
import { createAdminManagementRouter } from './routes/adminManagement.js';
import { createAdminWorkspaceRouter } from './routes/adminWorkspace.js';
import { createAdminReportsRouter } from './routes/adminReports.js';
import { createAdminDashboardRouter } from './routes/adminDashboard.js';
import { createAdminCustomersRouter } from './routes/adminCustomers.js';
import { createAdminSalesRouter } from './routes/adminSales.js';
import { createAdminOrdersRouter } from './routes/adminOrders.js';
import { createAdminPosRouter } from './routes/adminPos.js';
import { createAdminKitchenRouter } from './routes/adminKitchen.js';
import { createContactRouter } from './routes/contact.js';
import { createAdminContactRouter } from './routes/adminContact.js';
import { createAdminFeaturesRouter } from './routes/adminFeatures.js';
import { createAdminNotificationsRouter } from './routes/adminNotifications.js';
import { createAdminUsersRouter } from './routes/adminUsers.js';
import { createProductsRouter } from './routes/products.js';
import { createPublicOrdersRouter } from './routes/publicOrders.js';
import { createApiErrorHandler } from './middleware/apiErrorHandler.js';
import { safeErrorDetails } from './utils/safeErrorDetails.js';
import { createManagerReviewReadOnlyGuard, managerReviewReadOnlyEnabled } from './middleware/managerReviewReadOnly.js';

const app = express();
const managerReviewReadOnly = managerReviewReadOnlyEnabled();
const posTestServer = process.env.POS_TEST_SERVER === '1';
if (managerReviewReadOnly && posTestServer) {
  throw new Error('Manager-review read-only mode requires the glamour_cafe production database selection; POS_TEST_SERVER is not allowed.');
}
const port = Number(posTestServer ? process.env.POS_TEST_PORT || 5001 : process.env.PORT || 5000);
const databaseName = posTestServer ? 'glamour_cafe_test' : 'glamour_cafe';
const mongoUri = posTestServer
  ? process.env.MONGO_TEST_URI?.trim()
  : process.env.MONGODB_URI?.trim() || process.env.MONGO_URI?.trim();
if (posTestServer) {
  if (!mongoUri) throw new Error('POS test server requires MONGO_TEST_URI; production URI fallback is disabled.');
  let uriDatabase;
  try { uriDatabase = decodeURIComponent(new URL(mongoUri).pathname.slice(1)); }
  catch { throw new Error('POS test server MONGO_TEST_URI is invalid; credentials are suppressed.'); }
  if (uriDatabase !== databaseName) throw new Error(`POS test server requires the ${databaseName} database; no connection was opened.`);
}
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map((origin) => origin.trim()).filter(Boolean);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Glamour-Admin', 'Idempotency-Key'],
}));
app.use(express.json({ limit: '32kb' }));
app.use(createManagerReviewReadOnlyGuard(managerReviewReadOnly));

app.get('/api/health', (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  return res.status(connected ? 200 : 503).json({
    status: connected ? 'ok' : 'unavailable',
    database: connected ? databaseName : 'disconnected',
  });
});


app.use('/api/admin/auth', createAdminAuthRouter({ allowedOrigins }));
app.use('/api/admin/management', createAdminManagementRouter({ allowedOrigins }));
app.use('/api/admin/workspace', createAdminWorkspaceRouter({ allowedOrigins }));
app.use('/api/admin/reports', createAdminReportsRouter());
app.use('/api/admin/dashboard', createAdminDashboardRouter());
app.use('/api/admin/customers', createAdminCustomersRouter());
app.use('/api/admin/sales', createAdminSalesRouter());
app.use('/api/admin/orders', createAdminOrdersRouter({ allowedOrigins }));
app.use('/api/admin/pos', createAdminPosRouter({ allowedOrigins }));
app.use('/api/admin/kitchen', createAdminKitchenRouter({ allowedOrigins }));
app.use('/api/admin/contact', createAdminContactRouter({ allowedOrigins }));
app.use('/api/admin/notifications', createAdminNotificationsRouter({ allowedOrigins }));
app.use('/api/admin/users', createAdminUsersRouter({ allowedOrigins }));
app.use('/api/admin', createAdminFeaturesRouter({ allowedOrigins }));
app.use('/api/contact', createContactRouter());
app.use('/api/products', createProductsRouter());
app.use('/api/orders', createPublicOrdersRouter());

app.get('/api/menu', async (_req, res, next) => {
  try {
    const [menu, categories] = await Promise.all([
      MenuItem.find({ isActive: true })
        .select('_id name description price image gallery categoryId createdAt')
        .sort({ createdAt: 1 })
        .lean(),
      MenuCategory.find({ isActive: true }).select('_id name').lean(),
    ]);
    const categoryNames = new Map(categories.map((category) => [category._id, category.name]));
    return res.json({ menu: menu.map(({ _id, name, description, price, image, gallery, categoryId }) => ({
      id: _id,
      name,
      description,
      price,
      ...(image ? { image } : {}),
      ...(Array.isArray(gallery) && gallery.length ? { gallery } : {}),
      categoryId: categoryNames.has(categoryId) ? categoryId : null,
      categoryName: categoryNames.get(categoryId) || '',
    })) });
  } catch (error) {
    return next(error);
  }
});

app.use(createApiErrorHandler());

async function start() {
  if (!mongoUri) throw new Error('MONGO_URI or MONGODB_URI is required in server/.env.');
  await mongoose.connect(mongoUri, {
    dbName: databaseName,
    ...(managerReviewReadOnly ? { autoIndex: false, autoCreate: false } : {}),
  });
  app.listen(port, () => console.log(`Glamour Cafe API connected to ${databaseName} and listening on port ${port}`));
}

start().catch((error) => {
  console.error('Glamour Cafe API startup failed.', safeErrorDetails(error));
  process.exitCode = 1;
});
