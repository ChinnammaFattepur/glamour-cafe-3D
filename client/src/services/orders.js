const apiBase = (import.meta.env?.VITE_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '');

async function request(path, options) {
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, options);
  } catch {
    throw new Error('The cafe service could not be reached. Check your connection and try again.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status >= 500
      ? 'The cafe service is temporarily unavailable. Please try again shortly.'
      : response.status === 404
        ? data.message || 'That order could not be found. Check the order ID and try again.'
        : response.status === 400
          ? data.message || 'Please check your order details and try again.'
          : data.message || 'The request could not be completed. Please try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function fetchMenu() {
  const data = await request('/menu');
  if (!Array.isArray(data.menu)) throw new Error('The menu could not be loaded right now. Please try again.');
  return data.menu;
}

export async function createOrder(order, idempotencyKey) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(typeof idempotencyKey === 'string' ? idempotencyKey : '')) {
    const error = new Error('A secure checkout key is required. Please try again.');
    error.status = 400;
    throw error;
  }
  const data = await request('/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(order),
  });
  if (!data.order?.id) throw new Error('The cafe did not return an order confirmation. Please contact the cafe before retrying.');
  return data.order;
}

export async function getOrder(id) {
  const data = await request(`/orders/${encodeURIComponent(id)}`);
  if (!data.order?.id) throw new Error('Order details could not be loaded.');
  return data.order;
}
