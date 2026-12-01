import { createDatabase } from '../server/database-sqlserver.ts';
const db = createDatabase();
try {
  const tables = await db.query(`SELECT s.name AS schema_name,t.name AS table_name,t.create_date,
    COALESCE(SUM(p.rows),0) AS row_count
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
    LEFT JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN (0,1)
    GROUP BY s.name,t.name,t.create_date ORDER BY s.name,t.name`);
  const objects = await db.query(`SELECT s.name AS schema_name,o.type_desc,COUNT(*) AS object_count
    FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id
    WHERE o.is_ms_shipped=0 GROUP BY s.name,o.type_desc ORDER BY s.name,o.type_desc`);
  console.log(JSON.stringify({ applicationSchema: db.schema, tables: tables.rows, objects: objects.rows }, null, 2));
} finally { await db.close(); }
