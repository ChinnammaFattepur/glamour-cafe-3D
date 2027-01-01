import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createProductsRouter } from '../src/routes/products.js';

const products = [
  { _id: 'featured-coffee', name: 'Featured Coffee', description: 'House espresso', price: 180, image: '/assets/coffee.jpg', gallery: ['/assets/coffee-closeup.jpg'], categoryId: 'coffee', isFeatured: true, isActive: true },
  { _id: 'inactive-coffee', name: 'Unavailable Coffee', description: 'Not orderable', price: 200, categoryId: 'coffee', isFeatured: true, isActive: false },
  { _id: 'regular-coffee', name: 'Regular Coffee', description: 'Not featured', price: 160, categoryId: 'coffee', isFeatured: false, isActive: true },
];
const categories = [{ _id: 'coffee', name: 'Coffee', isActive: true }];

function queryResult(value) {
  return {
    sort() { return this; },
    select() { return this; },
    lean() { return Promise.resolve(value); },
  };
}

async function startApi(t, { productRecords = products } = {}) {
  let menuFindCalls = 0;
  const menuItems = {
    find(filter) {
      menuFindCalls += 1;
      const matches = productRecords.filter((item) =>
        item.isActive === filter.isActive &&
        filter.$or.some((clause) =>
          clause.isFeatured === true
            ? item.isFeatured === true
            : clause.isFeatured.$exists === false && item.isFeatured === undefined) &&
        (!filter.categoryId || item.categoryId === filter.categoryId));
      return queryResult(matches);
    },
    findOne(filter) {
      return queryResult(productRecords.find((item) => item._id === filter._id && item.isActive === filter.isActive) || null);
    },
  };
  const menuCategories = {
    find(filter) {
      return queryResult(categories.filter((category) => category.isActive === filter.isActive));
    },
    findOne(filter) {
      return queryResult(categories.find((category) => category._id === filter._id && category.isActive === filter.isActive) || null);
    },
  };
  const app = express();
  app.use('/api/products', createProductsRouter({ menuItems, menuCategories }));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/api/products`,
    get menuFindCalls() { return menuFindCalls; },
  };
}

test('featured products include only featured and available records with configured category labels', async (t) => {
  const api = await startApi(t);
  const response = await fetch(`${api.baseUrl}/featured`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    products: [{
      id: 'featured-coffee',
      name: 'Featured Coffee',
      description: 'House espresso',
      price: 180,
      image: '/assets/coffee.jpg',
      gallery: ['/assets/coffee-closeup.jpg'],
      categoryId: 'coffee',
      categoryName: 'Coffee',
      isFeatured: true,
      isAvailable: true,
    }],
  });
  assert.equal(api.menuFindCalls, 1);
});

test('featured products can be filtered by category and reject malformed category values', async (t) => {
  const api = await startApi(t);
  const filtered = await fetch(`${api.baseUrl}/featured?category=coffee`);
  assert.equal((await filtered.json()).products.length, 1);
  const invalid = await fetch(`${api.baseUrl}/featured?category=`);
  assert.equal(invalid.status, 400);
});

test('featured endpoint includes active legacy records without a featured flag and preserves their image', async (t) => {
  const legacyProduct = {
    _id: 'legacy-latte', name: 'Legacy Latte', description: 'Classic milk coffee', price: 240,
    image: './assets/images/gallery-latte-art.png', isActive: true,
  };
  const api = await startApi(t, { productRecords: [...products, legacyProduct] });
  const response = await fetch(`${api.baseUrl}/featured`);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).products, [{
    id: 'featured-coffee',
    name: 'Featured Coffee',
    description: 'House espresso',
    price: 180,
    image: '/assets/coffee.jpg',
    gallery: ['/assets/coffee-closeup.jpg'],
    categoryId: 'coffee',
    categoryName: 'Coffee',
    isFeatured: true,
    isAvailable: true,
  }, {
    id: 'legacy-latte',
    name: 'Legacy Latte',
    description: 'Classic milk coffee',
    price: 240,
    image: './assets/images/gallery-latte-art.png',
    categoryId: null,
    categoryName: '',
    isFeatured: true,
    isAvailable: true,
  }]);
});

test('featured endpoint returns a real empty list without querying all active menu products', async (t) => {
  const api = await startApi(t, { productRecords: [] });
  const response = await fetch(`${api.baseUrl}/featured`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { products: [] });
  assert.equal(api.menuFindCalls, 1);
});

test('product details do not expose unavailable or missing menu records', async (t) => {
  const api = await startApi(t);
  const available = await fetch(`${api.baseUrl}/featured-coffee`);
  assert.equal(available.status, 200);
  const product = (await available.json()).product;
  assert.equal(product.isAvailable, true);
  assert.deepEqual(product.gallery, ['/assets/coffee-closeup.jpg']);
  const unavailable = await fetch(`${api.baseUrl}/inactive-coffee`);
  assert.equal(unavailable.status, 404);
  const missing = await fetch(`${api.baseUrl}/missing`);
  assert.equal(missing.status, 404);
});
