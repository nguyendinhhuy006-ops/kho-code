import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { createDatabase as createSqlServer } from '../server/repositories/database-sqlserver.ts';
import { createDatabase as createPostgres } from '../server/repositories/database-postgres.ts';

if (existsSync('.env.sqlserver.local')) loadEnvFile('.env.sqlserver.local');
if (existsSync('.env.neon.local')) loadEnvFile('.env.neon.local');
const source = createSqlServer(process.env.SQLSERVER_CONNECTION_STRING, process.env.SQLSERVER_SCHEMA ?? 'quantrikpi_app');
const target = createPostgres(process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL, process.env.DATABASE_SCHEMA ?? 'public');
const fail = message => { throw new Error(message); };

try {
  if (!process.env.SQLSERVER_CONNECTION_STRING) fail('Thiếu SQLSERVER_CONNECTION_STRING trong .env.sqlserver.local.');
  if (!process.env.NEON_DATABASE_URL && !process.env.DATABASE_URL) fail('Thiếu NEON_DATABASE_URL trong .env.neon.local.');

  const existingTables = await target.query(`SELECT table_name FROM information_schema.tables
    WHERE table_schema=$1 AND table_type='BASE TABLE' ORDER BY table_name`, [target.schema]);
  if (existingTables.rowCount) fail('Neon không trống; dừng di trú để tránh ghi đè dữ liệu hiện có.');

  const store = await source.readStore();
  if (!store) fail('SQL Server chưa có dữ liệu ứng dụng trong schema được chọn.');
  const credentials = await source.query('SELECT user_id,salt,hash FROM {{credentials}}');
  const evidence = [];
  for (const [kind, tableName] of [['indicator', 'attachments'], ['task', 'task_attachments']]) {
    const exists = await source.query('SELECT OBJECT_ID(@arg1,\'U\') AS object_id', [`${source.schema}.${tableName}`]);
    if (!exists.rows[0]?.object_id) continue;
    const rows = await source.query(`SELECT id,indicator_id,file_name,mime_type,byte_size,uploaded_by,uploaded_at,sha256,content FROM [${source.schema}].[${tableName}]`);
    evidence.push(...rows.rows.map(row => ({ kind, ...row })));
  }

  await target.initialize();
  const targetCount = await target.query('SELECT COUNT(*)::int AS count FROM {{state}}');
  if (targetCount.rows[0].count !== 0) fail('Neon đã có state; không thực hiện ghi đè.');
  await target.transaction(async () => {
    await target.writeStore(store);
    for (const row of credentials.rows) await target.setCredential(row.user_id, row.salt, row.hash);
    for (const row of evidence) {
      const table = target.table(row.kind === 'task' ? 'task_attachments' : 'attachments');
      await target.query(`INSERT INTO ${table}(id,indicator_id,file_name,mime_type,byte_size,uploaded_by,uploaded_at,sha256,content)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [row.id, row.indicator_id, row.file_name, row.mime_type, row.byte_size,
        row.uploaded_by, row.uploaded_at, row.sha256, row.content]);
    }
  });

  const verifyStore = await target.readStore();
  const verifiedCredentials = await target.query('SELECT COUNT(*)::int AS count FROM {{credentials}}');
  const verifiedEvidence = await target.query('SELECT (SELECT COUNT(*) FROM {{attachments}})::int + (SELECT COUNT(*) FROM {{task_attachments}})::int AS count');
  if (!isDeepStrictEqual(verifyStore, store) || verifiedCredentials.rows[0].count !== credentials.rowCount || verifiedEvidence.rows[0].count !== evidence.length) {
    fail('Đối chiếu sau di trú không khớp. Dữ liệu nguồn SQL Server vẫn được giữ nguyên.');
  }
  console.log(JSON.stringify({ migrated: true, storeVersion: store.version, credentialCount: credentials.rowCount, evidenceCount: evidence.length,
    sourcePreserved: true, sessionsMigrated: false }));
} finally {
  await Promise.allSettled([source.close(), target.close()]);
}
