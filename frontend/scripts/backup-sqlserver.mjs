import { randomUUID } from 'node:crypto';
import { createDatabase } from '../server/database-sqlserver.ts';
const db = createDatabase();
try {
  const database = (await db.query('SELECT DB_NAME() AS name')).rows[0].name;
  if (db.schema !== 'quantrikpi_app' || database !== 'QuanTriKPI') throw new Error('Expected local application database.');
  const directory = (await db.query("SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)) AS directory")).rows[0].directory;
  if (!directory) throw new Error('No SQL Server backup directory.');
  const backup = `${directory.replace(/[\\/]$/, '')}\\QuanTriKPI-before-evidence-${randomUUID()}.bak`;
  await db.query('BACKUP DATABASE [QuanTriKPI] TO DISK=@arg1 WITH COPY_ONLY,CHECKSUM', [backup]);
  await db.query('RESTORE VERIFYONLY FROM DISK=@arg1 WITH CHECKSUM', [backup]);
  console.log(JSON.stringify({ backup, verified: true }));
} finally { await db.close(); }
