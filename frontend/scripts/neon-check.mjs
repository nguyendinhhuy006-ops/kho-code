import { createDatabase } from '../server/repositories/database-postgres.ts';
const db = createDatabase();
try {
  const result = await db.query("SELECT current_database() AS database, current_schema() AS schema, current_user AS role, current_setting('server_version') AS version");
  console.log(JSON.stringify({ connected: true, ...result.rows[0] }));
} catch (error) {
  console.error(JSON.stringify({ connected: false, code: error.code ?? null, message: error.message }));
  process.exitCode = 1;
} finally { await db.close(); }
