import { randomBytes } from 'node:crypto';
import { initializeIndicatorSchema } from './indicator-schema.ts';
import { initializeTaskSchema } from './task-schema.ts';
import { evidenceStorage } from './repositories/evidence.ts';
import { createApiController } from './controllers/api-controller.ts';
import { createApiRepository } from './repositories/api-repository.ts';
import { createAuthService } from './services/auth-service.ts';
import { createDatabase } from './database.ts';
import { taskEmail } from './services/task-email.ts';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createSeed } from '../src/mocks/seed.ts';
import { enrichInitialContent } from '../src/mocks/content.ts';
import type { Store } from '../src/shared/domain.ts';

const dataDir = resolve(process.env.API_DATA_DIR ?? '.data');
mkdirSync(dataDir, { recursive: true });
const db = createDatabase();
const repository = createApiRepository(db);
const passwords = createAuthService();
await db.initialize();
const emails = taskEmail(db);
await emails.initialize();
await initializeIndicatorSchema(db);
await initializeTaskSchema(db);
const evidence = evidenceStorage(db);
await evidence.initialize();
const taskEvidence = evidenceStorage(db, 'task');
await taskEvidence.initialize();
const readStore = async (): Promise<Store> => db.readStore();
const writeStore = (value: Store) => db.writeStore(value);
await db.transaction(async () => {
if (!(await readStore())) {
  if (process.env.NODE_ENV !== 'test' && existsSync(resolve(dataDir, 'quantrikpi.sqlite'))) {
    throw new Error('Có SQLite cũ nhưng SQL Server còn trống. Dừng API cũ rồi chạy npm run db:migrate trước khi khởi động.');
  }
  const seed = createSeed();
  await writeStore(seed);
  const rows = ['TÀI KHOẢN KHỞI TẠO QUANTRIKPI', 'Chỉ dùng trên máy này. Không đưa tệp này lên Git hoặc chia sẻ công khai.', 'Đổi mật khẩu sau khi đăng nhập lần đầu. Các địa chỉ .local là tài khoản nội bộ, không phải hộp thư thật.', ''];
  // Fixed credentials exist only in the isolated test database.
  for (const u of seed.users) {
    const password = process.env.NODE_ENV === 'test' ? 'KiemThu!2026-Long' : randomBytes(15).toString('base64url');
    const credential = await passwords.createCredential(password);
    await repository.setCredential(u.id, credential.salt, credential.hash);
    rows.push(`${u.name} (${u.role})\nEmail: ${u.email}\nMật khẩu: ${password}\n`);
  }
  writeFileSync(resolve(dataDir, 'tai-khoan-ban-dau.txt'), rows.join('\n'), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  console.log(`Đã tạo tài khoản. Thông tin đăng nhập: ${resolve(dataDir, 'tai-khoan-ban-dau.txt')}`);
}
const currentState = await readStore(); const enrichedState = enrichInitialContent(currentState);
if (JSON.stringify(currentState) !== JSON.stringify(enrichedState)) await writeStore(enrichedState);
});
if (process.argv.includes('--initialize-only')) { await db.close(); process.exit(0); }
const server = await createApiController({ repository, passwords, emails, evidence, taskEvidence });
server.requestTimeout = 60_000;
server.headersTimeout = 10_000;
server.listen(Number(process.env.API_PORT ?? 3001), '127.0.0.1', () => {
  console.log('API sẵn sàng tại http://127.0.0.1:' + (process.env.API_PORT ?? 3001));
  if (!emails.enabled) console.log('Email giao nhiệm vụ chưa bật. Xem server/EMAIL.md.');
  emails.start();
});
function shutdown() { emails.stop(); server.close(async () => { await db.close(); process.exit(0); }); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
