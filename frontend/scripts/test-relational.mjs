import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { createDatabase } from '../server/database-sqlserver.ts';
import { migrateToRelational } from '../server/relational-migration.ts';
import { createSeed } from '../src/mocks/seed.ts';
import { defaultAccess } from '../src/shared/domain.ts';

const tag = `${Date.now()}_${process.pid}`;
async function fixture(suffix) {
  const schema = `test_rel_${tag}_${suffix}`;
  const db = createDatabase(undefined, schema);
  await db.initialize();
  const store = createSeed();
  store.access = defaultAccess();
  store.plans[0].reason = '';
  store.plans[0].strategyId = '';
  store.indicators[0].actual = 0.123456789012345;
  store.tasks[0].checklist = [{ id: 'check-1', title: 'Soạn học liệu tiếng Việt', completed: true }, { id: 'check-2', title: 'Đối chiếu minh chứng', completed: false }];
  await db.transaction(async () => {
    await db.writeStore(store);
    for (const user of store.users) {
      const salt = randomBytes(24).toString('hex');
      await db.setCredential(user.id, salt, scryptSync('KiemThu!2026-Long', salt, 64).toString('hex'));
    }
    await db.query('INSERT INTO {{sessions}} VALUES(@arg1,@arg2,@arg3)', ['a'.repeat(64), 'admin', Date.now() + 60000]);
    await db.query('INSERT INTO {{attempts}} VALUES(@arg1,@arg2,@arg3)', ['old', 2, Date.now() + 60000]);
  });
  return { db, store, targetSchema: `${schema}_data`, archiveSchema: `${schema}_old` };
}
const good = await fixture('ok');
try {
  await good.db.query(`CREATE SCHEMA [${good.targetSchema}];`);
  await good.db.query(`CREATE TABLE [${good.targetSchema}].[DonVi] (id int PRIMARY KEY, label nvarchar(100));
    CREATE TABLE [${good.targetSchema}].[TaiKhoan] (id int PRIMARY KEY, unit_id int REFERENCES [${good.targetSchema}].[DonVi](id));
    INSERT INTO [${good.targetSchema}].[DonVi] VALUES(1,N'Legacy'); INSERT INTO [${good.targetSchema}].[TaiKhoan] VALUES(1,1)`);
  const report = await migrateToRelational(good.db, { ...good, backupDirectory: '.data/backups', archiveTables: ['DonVi', 'TaiKhoan'] });
  assert.equal(report.verified, true);
  assert.deepEqual(await good.db.readStore(), good.store);
  assert.equal((await good.db.query(`SELECT * FROM [${good.archiveSchema}].[DonVi]`)).rows[0].label, 'Legacy');
  await good.db.query(`UPDATE [${good.targetSchema}].[TaiKhoan] SET HoTen=N'Đổi từ SQL' WHERE MaTaiKhoan='admin'`);
  assert.equal((await good.db.readStore()).users.find(u => u.id === 'admin').name, 'Đổi từ SQL');
  const changed = await good.db.readStore(); changed.plans[0].title = 'Đổi từ web';
  await good.db.writeStore(changed);
  assert.equal((await good.db.query(`SELECT TenKeHoach FROM [${good.targetSchema}].[KeHoach] WHERE MaKeHoach='p1'`)).rows[0].TenKeHoach, 'Đổi từ web');
  await good.db.setCredential('admin', 'b'.repeat(48), 'c'.repeat(128));
  assert.equal((await good.db.query(`SELECT MatKhauDaBam FROM [${good.targetSchema}].[vwTaiKhoanDangNhap] WHERE MaTaiKhoan='admin'`)).rows[0].MatKhauDaBam, 'c'.repeat(128));
  const before = await good.db.readStore();
  const invalid = structuredClone(before); invalid.plans[0].title = 'x'.repeat(2001);
  await assert.rejects(good.db.writeStore(invalid), /Invalid text/);
  assert.deepEqual(await good.db.readStore(), before);
  await assert.rejects(migrateToRelational(good.db, { ...good, backupDirectory: '.data/backups' }), /already applied/);
  console.log('PASS: full roundtrip, legacy archive, live SQL/web changes, password source, no silent truncation, repeat protection.');
} finally { await good.db.close(); }
const broken = await fixture('rollback');
try {
  await assert.rejects(migrateToRelational(broken.db, { ...broken, backupDirectory: '.data/backups', failBeforeCommit: true }), /Injected migration failure/);
  assert.deepEqual(await broken.db.readStore(), broken.store);
  assert.equal((await broken.db.storageInfo()).mode, 'json');
  assert.equal((await broken.db.query('SELECT 1 FROM sys.schemas WHERE name=@arg1', [broken.targetSchema])).rowCount, 0);
  assert.equal((await broken.db.query('SELECT COUNT(*) AS n FROM {{credentials}}')).rows[0].n, 7);
  console.log('PASS: transactional rollback preserves source data, credentials and storage mode.');
} finally { await broken.db.close(); }
console.log(`Retained isolated schemas: test_rel_${tag}_*`);
