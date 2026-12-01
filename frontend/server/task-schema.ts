import type { createDatabase } from './database.ts';

export async function initializeTaskSchema(db: ReturnType<typeof createDatabase>) {
  await db.transaction(async () => {
    const storage = await db.storageInfo();
    if (storage.mode !== 'relational') return;
    const schema = storage.schema.replaceAll(']', ']]');
    for (const [column, type] of [['TenNhom', 'nvarchar(120)'], ['ThanhVienNhom', 'nvarchar(max)'], ['MaNhiemVuCha', 'nvarchar(128)'], ['TrongSo', 'float']]) {
      await db.query(`IF COL_LENGTH(@arg1,N'${column}') IS NULL ALTER TABLE [${schema}].[NhiemVu] ADD [${column}] ${type} NULL;`, [`${storage.schema}.NhiemVu`]);
    }
    await db.query(`IF COL_LENGTH(@arg1,N'Checklist') IS NULL
      ALTER TABLE [${schema}].[NhiemVu] ADD [Checklist] nvarchar(max) NULL;`, [`${storage.schema}.NhiemVu`]);
    await db.query(`IF COL_LENGTH(@arg1,N'NgayXoa') IS NULL
      ALTER TABLE [${schema}].[NhiemVu] ADD [NgayXoa] nvarchar(50) NULL;`, [`${storage.schema}.NhiemVu`]);
  });
}
