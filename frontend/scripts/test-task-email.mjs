import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { createDatabase } from '../server/database.ts';
import { assignmentMails, mailConfiguration, taskEmail } from '../server/task-email.ts';
import { createSeed } from '../src/mocks/seed.ts';
import { migrateToRelational } from '../server/relational-migration.ts';
import { taskVersion } from '../src/shared/domain.ts';

// Keep the isolated schema and artifacts for inspection. Never send real email.
const schema = `test_email_${Date.now()}_${process.pid}`;
const db = createDatabase(undefined, schema);
const table = `[${schema}].[task_email_outbox]`;
const config = mailConfiguration({ SMTP_ENABLED: 'true', SMTP_HOST: 'smtp.example.com',
  SMTP_FROM: 'sender@example.com', APP_PUBLIC_URL: 'https://app.example.com' });
assert.equal(config.options.requireTLS, true);
assert.equal(mailConfiguration({ SMTP_ENABLED: 'false' }).enabled, false);
assert.throws(() => mailConfiguration({ SMTP_ENABLED: 'true' }), /SMTP/);
assert.throws(() => mailConfiguration({ APP_PUBLIC_URL: 'javascript:alert(1)' }), /HTTP/);
const delivered = [];
const sender = { async sendMail(mail) { delivered.push(mail); return {}; } };
let child;
let output = '';
try {
  await db.initialize();
  const before = createSeed();
  before.users.find(user => user.id === 'gv').email = 'receiver@example.com';
  before.users.find(user => user.id === 'tdv').email = 'assigner@example.com';
  await db.writeStore(before);
  for (const user of before.users) {
    const salt = randomBytes(24).toString('hex');
    await db.setCredential(user.id, salt, scryptSync('KiemThu!2026-Long', salt, 64).toString('hex'));
  }
  if (process.env.TEST_RELATIONAL === '1') await migrateToRelational(db, {
    targetSchema: `${schema}_data`, archiveSchema: `${schema}_old`, backupDirectory: '.data/backups',
  });
  const queue = taskEmail(db, { enabled: false, appUrl: config.appUrl }, sender);
  await queue.initialize();
  await queue.initialize();
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  mkdirSync('.data', { recursive: true });
  const dataDir = mkdtempSync(resolve('.data/email-test-'));
  child = spawn(process.execPath, ['server/index.ts'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'test', DATABASE_SCHEMA: schema, API_PORT: String(port),
      API_DATA_DIR: dataDir, SMTP_ENABLED: 'false' } });
  child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let n = 0; n < 150; n++) {
    if (child.exitCode !== null) throw new Error(output);
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'assigner@example.com', password: 'KiemThu!2026-Long' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const command = { type: 'task.create', value: { title: 'Nhiệm vụ kiểm tra email', planId: 'p1', assigneeId: 'gv',
    due: '2026-12-01', description: 'Nội dung công việc', expectedOutput: 'Biên bản', priority: 'high', checklist: ['Soạn nội dung', 'Kiểm tra kết quả'] } };
  const request = (value, withAuth = true) => fetch(base + '/api/commands', { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(withAuth ? { cookie } : {}) }, body: JSON.stringify(value) });
  assert.equal((await request(command, false)).status, 401);
  assert.equal((await request({ ...command, value: { ...command.value, assigneeId: 'gv3' } })).status, 400);
  assert.equal((await db.query(`SELECT * FROM ${table}`)).rows.length, 0);
  const response = await request(command);
  assert.equal(response.status, 200);
  const after = (await response.json()).data;
  let jobs = (await db.query(`SELECT * FROM ${table}`)).rows;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].recipient, 'receiver@example.com');
  assert.equal(jobs[0].status, 'pending');
  assert.match(jobs[0].body, /01\/12\/2026/);
  assert.match(jobs[0].body, /\/tasks/);
  assert.match(jobs[0].body, /Trần Quốc Huy/);
  const actor = before.users.find(user => user.id === 'tdv');
  assert.equal(assignmentMails(after, after, actor, config.appUrl).length, 0);
  const placeholder = structuredClone(after);
  placeholder.users.find(user => user.id === 'gv').email = 'seed@quantrikpi.local';
  assert.equal(assignmentMails(before, placeholder, actor, config.appUrl).length, 0);
  await db.transaction(() => queue.enqueue(before, after, actor));
  assert.equal((await db.query(`SELECT * FROM ${table}`)).rows.length, 1);
  await queue.flush();
  assert.equal(delivered.length, 0, 'Disabled SMTP must preserve pending jobs');
  // Rollback must remove both the task and its queued email.
  const rolledBack = structuredClone(await db.readStore());
  rolledBack.tasks.unshift({ ...rolledBack.tasks[0], id: 'rollback-task' });
  await assert.rejects(db.transaction(async () => {
    await db.writeStore(rolledBack); await queue.enqueue(after, rolledBack, actor); throw new Error('rollback');
  }), /rollback/);
  assert.ok(!(await db.readStore()).tasks.some(task => task.id === 'rollback-task'));
  assert.equal((await db.query(`SELECT * FROM ${table}`)).rows.length, 1);
  // Recreate worker after enqueue: pending mail survives process/worker restart.
  const failing = taskEmail(db, config, { async sendMail() { throw Object.assign(new Error('secret'), { code: 'EAUTH' }); } });
  await failing.flush();
  jobs = (await db.query(`SELECT * FROM ${table}`)).rows;
  assert.equal(jobs[0].attempts, 1); assert.equal(jobs[0].status, 'pending');
  assert.equal(jobs[0].last_error, 'EAUTH'); assert.ok(Number(jobs[0].next_attempt) > Date.now());
  await db.query(`UPDATE ${table} SET next_attempt=0`);
  const worker = taskEmail(db, config, sender);
  const worker2 = taskEmail(db, config, sender);
  await Promise.all([worker.flush(), worker2.flush()]);
  await worker.flush();
  assert.equal(delivered.length, 1, 'Concurrent workers and repeat polls must not duplicate mail');
  assert.equal(delivered[0].to, 'receiver@example.com');
  assert.match(delivered[0].subject, /Nhiệm vụ kiểm tra email/);
  assert.equal((await db.query(`SELECT status FROM ${table}`)).rows[0].status, 'sent');
  await db.query(`UPDATE ${table} SET status='pending',attempts=4,next_attempt=0`);
  await failing.flush();
  assert.equal((await db.query(`SELECT status FROM ${table}`)).rows[0].status, 'failed');
  const assigneeLogin = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'receiver@example.com', password: 'KiemThu!2026-Long' }) });
  assert.equal(assigneeLogin.status, 200);
  const assigneeCookie = assigneeLogin.headers.get('set-cookie').split(';')[0];
  const task = after.tasks.find(task => task.title === command.value.title);
  assert.equal((await db.query(`SELECT user_id FROM [${schema}].[task_email_assigners] WHERE task_id=@arg1`, [task.id])).rows[0].user_id, 'tdv');
  const update = (progress, submit, evidence = 'Bài hoàn thành', completedChecklistIds) => fetch(base + '/api/commands', { method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: assigneeCookie }, body: JSON.stringify({ type: 'task.update', id: task.id, progress, submit, evidence, completedChecklistIds }) });
  assert.equal((await update(70, true)).status, 400);
  assert.equal((await update(70, false)).status, 200);
  assert.equal((await update(100, false)).status, 200);
  assert.equal((await db.query(`SELECT * FROM ${table}`)).rows.length, 1, 'Progress/draft must not send submission notifications');
  assert.equal((await update(100, true)).status, 400, 'Incomplete checklist must block submission');
  assert.equal((await update(100, true, 'Bài hoàn thành', ['fake-checklist-id'])).status, 400);
  assert.equal((await update(100, true, 'Bài hoàn thành', task.checklist.map(item => item.id))).status, 200);
  assert.ok((await db.readStore()).tasks.find(item => item.id === task.id).checklist.every(item => item.completed));
  let submissions = (await db.query(`SELECT * FROM ${table} WHERE task_id LIKE 'submit-%'`)).rows;
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].recipient, 'assigner@example.com');
  assert.match(submissions[0].subject, /chờ nghiệm thu/);
  assert.match(submissions[0].body, /Bài hoàn thành/);
  assert.match(submissions[0].body, /Lê Thu Hà/);
  assert.equal((await update(100, true)).status, 400);
  assert.equal((await db.query(`SELECT * FROM ${table} WHERE task_id LIKE 'submit-%'`)).rows.length, 1);
  assert.equal((await request({ type: 'task.review', id: task.id, accepted: false, reason: 'Bổ sung bài nộp' })).status, 200);
  // Re-submission through the multipart upload route must also notify the original assigner.
  const form = new FormData(); form.append('actual', '100'); form.append('evidence', 'Kết quả đã bổ sung');
  form.append('completedChecklistIds', JSON.stringify(task.checklist.map(item => item.id)));
  form.append('files', new Blob(['%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'], { type: 'application/pdf' }), 'bai-hoan-thanh.pdf');
  const resubmitted = await fetch(base + `/api/tasks/${task.id}/result?submit=1`, { method: 'POST', headers: { cookie: assigneeCookie }, body: form });
  assert.equal(resubmitted.status, 200, JSON.stringify(await resubmitted.json()));
  submissions = (await db.query(`SELECT * FROM ${table} WHERE task_id LIKE 'submit-%'`)).rows;
  assert.equal(submissions.length, 2);
  assert.ok(submissions.every(job => job.recipient === 'assigner@example.com'));
  assert.notEqual(submissions[0].task_id, submissions[1].task_id);
  await Promise.all([worker.flush(), worker2.flush()]);
  assert.equal(delivered.length, 3);
  assert.notEqual(delivered[1].messageId, delivered[2].messageId);
  assert.equal((await db.query(`SELECT * FROM ${table} WHERE task_id LIKE 'submit-%' AND status='sent'`)).rows.length, 2);
  const added = await request({ ...command, value: { ...command.value, title: 'Nhiệm vụ thử sửa và xóa' } });
  assert.equal(added.status, 200);
  const addedTask = (await added.json()).data.tasks.find(item => item.title === 'Nhiệm vụ thử sửa và xóa');
  const editedResponse = await request({ type: 'task.edit', id: addedTask.id, version: taskVersion(addedTask), value: { ...command.value, title: 'Nhiệm vụ đã sửa' } });
  assert.equal(editedResponse.status, 200);
  const editedTask = (await editedResponse.json()).data.tasks.find(item => item.id === addedTask.id);
  assert.equal(editedTask.checklist[0].id, addedTask.checklist[0].id);
  const notices = (await db.query(`SELECT status,subject FROM ${table} WHERE related_task_id=@arg1`, [addedTask.id])).rows;
  assert.equal(notices.filter(job => job.status === 'cancelled').length, 1);
  assert.equal(notices.filter(job => job.status === 'pending' && job.subject.includes('Cập nhật nhiệm vụ')).length, 1);
  assert.equal((await request({ type: 'task.delete', id: editedTask.id, version: taskVersion(addedTask) })).status, 400);
  const removed = await request({ type: 'task.delete', id: editedTask.id, version: taskVersion(editedTask) });
  assert.equal(removed.status, 200);
  assert.ok(!(await removed.json()).data.tasks.some(item => item.id === editedTask.id));
  assert.ok((await db.readStore()).tasks.find(item => item.id === editedTask.id).deletedAt);
  assert.ok((await db.query(`SELECT status FROM ${table} WHERE related_task_id=@arg1`, [editedTask.id])).rows.every(job => job.status === 'cancelled'));
  await worker.flush(); assert.equal(delivered.length, 3, 'Deleted task notices must not be sent');
  console.log(`PASS: authenticated task creation, rollback, recipient/content, persistent queue, retry and concurrent workers (${schema}). No real emails sent.`);
} finally {
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit'); child.kill(); await exited;
  }
  await db.close();
}
