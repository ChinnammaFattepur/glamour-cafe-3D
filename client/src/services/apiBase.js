function normalizeApiBase(value) {
  const configured = typeof value === 'string' ? value.trim() : '';
  if (!configured) return '/api';

  if (configured.startsWith('/') && !configured.startsWith('//')) {
    return configured.replace(/\/+$/, '') || '/api';
  }

  try {
    const url = new URL(configured);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '/api';
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '') || '/api';
  } catch {
    return '/api';
  }
}

export const apiBase = normalizeApiBase(import.meta.env?.VITE_API_URL);
