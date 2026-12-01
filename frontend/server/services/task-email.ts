import { createTransport } from 'nodemailer';
import { createHash, randomUUID } from 'node:crypto';
import type { createDatabase } from '../database.ts';
import type { Store, User } from '../../src/shared/domain.ts';
import { visibleTasks } from '../../src/shared/domain.ts';

type Database = ReturnType<typeof createDatabase>;
export interface AssignmentMail { taskId: string; relatedTaskId?: string; to: string; subject: string; text: string }
export interface MailSender { sendMail(mail: { from: string; to: string; subject: string; text: string; messageId: string }): Promise<unknown> }
const deliverableEmail = (email: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && !/\.(local|invalid|test)$/i.test(email);

export function assignmentMails(before: Store, after: Store, actor: User, appUrl: string): AssignmentMail[] {
  const existing = new Set(before.tasks.map(task => task.id));
  return after.tasks.filter(task => !task.deletedAt && !existing.has(task.id)).flatMap(task => {
    const recipient = after.users.find(user => user.id === task.assigneeId && user.active);
    // Seed accounts use .local addresses and cannot receive Internet email.
    if (!recipient || !deliverableEmail(recipient.email)) return [];
    const plan = after.plans.find(plan => plan.id === task.planId);
    const due = /^(\d{4})-(\d{2})-(\d{2})$/.exec(task.due);
    return [{ taskId: task.id, to: recipient.email,
      subject: `[QuanTriKPI] Báº¡n Ä‘Æ°á»£c giao nhiá»‡m vá»¥: ${task.title.replace(/[\r\n]/g, ' ')}`,
      text: [
        `Xin chÃ o ${recipient.name},`, '', `Báº¡n vá»«a Ä‘Æ°á»£c ${actor.name} giao nhiá»‡m vá»¥ má»›i.`, '',
        `Nhiá»‡m vá»¥: ${task.title}`, `Káº¿ hoáº¡ch: ${plan?.title ?? ''}`,
        `Háº¡n hoÃ n thÃ nh: ${due ? `${due[3]}/${due[2]}/${due[1]}` : task.due}`,
        `Má»©c Æ°u tiÃªn: ${task.priority === 'urgent' ? 'Kháº©n cáº¥p' : task.priority === 'high' ? 'Cao' : 'BÃ¬nh thÆ°á»ng'}`,
        ...(task.description ? [`Ná»™i dung: ${task.description}`] : []),
        ...(task.expectedOutput ? [`Sáº£n pháº©m bÃ n giao: ${task.expectedOutput}`] : []),
        '', `ÄÄƒng nháº­p Ä‘á»ƒ xem nhiá»‡m vá»¥: ${new URL('/#/tasks', appUrl).href}`, '',
        'ÄÃ¢y lÃ  email thÃ´ng bÃ¡o tá»± Ä‘á»™ng tá»« QuanTriKPI.',
      ].join('\n') }];
  });
}

export function mailConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const appUrl = env.APP_PUBLIC_URL || 'https://quantrikpi-frontend.vercel.app';
  if (!['http:', 'https:'].includes(new URL(appUrl).protocol)) throw new Error('APP_PUBLIC_URL pháº£i lÃ  Ä‘á»‹a chá»‰ HTTP/HTTPS.');
  if (env.SMTP_ENABLED !== 'true') return { enabled: false as const, appUrl };
  const port = Number(env.SMTP_PORT || 587);
  if (!env.SMTP_HOST || !env.SMTP_FROM || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Thiáº¿u hoáº·c sai SMTP_HOST, SMTP_PORT, SMTP_FROM.');
  if (!!env.SMTP_USER !== !!env.SMTP_PASS) throw new Error('Cáº§n cáº¥u hÃ¬nh Ä‘á»“ng thá»i SMTP_USER vÃ  SMTP_PASS.');
  const secure = env.SMTP_SECURE === undefined ? port === 465 : env.SMTP_SECURE === 'true';
  return { enabled: true as const, appUrl, from: env.SMTP_FROM, options: {
    host: env.SMTP_HOST, port, secure, requireTLS: !secure,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS! } } : {}),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    disableFileAccess: true, disableUrlAccess: true,
  } };
}

