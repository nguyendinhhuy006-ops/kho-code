import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { Pool, type PoolClient } from 'pg';

for (const name of ['.env.neon.local', '.env.local']) {
  const envPath = resolve(name);
  if (existsSync(envPath)) loadEnvFile(envPath);
}

export const schemaSQL = `
  CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id=1), json JSONB NOT NULL);
  CREATE TABLE IF NOT EXISTS credentials (user_id TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires BIGINT NOT NULL);
  CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires);
  CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, until_time BIGINT NOT NULL);
`;

const appTables = new Set(['state', 'credentials', 'sessions', 'attempts', 'attachments', 'task_attachments', 'task_email_outbox', 'task_email_assigners']);
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
export function createDatabase(connectionString = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL, schema = process.env.DATABASE_SCHEMA ?? 'public') {
  if (!connectionString) throw new Error('Thiếu DATABASE_URL. Xem server/POSTGRESQL.md để cấu hình PostgreSQL.');
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA không hợp lệ.');
  if (process.env.NODE_ENV === 'test' && !/^(test_|e2e_)/.test(schema)) throw new Error('Kiểm thử phải dùng schema test_ hoặc e2e_ riêng.');
  const pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 10_000 });
  pool.on('error', () => console.error('Kết nối PostgreSQL nhàn rỗi gặp lỗi.'));
  const context = new AsyncLocalStorage<PoolClient>();
  const table = (name: string) => {
    if (!appTables.has(name)) throw new Error('Tên bảng không được hỗ trợ.');
    return `${quote(schema)}.${quote(name)}`;
  };
  async function query(statement: string, values: unknown[] = []) {
    const qualified = statement.replace(/\{\{([a-z_]+)\}\}/g, (_, name: string) => table(name))
      .replace(/@arg(\d+)/g, (_, index: string) => `$${index}`)
      .replace(/\[([A-Za-z_][A-Za-z_0-9]*)\]/g, (_, name: string) => quote(name));
    const result = await (context.getStore() ?? pool).query(qualified, values);
    return { rows: result.rows as Record<string, unknown>[], rowCount: result.rowCount ?? result.rows.length };
  }
  const db = {
    schema, table, query,
    async initialize() {
      await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
      await db.transaction(async () => {
        await query(`CREATE TABLE IF NOT EXISTS {{state}} (id INTEGER PRIMARY KEY CHECK (id=1), json JSONB NOT NULL)`);
        await query(`CREATE TABLE IF NOT EXISTS {{credentials}} (user_id TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL)`);
        await query(`CREATE TABLE IF NOT EXISTS {{sessions}} (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires BIGINT NOT NULL)`);
        await query('CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON {{sessions}}(user_id)');
        await query('CREATE INDEX IF NOT EXISTS sessions_expires_idx ON {{sessions}}(expires)');
        await query(`CREATE TABLE IF NOT EXISTS {{attempts}} ("key" TEXT PRIMARY KEY, count INTEGER NOT NULL, until_time BIGINT NOT NULL)`);
        for (const name of ['attachments', 'task_attachments'] as const) {
          await query(`CREATE TABLE IF NOT EXISTS {{${name}}} (
            id varchar(36) PRIMARY KEY, indicator_id varchar(128) NOT NULL, file_name varchar(200) NOT NULL,
            mime_type varchar(100) NOT NULL, byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 10485760),
            uploaded_by varchar(128) NOT NULL, uploaded_at varchar(30) NOT NULL, sha256 char(64) NOT NULL, content bytea NOT NULL)`);
          await query(`CREATE INDEX IF NOT EXISTS ${name}_indicator_idx ON {{${name}}}(indicator_id)`);
        }
      });
    },
    async readStore() {
      // JSON text preserves the existing domain representation; PostgreSQL stores JSONB.
      const result = await query('SELECT json::text AS json FROM {{state}} WHERE id=1');
      return result.rows[0] ? JSON.parse(String(result.rows[0].json)) : undefined;
    },
    async writeStore(value: unknown) {
      await query('INSERT INTO {{state}}(id,json) VALUES(1,$1::jsonb) ON CONFLICT(id) DO UPDATE SET json=excluded.json', [JSON.stringify(value)]);
    },
    async setCredential(userId: string, salt: string, hash: string) {
      await query('INSERT INTO {{credentials}}(user_id,salt,hash) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET salt=excluded.salt,hash=excluded.hash', [userId, salt, hash]);
    },
    async recordFailure(key: string) {
      const now = Date.now();
      await query(`INSERT INTO {{attempts}} AS current_attempt("key",count,until_time) VALUES($1,1,$2)
        ON CONFLICT("key") DO UPDATE SET count=CASE WHEN current_attempt.until_time < $3 THEN 1 ELSE current_attempt.count+1 END,
          until_time=CASE WHEN current_attempt.until_time < $3 THEN $2 ELSE current_attempt.until_time END`, [key, now + 15 * 60_000, now]);
    },
    async transaction<T>(work: () => Promise<T>): Promise<T> {
      if (context.getStore()) return work();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // All API workers and migration share this lock. The legacy domain updates
        // the entire document, so reading and writing must be serialized together.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended(current_database() || $1, 0))', [schema]);
        const result = await context.run(client, work);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    },
    async storageInfo() { return { mode: 'json' as 'json' | 'relational', schema }; },
    async close() { await pool.end(); },
  };
  return db;
}
