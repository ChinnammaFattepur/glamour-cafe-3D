import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { MenuItem } from '../models/MenuItem.js';
import { MenuCategory } from '../models/MenuCategory.js';
import { requireAdmin, requireAdminCsrf, requirePermission } from '../middleware/adminAuth.js';

const readMenu = requirePermission('menu:read');
const manageMenu = requirePermission('menu:manage');
const deleteMenu = requirePermission('menu:delete');

function fail(res, status, message) { return res.status(status).json({ message }); }
function validString(value, max) { return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max; }
function categoryInput(body, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Category details are required.' };
  const result = {};
  if (!partial || Object.hasOwn(body, 'name')) {
    if (!validString(body.name, 60)) return { error: 'Category name must contain 1 to 60 characters.' };
    result.name = body.name.trim(); result.nameKey = body.name.trim().toLocaleLowerCase('en');
  }
  for (const [field, max] of [['description', 180], ['image', 500]]) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== 'string' || body[field].trim().length > max) return { error: `${field} is too long.` };
      result[field] = body[field].trim();
    } else if (!partial) result[field] = '';
  }
  if (Object.hasOwn(body, 'isActive')) {
    if (typeof body.isActive !== 'boolean') return { error: 'Category status must be active or inactive.' };
    result.isActive = body.isActive;
  } else if (!partial) result.isActive = true;
  return { value: result };
}

function menuInput(body, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Menu item details are required.' };
  const result = {};
  if (!partial || Object.hasOwn(body, 'name')) {
    if (!validString(body.name, 100)) return { error: 'Item name must contain 1 to 100 characters.' };
    result.name = body.name.trim();
  }
  if (!partial || Object.hasOwn(body, 'description')) {
    if (typeof body.description !== 'string' || !body.description.trim() || body.description.trim().length > 500) return { error: 'Description must contain 1 to 500 characters.' };
    result.description = body.description.trim();
  }
  if (!partial || Object.hasOwn(body, 'price')) {
    if (typeof body.price !== 'number' || !Number.isFinite(body.price) || body.price < 0 || body.price > 1000000) return { error: 'Price must be a valid non-negative amount.' };
    result.price = Math.round(body.price * 100) / 100;
  }
  if (Object.hasOwn(body, 'image')) {
    if (typeof body.image !== 'string' || body.image.trim().length > 500) return { error: 'Image path is invalid.' };
    result.image = body.image.trim();
  } else if (!partial) result.image = '';
  if (Object.hasOwn(body, 'gallery')) {
    if (!Array.isArray(body.gallery) || body.gallery.length > 4 ||
      body.gallery.some((image) => typeof image !== 'string' || !image.trim() || image.trim().length > 500)) {
      return { error: 'Gallery must contain up to four valid additional image paths.' };
    }
    result.gallery = body.gallery.map((image) => image.trim());
    if (new Set(result.gallery).size !== result.gallery.length) {
      return { error: 'Gallery image paths must be unique.' };
    }
  }
  if (Object.hasOwn(body, 'categoryId')) {
    if (body.categoryId !== null && (typeof body.categoryId !== 'string' || body.categoryId.length > 100)) return { error: 'Category is invalid.' };
    result.categoryId = body.categoryId || null;
  } else if (!partial) result.categoryId = null;
  for (const field of ['isActive', 'isFeatured']) {
    if (Object.hasOwn(body, field)) {
      if (typeof body[field] !== 'boolean') return { error: `${field} must be a boolean value.` };
      result[field] = body[field];
    } else if (!partial) result[field] = field === 'isActive';
  }
  return { value: result };
}

