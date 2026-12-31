import 'dotenv/config';
import mongoose from 'mongoose';
import { MenuItem } from '../src/models/MenuItem.js';

const databaseName = 'glamour_cafe';
const mongoUri = process.env.MONGODB_URI?.trim() || process.env.MONGO_URI?.trim();
const approvedMenu = [
  {
    id: 'signature-cold-coffee',
    name: 'Signature Cold Coffee',
    description: 'Rich, creamy, and served ice-cold. Our signature cafe blend.',
    price: 220,
    image: './assets/images/cold-brew-Photoroom.png',
  },
  {
    id: 'iced-caramel-macchiato',
    name: 'Iced Caramel Macchiato',
    description: 'Espresso with cold milk and sweet caramel drizzle.',
    price: 240,
    image: './assets/images/Iced Caramel Macchiato Café Still Life.png',
  },
  {
    id: 'classic-cappuccino',
    name: 'Classic Cappuccino',
    description: 'Rich espresso beneath silky milk and a cloud of finely textured foam.',
    price: 180,
    image: './assets/images/gallery-latte-art.png',
  },
  {
    id: 'iced-caramel-latte',
    name: 'Iced Caramel Latte',
    description: 'Cool espresso and milk layered with a warm ribbon of caramel.',
    price: 220,
    image: './assets/images/iced-caramel-latte.png',
  },
  {
    id: 'matcha-latte',
    name: 'Matcha Latte',
    description: 'Fine green tea whisked smooth and balanced with softly steamed milk.',
    price: 250,
    image: 'https://images.unsplash.com/photo-1515823064-d6e0c04616a7?auto=format&fit=crop&w=1000&q=85',
  },
  {
    id: 'traditional-masala-chai',
    name: 'Traditional Masala Chai',
    description: 'Full-bodied tea gently simmered with fragrant, warming spices.',
    price: 120,
    image: './assets/images/gallery-brewing.png',
  },
  {
    id: 'iced-mocha',
    name: 'Iced Mocha',
    description: 'Deep cocoa and espresso poured over ice for a cool, velvety finish.',
    price: 230,
    image: 'https://images.unsplash.com/photo-1461023058943-07fcbe16d735?auto=format&fit=crop&w=1000&q=85',
  },
];

async function seed() {
  if (!mongoUri) throw new Error('MONGO_URI or MONGODB_URI is required in server/.env.');
  await mongoose.connect(mongoUri, { dbName: databaseName });
  if (mongoose.connection.name !== databaseName) throw new Error('Connected database did not match glamour_cafe.');

  const existing = await MenuItem.find({ _id: { $in: approvedMenu.map((item) => item.id) } }).lean();
  const existingById = new Map(existing.map((item) => [item._id, item]));
  const operations = [];
  let skipped = 0;

  for (const item of approvedMenu) {
    const fields = { name: item.name, description: item.description, price: item.price, isActive: true };
    if (item.image) fields.image = item.image;
    const previous = existingById.get(item.id);
    const alreadyExact = previous && Object.entries(fields).every(([key, value]) => previous[key] === value);
    if (alreadyExact) {
      skipped += 1;
      continue;
    }
    operations.push({
      updateOne: {
        filter: { _id: item.id },
        update: { $set: fields },
        upsert: true,
      },
    });
  }

  const writeResult = operations.length ? await MenuItem.bulkWrite(operations, { ordered: true }) : null;
  const inserted = writeResult?.upsertedCount || 0;
  const updated = writeResult?.modifiedCount || 0;
  const postSeed = await MenuItem.find({ _id: { $in: approvedMenu.map((item) => item.id) } }).lean();
  const postById = new Map(postSeed.map((item) => [item._id, item]));
  const mismatches = approvedMenu.filter((item) => {
    const stored = postById.get(item.id);
    return !stored || stored.name !== item.name || stored.price !== item.price || stored.description !== item.description || (item.image && stored.image !== item.image);
  });
  if (postSeed.length !== approvedMenu.length || mismatches.length) {
    throw new Error(`Menu verification failed: found ${postSeed.length} of ${approvedMenu.length} approved products; ${mismatches.length} mismatched.`);
  }
  console.log(`MENU_SEED_OK;DATABASE=${databaseName};INSERTED=${inserted};UPDATED=${updated};SKIPPED=${skipped};VERIFIED=${postSeed.length}/${approvedMenu.length}`);
}

seed().catch((error) => {
  console.error(`MENU_SEED_FAILED: ${error.message}`);
  process.exitCode = 1;
}).finally(async () => {
  await mongoose.disconnect().catch(() => {});
});
