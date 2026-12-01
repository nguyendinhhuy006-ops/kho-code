import { createDatabase } from '../server/database-sqlserver.ts';
const db = createDatabase();
try {
  for (const [name, sql] of Object.entries({
    columns: `SELECT t.name AS table_name,c.name AS column_name,ty.name AS data_type,c.max_length,c.is_nullable,c.is_identity,dc.definition AS default_value
      FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
      JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id
      LEFT JOIN sys.default_constraints dc ON dc.object_id=c.default_object_id
      WHERE s.name='dbo' ORDER BY t.name,c.column_id`,
    foreignKeys: `SELECT fk.name,OBJECT_NAME(fk.parent_object_id) AS parent_table,pc.name AS parent_column,
      OBJECT_NAME(fk.referenced_object_id) AS referenced_table,rc.name AS referenced_column
      FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id=fk.object_id
      JOIN sys.columns pc ON pc.object_id=fkc.parent_object_id AND pc.column_id=fkc.parent_column_id
      JOIN sys.columns rc ON rc.object_id=fkc.referenced_object_id AND rc.column_id=fkc.referenced_column_id`,
    dependencies: `SELECT OBJECT_SCHEMA_NAME(referencing_id) AS schema_name,OBJECT_NAME(referencing_id) AS object_name,referenced_entity_name
      FROM sys.sql_expression_dependencies WHERE referenced_schema_name='dbo'`,
    tableCounts: `SELECT s.name AS schema_name,t.name,SUM(p.rows) AS rows FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
      JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN(0,1) GROUP BY s.name,t.name ORDER BY s.name,t.name`,
  })) console.log(JSON.stringify({ [name]: (await db.query(sql)).rows }));
  const state = await db.readStore();
  console.log(JSON.stringify({ entityKeys: Object.fromEntries(Object.entries(state).filter(([,v]) => Array.isArray(v))
    .map(([k,v]) => [k, { count: v.length, keys: [...new Set(v.flatMap(row => Object.keys(row)))] }])),
    accessKeys: state.access ? Object.keys(state.access) : [] }));
} finally { await db.close(); }
