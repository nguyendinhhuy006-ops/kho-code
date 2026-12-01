import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createDatabase } from '../server/database-sqlserver.ts';

const schemas = [
  'e2e_1793803974336', 'e2e_1793803991985',
  'test_api_1793803835667_25308', 'test_api_1793803866795_26476',
  'test_broken_1793803960667_24204', 'test_migration_1793803960667_24204',
  'test_probe_1793803686638',
];
const tables = ['attempts', 'credentials', 'sessions', 'state'];
const quote = name => `[${name.replaceAll(']', ']]')}]`;
const db = createDatabase();
const stamp = new Date().toISOString().replaceAll(':', '-');
async function protectedDigest() {
  const list = (await db.query(`SELECT s.name AS s,t.name AS t FROM sys.tables t
    JOIN sys.schemas s ON s.schema_id=t.schema_id
    WHERE s.name IN ('dbo','quantrikpi_app') ORDER BY s.name,t.name`)).rows;
  const result = [];
  for (const { s, t } of list) {
    const rows = (await db.query(`SELECT * FROM ${quote(s)}.${quote(t)}`)).rows;
    const serialized = rows.map(row => JSON.stringify(row)).sort();
    result.push({ schema: s, table: t, count: rows.length,
      sha256: createHash('sha256').update(JSON.stringify(serialized)).digest('hex') });
  }
  return result;
}
try {
  await db.transaction(async () => {
    const before = await protectedDigest();
    const backup = {};
    for (const schema of schemas) {
      assert.notEqual(schema, db.schema);
      const objects = (await db.query(`SELECT o.name,o.type FROM sys.objects o
        JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE s.name=@arg1`, [schema])).rows;
      assert.equal(objects.filter(o => o.type.trim() === 'U').length, 4, `Unexpected tables: ${schema}`);
      assert(objects.every(o => ['U', 'PK', 'C'].includes(o.type.trim())), `Unexpected objects: ${schema}`);
      backup[schema] = {};
      for (const table of tables) {
        backup[schema][table] = (await db.query(`SELECT * FROM ${quote(schema)}.${quote(table)}`)).rows;
      }
    }
    const backupPath = `.data/backups/sql-test-cleanup-${stamp}.json`;
    writeFileSync(backupPath, JSON.stringify({ schemas, data: backup }, null, 2), { flag: 'wx' });
    for (const schema of schemas) {
      for (const table of tables) await db.query(`DROP TABLE ${quote(schema)}.${quote(table)}`);
      await db.query(`DROP SCHEMA ${quote(schema)}`);
    }
    const after = await protectedDigest();
    assert.deepEqual(after, before, 'Protected tables changed; rolling back');
    const remaining = (await db.query('SELECT name FROM sys.schemas')).rows.map(r => r.name);
    assert(schemas.every(s => !remaining.includes(s)));
    const report = { deletedSchemas: schemas, deletedTables: 28, backupPath, protectedTables: after, verified: true };
    writeFileSync(`.data/backups/sql-test-cleanup-report-${stamp}.json`, JSON.stringify(report, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ deletedSchemas: schemas, deletedTables: 28, backupPath,
      protectedTablesVerified: after.length, verified: true }));
  });
  console.log('Transaction committed.');
} finally { await db.close(); }
