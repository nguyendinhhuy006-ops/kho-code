import { randomUUID } from 'node:crypto';
import { createDatabase } from '../server/database-sqlserver.ts';
import { legacyTables, migrateToRelational } from '../server/relational-migration.ts';
if (!process.argv.includes('--apply')) throw new Error('Use --apply after reviewing SQL-RELATIONAL.md.');
const db = createDatabase();
try {
  if (db.schema !== 'quantrikpi_app') throw new Error('Expected production application schema.');
  if ((await db.storageInfo()).mode !== 'json') throw new Error('Already using relational storage.');
  const directory = (await db.query("SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)) AS directory")).rows[0].directory;
  if (!directory) throw new Error('No SQL Server backup directory.');
  const fullBackup = `${directory.replace(/[\\/]$/, '')}\\QuanTriKPI-before-relational-${randomUUID()}.bak`;
  await db.query('BACKUP DATABASE [QuanTriKPI] TO DISK=@arg1 WITH COPY_ONLY,CHECKSUM', [fullBackup]);
  await db.query('RESTORE VERIFYONLY FROM DISK=@arg1 WITH CHECKSUM', [fullBackup]);
  console.log(JSON.stringify({ fullBackup, verified: true }));
  const report = await migrateToRelational(db, { targetSchema: 'dbo', archiveSchema: 'quantrikpi_legacy_20261110',
    backupDirectory: '.data/backups', archiveTables: legacyTables });
  console.log(JSON.stringify({ ...report, fullBackup }));
} finally { await db.close(); }
