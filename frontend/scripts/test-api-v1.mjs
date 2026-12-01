import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createDatabase } from '../server/database-sqlserver.ts';
import { createSeed } from '../src/mocks/seed.ts';
import { randomBytes, scryptSync } from 'node:crypto';
import { migrateToRelational } from '../server/relational-migration.ts';

// Retain the isolated database for inspection; never touch the application database.
mkdirSync(resolve('.data'), { recursive: true });
const dataDir = mkdtempSync(resolve('.data/api-v1-'));
const schema = `test_api_${Date.now()}_${process.pid}`;
if (process.env.TEST_RELATIONAL === '1') {
  const db = createDatabase(undefined, schema);
  try {
    await db.initialize();
    const seed = createSeed();
    await db.writeStore(seed);
    for (const user of seed.users) {
      const salt = randomBytes(24).toString('hex');
      await db.setCredential(user.id, salt, scryptSync('KiemThu!2026-Long', salt, 64).toString('hex'));
    }
    await migrateToRelational(db, { targetSchema: `${schema}_data`, archiveSchema: `${schema}_old`, backupDirectory: '.data/backups' });
  } finally { await db.close(); }
}
const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
const port = probe.address().port; await new Promise(r => probe.close(r));
const child = spawn(process.execPath, ['server/index.ts'], { env: { ...process.env, NODE_ENV: 'test', DATABASE_SCHEMA: schema, API_PORT: String(port), API_DATA_DIR: dataDir }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let output = ''; child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
let second;
const base = `http://127.0.0.1:${port}`;
async function request(path, cookie, method = 'GET', input) {
  const response = await fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(input ? { 'Content-Type': 'application/json' } : {}) }, body: input ? JSON.stringify(input) : undefined });
  return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0], requestId: response.headers.get('x-request-id') };
}
try {
  let ready = false;
  for (let n = 0; n < 100; n++) {
    if (child.exitCode !== null) throw new Error(output);
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(ready, output);
  assert.equal((await request('/api/v1/plans')).status, 401);
  const login = async email => { const r = await request('/api/auth/login', null, 'POST', { email, password: 'KiemThu!2026-Long' }); assert.equal(r.status, 200); return r.cookie; };
  const tdv = await login('tdv@quantrikpi.local'); const bgh = await login('bgh@quantrikpi.local'); const other = await login('tdv.kt@quantrikpi.local');
  assert.equal((await request('/api/v1/me', tdv)).body.user.role, 'TDV');
  const list = await request('/api/v1/plans?pageSize=1', tdv);
  assert.equal(list.status, 200); assert.equal(list.body.items.length, 1); assert.ok(list.body.total > 1);
  assert.equal((await request('/api/v1/plans?pageSize=101', tdv)).status, 422);
  assert.equal((await request('/api/v1/plans/p3', tdv)).status, 404);
  const created = await request('/api/v1/plans', tdv, 'POST', { title: 'API v1 integration', yearId: '2026', objective: 'Kiểm chứng API', deliverables: 'Biên bản', startDate: '2026-11-01', endDate: '2026-12-01', unitId: 'kt', status: 'approved' });
  assert.equal(created.status, 200);
  const plan = created.body.data.plans.find(p => p.title === 'API v1 integration');
  assert.equal(plan.status, 'draft'); assert.equal(plan.unitId, 'cntt');
  assert.equal((await request(`/api/v1/plans/${plan.id}`, other)).status, 404);
  const path = `/api/v1/plans/${plan.id}`;
  let version = (await request(path, tdv)).body.item.version;
  assert.equal((await request(path, tdv, 'PATCH', { title: 'Missing version' })).status, 422);
  const results = await Promise.all(['First update', 'Second update'].map(title => request(path, tdv, 'PATCH', { version, title })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const conflict = results.find(r => r.status === 409); assert.equal(conflict.body.code, 'VERSION_CONFLICT'); assert.equal(conflict.body.requestId, conflict.requestId);
  version = (await request(path, tdv)).body.item.version;
  assert.equal((await request(path + '/review', bgh, 'POST', { version, approved: 'false' })).status, 422);
  assert.equal((await request(path + '/submit', tdv, 'POST', { version })).status, 200);
  version = (await request(path, bgh)).body.item.version;
  assert.equal((await request(path + '/review', tdv, 'POST', { version, approved: true })).status, 403);
  assert.equal((await request(path + '/review', bgh, 'POST', { version, approved: true })).status, 200);
  assert.equal((await request(path, tdv)).body.item.status, 'approved');
  const legacy = await request('/api/session', tdv); assert.equal(legacy.status, 200);
  assert.ok(legacy.body.data.logs.some(l => l.entityId === plan.id && l.action === 'plan.review'));
  // Two API processes must share a lock in SQL Server, not an in-memory mutex.
  const otherProbe = createServer(); otherProbe.listen(0, '127.0.0.1'); await once(otherProbe, 'listening');
  const otherPort = otherProbe.address().port; await new Promise(r => otherProbe.close(r));
  second = spawn(process.execPath, ['server/index.ts'], { env: { ...process.env, NODE_ENV: 'test', DATABASE_SCHEMA: schema, API_PORT: String(otherPort), API_DATA_DIR: dataDir }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  second.stdout.on('data', d => { output += d; }); second.stderr.on('data', d => { output += d; });
  let secondReady = false;
  for (let n = 0; n < 100; n++) {
    if (second.exitCode !== null) throw new Error(output);
    try { if ((await fetch(`http://127.0.0.1:${otherPort}/api/health`)).ok) { secondReady = true; break; } } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(secondReady, output);
  const draftResult = await request('/api/v1/plans', tdv, 'POST', { title: 'Cross worker', yearId: '2026' });
  const draft = draftResult.body.data.plans.find(p => p.title === 'Cross worker');
  const draftPath = `/api/v1/plans/${draft.id}`;
  version = (await request(draftPath, tdv)).body.item.version;
  const concurrent = await Promise.all([
    request(draftPath, tdv, 'PATCH', { version, title: 'Worker one' }),
    fetch(`http://127.0.0.1:${otherPort}${draftPath}`, { method: 'PATCH', headers: { cookie: tdv, 'Content-Type': 'application/json' }, body: JSON.stringify({ version, title: 'Worker two' }) }),
  ]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 409]);
  if (process.env.TEST_RELATIONAL === '1') {
    const relationalDb = createDatabase(undefined, schema);
    try {
      const info = await relationalDb.storageInfo();
      assert.equal(info.mode, 'relational');
      await relationalDb.query(`UPDATE [${info.schema}].[KeHoach] SET TenKeHoach=@arg1 WHERE MaKeHoach=@arg2`, ['Changed directly in SQL', draft.id]);
      const sqlChanged = await request(draftPath, tdv);
      assert.equal(sqlChanged.body.item.title, 'Changed directly in SQL');
      const webChanged = await request(draftPath, tdv, 'PATCH', { version: sqlChanged.body.item.version, title: 'Changed through API' });
      assert.equal(webChanged.status, 200);
      assert.equal((await relationalDb.query(`SELECT TenKeHoach FROM [${info.schema}].[KeHoach] WHERE MaKeHoach=@arg1`, [draft.id])).rows[0].TenKeHoach, 'Changed through API');
      console.log('Relational API: PASS — SQL edit visible through API and API edit persisted to relational table.');
    } finally { await relationalDb.close(); }
  }
  const gv = await login('giangvien@quantrikpi.local');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
  const upload = async (cookie, indicatorId, files, extraHeaders = {}, actual = 3) => {
    const form = new FormData(); form.append('actual', String(actual)); form.append('evidence', '');
    for (const file of files) form.append('files', new Blob([file.content]), file.name);
    const response = await fetch(`${base}/api/indicators/${indicatorId}/result`, { method: 'POST', headers: { ...(cookie ? { cookie } : {}), ...extraHeaders }, body: form });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await upload(null, 'i1', [])).status, 401);
  assert.equal((await upload(gv, 'i4', [])).status, 404);
  assert.equal((await upload(gv, 'i1', [], { origin: 'https://untrusted.example' })).status, 403);
  const saved = await upload(gv, 'i1', [{ name: 'Ảnh học liệu.png', content: png }, { name: 'Biên bản.pdf', content: pdf }]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.indicators.find(item => item.id === 'i1').actual, 3);
  const attachmentList = await request('/api/indicators/i1/attachments', tdv);
  assert.equal(attachmentList.status, 200); assert.equal(attachmentList.body.items.length, 2);
  assert.ok(attachmentList.body.items.some(file => file.name === 'Ảnh học liệu.png'));
  const image = attachmentList.body.items.find(file => file.mimeType === 'image/png');
  const imageResponse = await fetch(`${base}/api/evidence/${image.id}`, { headers: { cookie: gv } });
  assert.equal(imageResponse.status, 200); assert.match(imageResponse.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), png);
  const preview = await fetch(`${base}/api/evidence/${image.id}?preview=1`, { headers: { cookie: bgh } });
  assert.equal(preview.status, 200); assert.match(preview.headers.get('content-disposition'), /^inline;/);
  assert.equal((await request(`/api/evidence/${image.id}`, other)).status, 404);
  assert.equal((await request(`/api/evidence/${image.id}`)).status, 401);
  assert.equal((await upload(gv, 'i1', [{ name: 'fake.png', content: Buffer.from('Not an image') }], {}, 8)).status, 400);
  assert.equal((await upload(gv, 'i1', [{ name: 'program.exe', content: png }])).status, 400);
  assert.equal((await upload(gv, 'i1', [{ name: 'oversize.txt', content: Buffer.alloc(3 * 1024 * 1024 + 1, 65) }])).status, 413);
  assert.equal((await upload(gv, 'i1', Array.from({ length: 6 }, (_, n) => ({ name: `${n}.png`, content: png })))).status, 400);
  assert.equal((await request('/api/indicators/i1/attachments', gv)).body.items.length, 2);
  assert.equal((await request('/api/session', gv)).body.data.indicators.find(item => item.id === 'i1').actual, 3);
  const quotaUploads = await Promise.all([0, 1].map(batch => upload(gv, 'i1', Array.from({ length: 4 }, (_, n) => ({ name: `quota-${batch}-${n}.png`, content: png })))));
  assert.deepEqual(quotaUploads.map(result => result.status), [200, 200]);
  assert.equal((await request('/api/indicators/i1/attachments', gv)).body.items.length, 10);
  assert.equal((await upload(gv, 'i1', [{ name: 'exceeds-quota.png', content: png }], {}, 99)).status, 400);
  assert.equal((await request('/api/session', gv)).body.data.indicators.find(item => item.id === 'i1').actual, 3);
  assert.equal((await request('/api/commands', tdv, 'POST', { type: 'indicator.submit', id: 'i1' })).status, 200);
  assert.equal((await upload(gv, 'i1', [{ name: 'late.png', content: png }])).status, 409);
  assert.equal((await request('/api/commands', bgh, 'POST', { type: 'indicator.review', id: 'i1', published: true })).status, 200);
  assert.equal((await request('/api/indicators/i1/attachments', bgh)).body.items.length, 10);
  console.log('Evidence API: PASS — PNG/PDF and Unicode names, exact binary download, visibility/auth/origin, spoof/size/count rejection, atomic result, file-only evidence submission and publication.');
  // A failed login returns 401 but must commit the throttle counters.
  for (let n = 0; n < 10; n++) assert.equal((await request('/api/auth/login', null, 'POST', { email: 'missing@quantrikpi.local', password: 'wrong-password' })).status, 401);
  assert.equal((await request('/api/auth/login', null, 'POST', { email: 'missing@quantrikpi.local', password: 'wrong-password' })).status, 429);
  const db = createDatabase(undefined, schema);
  try { assert.ok((await db.query('SELECT count FROM {{attempts}} WHERE count=10')).rowCount >= 2); } finally { await db.close(); }
  console.log('API v1: PASS — auth, scope, pagination, validation, mass assignment, concurrent updates, workflow, audit and legacy compatibility.');
  console.log(`Retained test database: ${dataDir}`);
  console.log(`Retained SQL Server schema: ${schema}`);
} finally {
  if (second && second.exitCode === null) { second.kill(); await once(second, 'exit'); }
  child.kill();
  if (child.exitCode === null) await once(child, 'exit');
}
