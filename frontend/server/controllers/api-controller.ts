import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { apiError, findPlan, listPlans, planCommand, planVersion } from '../services/plans.ts';
import { evidenceStorage, parseEvidence, type ParsedEvidence } from '../repositories/evidence.ts';
import { taskEmail } from '../services/task-email.ts';
import { execute, canVisit, canUpdateTask, hasPermission, visiblePlans, visibleTasks, visibleIndicators, type Store, type User, type Command } from '../../src/shared/domain.ts';
import type { createApiRepository } from '../repositories/api-repository.ts';
import { validatePassword } from '../services/auth-service.ts';

type ApiRepository = ReturnType<typeof createApiRepository>;
type EmailService = ReturnType<typeof taskEmail>;
type EvidenceService = ReturnType<typeof evidenceStorage>;
type PasswordService = { verifyPassword(password: string, credential?: { salt: string; hash: string }): Promise<boolean>; createCredential(password: string): Promise<{ salt: string; hash: string }> };

export async function createApiController(dependencies: { repository: ApiRepository; passwords: PasswordService; emails: EmailService; evidence: EvidenceService; taskEvidence: EvidenceService }) {
  const { repository, passwords, emails, evidence, taskEvidence } = dependencies;
  const readStore = async (): Promise<Store> => repository.readStore();
  const writeStore = (value: Store) => repository.writeStore(value);
  const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const sessionTTL = 8 * 60 * 60 * 1000;
const secure = process.env.COOKIE_SECURE === 'true';
const cookieName = 'quantrikpi_session';
const allowedCommands = new Set(['access.save', 'plan.save', 'plan.submit', 'plan.review', 'task.create', 'task.edit', 'task.delete', 'task.update', 'task.review', 'indicator.assign', 'indicator.create', 'indicator.update', 'indicator.submit', 'indicator.review', 'strategy.save', 'user.save', 'unit.save', 'year.save']);
const cookie = (token: string, maxAge: number) => `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
function sendReply(res: ServerResponse, status: number, data: unknown) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(data)); }
function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
function checkOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) fail('Nguồn yêu cầu không hợp lệ.', 403);
  if (req.headers['sec-fetch-site'] === 'cross-site') fail('Nguồn yêu cầu không hợp lệ.', 403);
}
function evidenceIndicator(store: Store, user: User, id: string, writing = false) {
  const indicator = visibleIndicators(store, user).find(item => item.id === id);
  if (!indicator) fail('Không tìm thấy chỉ tiêu trong phạm vi của bạn.', 404);
  if (writing && !hasPermission(user, 'performance.update', store)) fail('Bạn không có quyền cập nhật kết quả chỉ tiêu.', 403);
  if (writing && indicator.status !== 'draft') fail('Chỉ cập nhật kết quả và minh chứng khi chỉ tiêu còn ở trạng thái nháp.', 409);
  return indicator;
}
function evidenceTask(store: Store, user: User, id: string, writing = false) {
  const task = visibleTasks(store, user).find(item => item.id === id);
  if (!task) fail('Không tìm thấy nhiệm vụ trong phạm vi của bạn.', 404);
  if (writing && !canUpdateTask(store, user, task)) fail('Bạn không có quyền cập nhật nhiệm vụ.', 403);
  if (writing && task.parentId && !store.tasks.some(p => p.id === task.parentId && !p.deletedAt && ['assigned', 'working', 'revision'].includes(p.status))) fail('Nhiệm vụ nhóm đã khóa cập nhật.', 409);
  if (writing && !['assigned', 'working', 'revision'].includes(task.status)) fail('Nhiệm vụ không cho phép cập nhật lúc này.', 409);
  return task;
}
async function body(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/json')) fail('Định dạng yêu cầu không hợp lệ.', 415);
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; if (length > 32_768) fail('Nội dung yêu cầu quá lớn.', 413); chunks.push(chunk); }
  try { const v = JSON.parse(Buffer.concat(chunks).toString()); if (!v || typeof v !== 'object' || Array.isArray(v)) fail('Dữ liệu không hợp lệ.'); return v; } catch { fail('Dữ liệu không hợp lệ.'); }
}
async function session(req: IncomingMessage) {
  const token = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
  const row = await repository.findSession(hashToken(token));
  if (!row || Number(row.expires) <= Date.now()) return undefined;
  const store = await readStore(); const user = store.users.find(u => u.id === row.user_id && u.active);
  return user ? { user, store, tokenHash: hashToken(token) } : undefined;
}
function scoped(store: Store, user: User): Store {
  const tasks = visibleTasks(store, user);
  const plans = [...new Map([...visiblePlans(store, user), ...store.plans.filter(p => tasks.some(t => t.planId === p.id))].map(p => [p.id, p])).values()];
  const logIds: Record<string, Set<string>> = {
    plan: new Set(visiblePlans(store, user).map(p => p.id)), task: new Set(tasks.map(t => t.id)),
    indicator: new Set(visibleIndicators(store, user).map(i => i.id)), strategy: new Set(canVisit(user, 'strategy', store) || canVisit(user, 'plans', store) ? store.strategies.map(s => s.id) : []),
  };
  return { ...store, plans, tasks, indicators: visibleIndicators(store, user),
    users: store.users.filter(u => tasks.some(t => t.assigneeId === u.id || t.memberIds?.includes(u.id)) || hasPermission(user, 'admin.manage', store) || user.role === 'ADMIN' || user.role === 'BGH' || ((user.role === 'TDV' || hasPermission(user, 'task.assign', store) || hasPermission(user, 'performance.manage', store)) ? u.unitId === user.unitId : u.id === user.id)),
    strategies: canVisit(user, 'strategy', store) || canVisit(user, 'plans', store) ? store.strategies : [], logs: canVisit(user, 'logs', store) ? store.logs : store.logs.filter(log => log.entityType && log.entityId && logIds[log.entityType]?.has(log.entityId)),
  };
}
function throttleKey(req: IncomingMessage, email: string) { return hashToken(`${req.socket.remoteAddress}:${email}`); }
async function limited(key: string) { const a = await repository.loginAttempt(key); return a && Number(a.until_time) > Date.now() && a.count >= 10; }
async function recordFailure(key: string) { await repository.recordLoginFailure(key); }

const server = createServer(async (req, res) => {
  const requestId = randomUUID();
  res.setHeader('X-Request-Id', requestId);
  let pending: { status: number; data: unknown } | undefined;
  let fileReply: { name: string; mimeType: string; content: Buffer; inline: boolean } | undefined;
  const reply = (_res: ServerResponse, status: number, data: unknown) => { pending = { status, data }; };
  try {
    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
    const taskResult = requestUrl.pathname.startsWith('/api/tasks/');
    const resultRoute = /^\/api\/(?:indicators|tasks)\/([^/]+)\/result$/.exec(requestUrl.pathname);
    const resultStorage = taskResult ? taskEvidence : evidence;
    const checkResult = taskResult ? evidenceTask : evidenceIndicator;
    let uploaded: ParsedEvidence | undefined;
    if (req.method === 'POST' && resultRoute) {
      checkOrigin(req);
      // Authenticate before receiving files, then release the database lock while the body uploads.
      await repository.transaction(async () => {
        const auth = await session(req);
        if (!auth) fail('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.', 401);
        checkResult(auth.store, auth.user, resultRoute[1], true);
      });
      uploaded = await parseEvidence(req);
    }
    await repository.transaction(async () => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const planRoute = /^\/api\/v1\/plans(?:\/([^/]+)(?:\/(submit|review))?)?$/.exec(path);
    if (req.method === 'GET' && path === '/api/health') { reply(res, 200, { ok: true, database: 'postgresql' }); return; }
    if (req.method !== 'GET') {
      checkOrigin(req);
    }
    if (req.method === 'POST' && path === '/api/auth/login') {
      const input = await body(req);
      if (typeof input.email !== 'string' || input.email.length > 200 || typeof input.password !== 'string' || input.password.length > 128) fail('Email hoặc mật khẩu không chính xác.', 401);
      const email = input.email.trim().toLowerCase(); const key = throttleKey(req, email); const ipKey = throttleKey(req, '*');
      if (await limited(key) || await limited(ipKey)) fail('Đã nhập sai nhiều lần. Vui lòng thử lại sau 15 phút.', 429);
      const state = await readStore(); const u = state.users.find(u => u.email.toLowerCase() === email);
      const cred = u && await repository.findCredential(u.id);
      const validPassword = await passwords.verifyPassword(input.password, cred);
      if (!u?.active || !validPassword) {
        await recordFailure(key); await recordFailure(ipKey);
        reply(res, 401, { code: 'HTTP_401', requestId, message: 'Email hoặc mật khẩu không chính xác.' }); return;
      }
      const current = await readStore(); const liveUser = current.users.find(v => v.id === u.id && v.active);
      const liveCred = await repository.findCredential(u.id);
      if (!liveUser || liveCred?.hash !== cred?.hash || liveCred?.salt !== cred?.salt) fail('Email hoặc mật khẩu không chính xác.', 401);
      await repository.clearLoginAttempt(key);
      const old = await session(req); if (old) await repository.revokeSession(old.tokenHash);
      const token = randomBytes(32).toString('hex');
      await repository.revokeExpiredSessions(Date.now());
      await repository.createSession(hashToken(token), u.id, Date.now() + sessionTTL);
      res.setHeader('Set-Cookie', cookie(token, sessionTTL / 1000));
      reply(res, 200, { userId: u.id, data: scoped(current, liveUser) }); return;
    }
    const auth = await session(req);
    if (!auth) fail('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.', 401);
    const evidenceListRoute = /^\/api\/(indicators|tasks)\/([^/]+)\/attachments$/.exec(path);
    const evidenceFileRoute = /^\/api\/evidence\/([a-f0-9-]{36})$/.exec(path);
    if (req.method === 'GET' && evidenceListRoute) {
      const isTask = evidenceListRoute[1] === 'tasks';
      (isTask ? evidenceTask : evidenceIndicator)(auth.store, auth.user, evidenceListRoute[2]);
      reply(res, 200, { items: await (isTask ? taskEvidence : evidence).list(evidenceListRoute[2]) }); return;
    }
    if (req.method === 'GET' && evidenceFileRoute) {
      const indicatorFile = await evidence.get(evidenceFileRoute[1]);
      const file = indicatorFile ?? await taskEvidence.get(evidenceFileRoute[1]);
      if (!file) fail('Không tìm thấy tệp minh chứng.', 404);
      (indicatorFile ? evidenceIndicator : evidenceTask)(auth.store, auth.user, file.indicatorId);
      fileReply = { name: file.name, mimeType: file.mimeType, content: file.content, inline: url.searchParams.get('preview') === '1' && file.mimeType.startsWith('image/') }; return;
    }
    if (req.method === 'POST' && resultRoute && uploaded) {
      // Permissions/status may have changed while the request body was being received.
      checkResult(auth.store, auth.user, resultRoute[1], true);
      let next: Store;
      try {
        await resultStorage.add(resultRoute[1], auth.user.id, uploaded.files);
        const verified = new Set<string>();
        if (await resultStorage.has(resultRoute[1])) verified.add(resultRoute[1]);
        const command: Command = taskResult
          ? { type: 'task.update', id: resultRoute[1], progress: uploaded.actual, evidence: uploaded.evidence, submit: requestUrl.searchParams.get('submit') === '1', ...(uploaded.completedChecklistIds !== undefined ? { completedChecklistIds: uploaded.completedChecklistIds } : {}) }
          : { type: 'indicator.update', id: resultRoute[1], actual: uploaded.actual, evidence: uploaded.evidence };
        next = execute(auth.store, auth.user.id, command, verified);
      }
      catch (error) { fail((error as Error).message); }
      if (uploaded.files.length) {
        const log = next.logs[0];
        log.detail = `${log.detail ?? ''} Đính kèm ${uploaded.files.length} tệp minh chứng.`.trim();
      }
      await writeStore(next);
      if (taskResult) await emails.enqueue(auth.store, next, auth.user);
      reply(res, 200, { userId: auth.user.id, data: scoped(next, auth.user) }); return;
    }
    if (req.method === 'GET' && path === '/api/v1/me') { reply(res, 200, { user: auth.user }); return; }
    if (planRoute && req.method === 'GET') {
      if (planRoute[2]) apiError('Phương thức không được hỗ trợ.', 405, 'METHOD_NOT_ALLOWED');
      if (!canVisit(auth.user, 'plans', auth.store)) apiError('Bạn không có quyền xem kế hoạch.', 403, 'FORBIDDEN');
      if (!planRoute[1]) reply(res, 200, listPlans(auth.store, auth.user, url.searchParams));
      else { const item = findPlan(auth.store, auth.user, planRoute[1]); reply(res, 200, { item: { ...item, version: planVersion(item) } }); }
      return;
    }
    if (req.method === 'GET' && path === '/api/session') { reply(res, 200, { userId: auth.user.id, data: scoped(auth.store, auth.user) }); return; }
    if (req.method === 'POST' && path === '/api/auth/logout') {
      await body(req); await repository.revokeSession(auth.tokenHash); res.setHeader('Set-Cookie', cookie('', 0)); reply(res, 200, { ok: true }); return;
    }
    if (req.method === 'POST' && path === '/api/auth/password') {
      const input = await body(req); const password = validatePassword(input.newPassword);
      const cred = await repository.findCredential(auth.user.id);
      if (!cred) fail('Mật khẩu hiện tại không chính xác.');
      if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128) fail('Mật khẩu hiện tại không chính xác.');
      if (!await passwords.verifyPassword(input.currentPassword, cred)) fail('Mật khẩu hiện tại không chính xác.');
      const nextCredential = await passwords.createCredential(password);
      const live = await session(req); const currentCred = await repository.findCredentialHash(auth.user.id);
      if (!live || currentCred?.hash !== cred.hash) fail('Phiên đăng nhập đã kết thúc.', 401);
      await repository.transaction(async () => {
        await repository.updateCredential(nextCredential.salt, nextCredential.hash, auth.user.id);
        await repository.revokeOtherSessions(auth.user.id, auth.tokenHash);
      });
      reply(res, 200, { ok: true }); return;
    }
    if ((req.method === 'POST' && path === '/api/commands') || planRoute) {
      if (planRoute && !['POST', 'PUT', 'PATCH'].includes(req.method ?? '')) apiError('Phương thức không được hỗ trợ.', 405, 'METHOD_NOT_ALLOWED');
      const raw = await body(req);
      const liveAuth = await session(req); if (!liveAuth) fail('Phiên đăng nhập đã kết thúc.', 401);
      const input = planRoute ? planCommand(liveAuth.store, liveAuth.user, req.method!, planRoute[1], planRoute[2], raw) as Command & { password?: unknown } : raw;
      if (!allowedCommands.has(input.type)) fail('Thao tác không được hỗ trợ.');
      let passwordHash: { salt: string; hash: string } | undefined;
      if (input.type === 'user.save' && (!input.value?.id || input.password)) {
        if (!hasPermission(auth.user, 'admin.manage', auth.store)) fail('Bạn không có quyền quản lý tài khoản.', 403);
        const password = validatePassword(input.password);
        passwordHash = await passwords.createCredential(password);
      }
      // Re-read state and actor after asynchronous password hashing to avoid stale writes.
      const currentAuth = await session(req); if (!currentAuth) fail('Phiên đăng nhập đã kết thúc.', 401);
      let next: Store;
      const verifiedEvidence = new Set<string>();
      if (input.type === 'task.update' && visibleTasks(currentAuth.store, currentAuth.user).some(item => item.id === input.id) && await taskEvidence.has(input.id)) verifiedEvidence.add(input.id);
      if (input.type === 'indicator.submit' && visibleIndicators(currentAuth.store, currentAuth.user).some(item => item.id === input.id) && await evidence.has(input.id)) verifiedEvidence.add(input.id);
      try { next = execute(currentAuth.store, currentAuth.user.id, input as Command, verifiedEvidence); }
      catch (e) { fail(e instanceof TypeError ? 'Dữ liệu thao tác không hợp lệ.' : (e as Error).message, 400); }
      await repository.transaction(async () => {
        await writeStore(next);
        if (input.type === 'task.create' || input.type === 'task.edit' || input.type === 'task.delete' || input.type === 'task.update') await emails.enqueue(currentAuth.store, next, currentAuth.user);
        if (input.type === 'user.save') {
          const user = input.value.id ? next.users.find(u => u.id === input.value.id)! : next.users[next.users.length - 1];
          if (passwordHash) await repository.setCredential(user.id, passwordHash.salt, passwordHash.hash);
          if (passwordHash || !user.active || currentAuth.store.users.find(u => u.id === user.id)?.role !== user.role || currentAuth.store.users.find(u => u.id === user.id)?.unitId !== user.unitId) {
            await repository.revokeOtherSessions(user.id, user.id === currentAuth.user.id ? currentAuth.tokenHash : '');
          }
        }
      });
      const nextUser = next.users.find(u => u.id === currentAuth.user.id)!;
      reply(res, 200, { userId: nextUser.id, data: scoped(next, nextUser) }); return;
    }
    reply(res, 404, { message: 'Không tìm thấy chức năng.' });
    });
    if (fileReply) {
      const file = fileReply as { name: string; mimeType: string; content: Buffer; inline: boolean };
      res.writeHead(200, { 'Content-Type': file.mimeType, 'Content-Length': file.content.length,
        'Content-Disposition': `${file.inline ? 'inline' : 'attachment'}; filename="evidence${file.name.slice(file.name.lastIndexOf('.'))}"; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'", '%27')}`,
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
      res.end(file.content);
    } else if (pending) sendReply(res, pending.status, pending.data);
  } catch (e) { res.removeHeader('Set-Cookie'); const error = e as Error & { status?: number; code?: string }; if (!error.status) console.error('Lỗi xử lý yêu cầu:', error.name); sendReply(res, error.status ?? 500, { code: error.code ?? (error.status ? `HTTP_${error.status}` : 'INTERNAL_ERROR'), requestId, message: error.status ? error.message : 'Không thể xử lý yêu cầu. Vui lòng thử lại.' }); }
});
  return server;
}
