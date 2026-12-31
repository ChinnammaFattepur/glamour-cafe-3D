import { safeErrorDetails } from '../utils/safeErrorDetails.js';

const publicMenuRoutes = new Set(['/api/menu']);
const safeHttpMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);

function safeErrorMetadata(error, req) {
  return {
    method: safeHttpMethods.has(req?.method) ? req.method : 'OTHER',
    route: typeof req?.route?.path === 'string' ? req.route.path : 'unmatched',
    ...safeErrorDetails(error),
  };
}

export function createApiErrorHandler({ log = console.error } = {}) {
  return function apiErrorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ message: 'Request body must be valid JSON.' });
    }

    const isPublicMenuRoute = publicMenuRoutes.has(req.path) || req.path.startsWith('/api/products/');
    if (isPublicMenuRoute && Number(error?.code) === 8000) {
      const route = req.path === '/api/menu' ? '/api/menu' : '/api/products';
      log('Public menu data authorization denied.', { route, code: 8000 });
      return res.status(503).json({
        code: 'MENU_DATA_UNAVAILABLE',
        retryable: false,
        message: 'Menu data is temporarily unavailable.',
      });
    }

    log('API request failed.', safeErrorMetadata(error, req));
    return res.status(500).json({ message: 'Unexpected server error.' });
  };
}