export function createAdminManagementRouter({ allowedOrigins }) {
  const router = Router();
  const requireCsrf = requireAdminCsrf(allowedOrigins);
  router.use(requireAdmin);

  router.get('/menu', readMenu, async (req, res, next) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      if (req.query.search !== undefined && (typeof req.query.search !== 'string' || search.length > 100)) return fail(res, 400, 'Menu search is invalid.');
      if (search) {
        const pattern = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
        const limit = Math.min(10, Math.max(1, Number.parseInt(req.query.limit, 10) || 5));
        const [items, categories] = await Promise.all([
          MenuItem.find({ $or: [{ name: pattern }, { description: pattern }] }).sort({ name: 1 }).limit(limit).lean(),
          MenuCategory.find().select('_id name').lean(),
        ]);
        const categoryById = new Map(categories.map((category) => [category._id, category]));
        return res.json({ items: items.map((item) => ({ id: item._id, name: item.name, description: item.description, categoryId: item.categoryId || null, categoryName: categoryById.get(item.categoryId)?.name || '', isActive: item.isActive })) });
      }
      const [items, categories, total] = await Promise.all([
        MenuItem.find().sort({ createdAt: -1, name: 1 }).lean(),
        MenuCategory.find().sort({ name: 1 }).lean(),
        MenuItem.countDocuments(),
      ]);
      const categoryById = new Map(categories.map((category) => [category._id, category]));
      return res.json({
        items: items.map((item) => ({ id: item._id, name: item.name, description: item.description, price: item.price, image: item.image || '', ...(Array.isArray(item.gallery) && item.gallery.length ? { gallery: item.gallery } : {}), categoryId: item.categoryId || null, categoryName: categoryById.get(item.categoryId)?.name || '', isActive: item.isActive, isFeatured: Boolean(item.isFeatured), createdAt: item.createdAt })),
        summary: { totalItems: total, activeItems: items.filter((item) => item.isActive).length, inactiveItems: items.filter((item) => !item.isActive).length, featuredItems: items.filter((item) => item.isFeatured).length },
      });
    } catch (error) { return next(error); }
  });

  router.post('/menu', requireCsrf, manageMenu, async (req, res, next) => {
    const parsed = menuInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    try {
      if (parsed.value.categoryId && !await MenuCategory.exists({ _id: parsed.value.categoryId })) return fail(res, 400, 'Choose an existing category.');
      const item = await MenuItem.create({ _id: randomUUID(), ...parsed.value });
      return res.status(201).json({ item: { id: item._id, name: item.name, description: item.description, price: item.price, image: item.image || '', ...(Array.isArray(item.gallery) && item.gallery.length ? { gallery: item.gallery } : {}), categoryId: item.categoryId, isActive: item.isActive, isFeatured: item.isFeatured, createdAt: item.createdAt } });
    } catch (error) { if (error.code === 11000) return fail(res, 409, 'That menu item already exists.'); return next(error); }
  });

  router.patch('/menu/:id', requireCsrf, manageMenu, async (req, res, next) => {
    const parsed = menuInput(req.body, true);
    if (parsed.error || !Object.keys(parsed.value || {}).length) return fail(res, 400, parsed.error || 'Provide at least one menu item field.');
    try {
      if (parsed.value.categoryId && !await MenuCategory.exists({ _id: parsed.value.categoryId })) return fail(res, 400, 'Choose an existing category.');
      const item = await MenuItem.findByIdAndUpdate(req.params.id, { $set: parsed.value }, { new: true, runValidators: true });
      if (!item) return fail(res, 404, 'Menu item not found.');
      return res.json({ item: { id: item._id, name: item.name, description: item.description, price: item.price, image: item.image || '', ...(Array.isArray(item.gallery) && item.gallery.length ? { gallery: item.gallery } : {}), categoryId: item.categoryId || null, isActive: item.isActive, isFeatured: Boolean(item.isFeatured), createdAt: item.createdAt } });
    } catch (error) { return next(error); }
  });

  router.delete('/menu/:id', requireCsrf, deleteMenu, async (req, res, next) => {
    try {
      const item = await MenuItem.findByIdAndDelete(req.params.id);
      if (!item) return fail(res, 404, 'Menu item not found.');
      return res.status(204).end();
    } catch (error) { return next(error); }
  });

  router.get('/categories', readMenu, async (_req, res, next) => {
    try {
      const [categories, totalItems] = await Promise.all([MenuCategory.find().sort({ name: 1 }).lean(), MenuItem.countDocuments()]);
      const counts = await MenuItem.aggregate([{ $match: { categoryId: { $type: 'string' } } }, { $group: { _id: '$categoryId', count: { $sum: 1 } } }]);
      const countById = new Map(counts.map((entry) => [entry._id, entry.count]));
      return res.json({ categories: categories.map((category) => ({ id: category._id, name: category.name, description: category.description || '', image: category.image || '', isActive: category.isActive, itemCount: countById.get(category._id) || 0, createdAt: category.createdAt })), summary: { totalCategories: categories.length, activeCategories: categories.filter((category) => category.isActive).length, inactiveCategories: categories.filter((category) => !category.isActive).length, totalItems, unassignedItems: totalItems - [...countById.values()].reduce((sum, count) => sum + count, 0) } });
    } catch (error) { return next(error); }
  });

  router.post('/categories', requireCsrf, manageMenu, async (req, res, next) => {
    const parsed = categoryInput(req.body);
    if (parsed.error) return fail(res, 400, parsed.error);
    try {
      const category = await MenuCategory.create({ _id: randomUUID(), ...parsed.value });
      return res.status(201).json({ category: { id: category._id, name: category.name, description: category.description, image: category.image, isActive: category.isActive, itemCount: 0, createdAt: category.createdAt } });
    } catch (error) { if (error.code === 11000) return fail(res, 409, 'A category with that name already exists.'); return next(error); }
  });

  router.patch('/categories/:id', requireCsrf, manageMenu, async (req, res, next) => {
    const parsed = categoryInput(req.body, true);
    if (parsed.error || !Object.keys(parsed.value || {}).length) return fail(res, 400, parsed.error || 'Provide at least one category field.');
    try {
      const category = await MenuCategory.findByIdAndUpdate(req.params.id, { $set: parsed.value }, { new: true, runValidators: true });
      if (!category) return fail(res, 404, 'Category not found.');
      const itemCount = await MenuItem.countDocuments({ categoryId: category._id });
      return res.json({ category: { id: category._id, name: category.name, description: category.description, image: category.image, isActive: category.isActive, itemCount, createdAt: category.createdAt } });
    } catch (error) { if (error.code === 11000) return fail(res, 409, 'A category with that name already exists.'); return next(error); }
  });

  router.delete('/categories/:id', requireCsrf, deleteMenu, async (req, res, next) => {
    try {
      const assigned = await MenuItem.countDocuments({ categoryId: req.params.id });
      if (assigned) return fail(res, 409, `Reassign ${assigned} menu item${assigned === 1 ? '' : 's'} before deleting this category.`);
      const category = await MenuCategory.findByIdAndDelete(req.params.id);
      if (!category) return fail(res, 404, 'Category not found.');
      return res.status(204).end();
    } catch (error) { return next(error); }
  });

  return router;
}

export { categoryInput, menuInput };
