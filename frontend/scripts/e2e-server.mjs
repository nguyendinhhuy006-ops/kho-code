import { randomBytes, scryptSync } from 'node:crypto';
import { createDatabase } from '../server/database.ts';
import { createSeed } from '../src/mocks/seed.ts';
import { migrateToRelational } from '../server/relational-migration.ts';

if (process.env.E2E_RELATIONAL !== '1' || process.env.NODE_ENV !== 'test' || !/^e2e_\d+$/.test(process.env.DATABASE_SCHEMA ?? '')) {
  throw new Error('This launcher is only for isolated relational E2E tests.');
}
const db = createDatabase();
try {
  await db.initialize();
  const seed = createSeed();
  await db.writeStore(seed);
  for (const user of seed.users) {
    const salt = randomBytes(24).toString('hex');
    await db.setCredential(user.id, salt, scryptSync('KiemThu!2026-Long', salt, 64).toString('hex'));
  }
  await migrateToRelational(db, { targetSchema: `${db.schema}_data`, archiveSchema: `${db.schema}_old`, backupDirectory: '.data/backups' });
} finally { await db.close(); }
await import('./dev.mjs');
