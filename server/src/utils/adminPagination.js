export const MAX_ADMIN_PAGE = 1_000;

function positiveInteger(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function parseAdminPagination(query, { defaultLimit, maxLimit }) {
  const page = positiveInteger(query?.page, 1);
  const requestedLimit = positiveInteger(query?.limit, defaultLimit);
  if (!page || page > MAX_ADMIN_PAGE || !requestedLimit) return null;
  const limit = Math.min(requestedLimit, maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}
