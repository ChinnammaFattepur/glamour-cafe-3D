import { Router } from 'express';
import { MenuItem } from '../models/MenuItem.js';
import { MenuCategory } from '../models/MenuCategory.js';

function serializeProduct(item, categories) {
  return {
    id: item._id,
    name: item.name,
    description: item.description,
    price: item.price,
    image: item.image || '',
    ...(Array.isArray(item.gallery) && item.gallery.length ? { gallery: item.gallery } : {}),
    categoryId: item.categoryId || null,
    categoryName: categories.get(item.categoryId) || '',
    isFeatured: item.isFeatured === true || item.isFeatured === undefined,
    isAvailable: Boolean(item.isActive),
  };
}

export function createProductsRouter({ menuItems = MenuItem, menuCategories = MenuCategory } = {}) {
  const router = Router();

  router.get('/featured', async (req, res, next) => {
    if (Object.hasOwn(req.query, 'category') &&
      (typeof req.query.category !== 'string' || !req.query.category.trim() || req.query.category.trim().length > 100)) {
      return res.status(400).json({ message: 'Category is invalid.' });
    }

    try {
      const categoryId = req.query.category?.trim();
      const featuredFilter = {
        isActive: true,
        $or: [{ isFeatured: true }, { isFeatured: { $exists: false } }],
      };
      if (categoryId) {
        featuredFilter.categoryId = categoryId;
      }
      const [items, categories] = await Promise.all([
        menuItems.find(featuredFilter).sort({ name: 1, _id: 1 }).lean(),
        menuCategories.find({ isActive: true }).select('_id name').lean(),
      ]);
      const categoryNames = new Map(categories.map((category) => [category._id, category.name]));
      return res.json({ products: items.map((item) => serializeProduct(item, categoryNames)) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const item = await menuItems.findOne({ _id: req.params.id, isActive: true }).lean();
      if (!item) return res.status(404).json({ message: 'Product not found.' });
      const category = item.categoryId
        ? await menuCategories.findOne({ _id: item.categoryId, isActive: true }).select('_id name').lean()
        : null;
      return res.json({ product: serializeProduct(item, new Map(category ? [[category._id, category.name]] : [])) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