export function taskEmail(db: Database, config = mailConfiguration(), sender?: MailSender) {
  const table = db.table('task_email_outbox');
  const owners = db.table('task_email_assigners');
  const transport = sender ?? (config.enabled ? createTransport(config.options) : undefined);
  let busy = false;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  async function initialize() {
    await db.query(`CREATE TABLE IF NOT EXISTS ${table} (
      task_id varchar(128) PRIMARY KEY, recipient varchar(200) NOT NULL, subject varchar(1000) NOT NULL, body text NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0, next_attempt bigint NOT NULL DEFAULT 0,
      lease_token varchar(36) NULL, sent_at bigint NULL, last_error varchar(64) NULL, related_task_id varchar(128) NULL)`);
    await db.query(`CREATE INDEX IF NOT EXISTS task_email_pending_idx ON ${table}(status,next_attempt)`);
    await db.query(`CREATE TABLE IF NOT EXISTS ${owners}(task_id varchar(128) PRIMARY KEY, user_id varchar(128) NOT NULL)`);
  }
  // Call inside the same transaction as writeStore: task and email commit together.
  async function enqueue(before: Store, after: Store, actor: User) {
    const oldTasks = new Map(before.tasks.map(task => [task.id, task]));
    // Store the authenticated assigner's ID even when their email is not configured yet.
    for (const task of after.tasks.filter(task => !oldTasks.has(task.id))) {
      await db.query(`INSERT INTO ${owners}(task_id,user_id) VALUES($1,$2) ON CONFLICT(task_id) DO NOTHING`, [task.id, actor.id]);
    }
    const mails = assignmentMails(before, after, actor, config.appUrl);
    const oldLogs = new Set(before.logs.map(log => log.id));
    for (const task of after.tasks) {
      const event = after.logs.find(log => !oldLogs.has(log.id) && log.entityId === task.id && ['task.edit', 'task.delete'].includes(log.action));
      if (!event) continue;
      await db.query(`UPDATE ${table} SET status='cancelled' WHERE status='pending' AND (task_id=@arg1 OR related_task_id=@arg1)`, [task.id]);
      if (task.deletedAt) continue;
      const changed = assignmentMails({ ...before, tasks: before.tasks.filter(item => item.id !== task.id) }, { ...after, tasks: [task] }, actor, config.appUrl)[0];
      if (changed) mails.push({ ...changed, relatedTaskId: task.id, taskId: `edit-${event.id}`,
        subject: `[QuanTriKPI] Cáº­p nháº­t nhiá»‡m vá»¥: ${task.title.replace(/[\r\n]/g, ' ')}`,
        text: changed.text.replace('giao nhiá»‡m vá»¥ má»›i.', 'cáº­p nháº­t thÃ´ng tin nhiá»‡m vá»¥.'),
      });
    }
    for (const task of after.tasks) {
      const old = oldTasks.get(task.id);
      // Saving progress or uploading a draft does not notify the assigner.
      if (!old || old.status === 'review' || task.status !== 'review') continue;
      const event = after.logs.find(log => !oldLogs.has(log.id) && log.entityId === task.id && log.action === 'task.update');
      if (!event) continue;
      const owner = (await db.query(`SELECT user_id FROM ${owners} WHERE task_id=@arg1`, [task.id])).rows[0];
      const recipient = after.users.find(user => user.id === owner?.user_id && user.active);
      if (!recipient || !deliverableEmail(recipient.email) || !visibleTasks(after, recipient).some(item => item.id === task.id)) continue;
      mails.push({
        // The legacy task_id column is the outbox job key. A new submission has its own key.
        taskId: `submit-${createHash('sha256').update(`${task.id}:${event.id}`).digest('hex')}`,
        relatedTaskId: task.id,
        to: recipient.email,
        subject: `[QuanTriKPI] Nhiá»‡m vá»¥ chá» nghiá»‡m thu: ${task.title.replace(/[\r\n]/g, ' ')}`,
        text: [`Xin chÃ o ${recipient.name},`, '', `${actor.name} vá»«a ná»™p káº¿t quáº£ nhiá»‡m vá»¥ báº¡n Ä‘Ã£ giao.`, '',
          `Nhiá»‡m vá»¥: ${task.title}`, 'Tiáº¿n Ä‘á»™: 100%', 'Tráº¡ng thÃ¡i: Chá» nghiá»‡m thu',
          ...(task.evidence ? [`Ná»™i dung káº¿t quáº£: ${task.evidence}`] : []), '',
          `ÄÄƒng nháº­p Ä‘á»ƒ xem bÃ i ná»™p, tá»‡p minh chá»©ng vÃ  nghiá»‡m thu: ${new URL('/#/tasks', config.appUrl).href}`,
          '', 'ÄÃ¢y lÃ  email thÃ´ng bÃ¡o tá»± Ä‘á»™ng tá»« QuanTriKPI.',
        ].join('\n'),
      });
    }
    for (const mail of mails) {
      await db.query(`INSERT INTO ${table}(task_id,recipient,subject,body,related_task_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(task_id) DO NOTHING`,
      [mail.taskId, mail.to, mail.subject, mail.text, mail.relatedTaskId ?? mail.taskId]);
    }
  }
  async function flush() {
    if (busy || stopped || !config.enabled || !transport) return;
    busy = true;
    try {
      // Lease a small batch so separate API processes do not send the same job concurrently.
      for (let n = 0; n < 10 && !stopped; n++) {
        const token = randomUUID();
        const job = await db.transaction(async () => {
          const result = await db.query(`SELECT * FROM ${table}
            WHERE status IN ('pending','sending') AND next_attempt<=$1 AND attempts<5
            ORDER BY next_attempt,task_id LIMIT 1 FOR UPDATE SKIP LOCKED`, [Date.now()]);
          if (!result.rows[0]) return undefined;
          const claimed = await db.query(`UPDATE ${table} SET status='sending',attempts=attempts+1,next_attempt=$2,lease_token=$3
            WHERE task_id=$1 RETURNING *`, [(result.rows[0] as { task_id: string }).task_id, Date.now() + 300_000, token]);
          return claimed.rows[0] as { task_id: string; recipient: string; subject: string; body: string; attempts: number } | undefined;
        });
        if (!job) break;
        try {
          await transport.sendMail({ from: config.from, to: job.recipient, subject: job.subject, text: job.body,
            messageId: `<task-${Buffer.from(job.task_id).toString('hex')}@${new URL(config.appUrl).hostname}>` });
        } catch (error) {
          // Store only an error code: SMTP errors may contain credentials or message content.
          const rawCode = (error as { code?: unknown }).code;
          const code = typeof rawCode === 'string' && /^[A-Z0-9_]{1,40}$/.test(rawCode) ? rawCode : 'SEND_FAILED';
          await db.query(`UPDATE ${table} SET status=$2,last_error=$3,next_attempt=$4
            WHERE task_id=$1 AND lease_token=$5`, [job.task_id, job.attempts >= 5 ? 'failed' : 'pending', code,
            Date.now() + Math.min(60 * 60_000, 60_000 * 2 ** (job.attempts - 1)), token]);
          console.error('KhÃ´ng gá»­i Ä‘Æ°á»£c email giao nhiá»‡m vá»¥:', code);
          continue;
        }
        await db.query(`UPDATE ${table} SET status='sent',sent_at=$2,last_error=NULL
          WHERE task_id=$1 AND lease_token=$3`, [job.task_id, Date.now(), token]);
      }
    } catch { console.error('KhÃ´ng xá»­ lÃ½ Ä‘Æ°á»£c hÃ ng Ä‘á»£i email giao nhiá»‡m vá»¥.'); }
    finally { busy = false; }
  }
  function start() {
    if (!config.enabled || timer) return;
    void flush(); timer = setInterval(() => void flush(), 15_000); timer.unref();
  }
  function stop() { stopped = true; if (timer) clearInterval(timer); }
  return { initialize, enqueue, flush, start, stop, enabled: config.enabled };
}

