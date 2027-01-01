import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { MenuItem } from './models/MenuItem.js';
import { MenuCategory } from './models/MenuCategory.js';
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
import { connectDatabase } from './config/database.js';
import { createManagerReviewReadOnlyGuard, managerReviewReadOnlyEnabled } from './middleware/managerReviewReadOnly.js';

const databaseName = process.env.POS_TEST_SERVER === '1' ? 'glamour_cafe_test' : 'glamour_cafe';
const managerReviewReadOnly = managerReviewReadOnlyEnabled();
if (managerReviewReadOnly && process.env.POS_TEST_SERVER === '1') {
  throw new Error('Manager-review read-only mode requires the glamour_cafe production database selection; POS_TEST_SERVER is not allowed.');
}
const configuredClientOrigins = process.env.CLIENT_ORIGIN?.trim();
if (process.env.NODE_ENV === 'production' && !configuredClientOrigins) {
  throw new Error('CLIENT_ORIGIN is required in production.');
}
const allowedOrigins = (configuredClientOrigins || 'http://localhost:5173').split(',').map((origin) => origin.trim()).filter(Boolean);
if (allowedOrigins.some((origin) => {
  try {
    const parsed = new URL(origin);
    return origin === '*' || !['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin;
  } catch {
    return true;
  }
})) {
  throw new Error('CLIENT_ORIGIN must contain comma-separated HTTP or HTTPS origins without paths.');
}
const app = express();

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
app.use(async (_req, _res, next) => {
  try {
    await connectDatabase();
    return next();
  } catch (error) {
    if (_req.path === '/api/health') {
      return _res.status(503).json({ status: 'unavailable', database: 'disconnected' });
    }
    return next(error);
  }
});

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

export { app, allowedOrigins };
export default app;
