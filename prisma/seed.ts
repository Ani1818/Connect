import 'dotenv/config';
import { prisma } from '../server/db.js';
import { seedDatabaseIfEmpty } from '../server/seed.js';
import { seedDevTestAccounts } from '../server/seed-dev.js';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.log('Production mode detected: skipping development test account seeding.');
    await seedDatabaseIfEmpty();
    return;
  }

  await seedDatabaseIfEmpty();
  const result = await seedDevTestAccounts();
  console.log('Idempotent development seed complete:', result);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
