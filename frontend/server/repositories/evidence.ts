import Busboy from 'busboy';
import { fileTypeFromBuffer } from 'file-type';
import { createHash, randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { createDatabase } from '../database.ts';
import { MAX_EVIDENCE_FILE_SIZE, MAX_EVIDENCE_REQUEST_SIZE, MAX_EVIDENCE_FILES_PER_UPLOAD, MAX_EVIDENCE_FILES_PER_INDICATOR, type EvidenceFile } from '../../src/shared/evidence.ts';

type Database = ReturnType<typeof createDatabase>;
export type ParsedEvidence = { actual: number; evidence: string; completedChecklistIds?: string[]; files: { name: string; mimeType: string; content: Buffer }[] };
function reject(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
export function evidenceStorage(db: Database, kind: 'indicator' | 'task' = 'indicator') {
  const tableName = kind === 'task' ? 'task_attachments' : 'attachments';
  const table = db.table(tableName);
  const columns = 'id, file_name AS name, mime_type AS "mimeType", byte_size AS size, uploaded_at AS "uploadedAt", uploaded_by AS "uploadedBy"';
  return {
    async initialize() {
      await db.query(`CREATE TABLE IF NOT EXISTS ${table} (id varchar(36) PRIMARY KEY, indicator_id varchar(128) NOT NULL,
        file_name varchar(200) NOT NULL, mime_type varchar(100) NOT NULL, byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND ${MAX_EVIDENCE_FILE_SIZE}),
        uploaded_by varchar(128) NOT NULL, uploaded_at varchar(30) NOT NULL, sha256 char(64) NOT NULL, content bytea NOT NULL)`);
      await db.query(`CREATE INDEX IF NOT EXISTS ${tableName}_indicator_idx ON ${table}(indicator_id)`);
    },
    async list(indicatorId: string): Promise<EvidenceFile[]> {
      return (await db.query(`SELECT ${columns} FROM ${table} WHERE indicator_id=@arg1 ORDER BY uploaded_at,id`, [indicatorId])).rows as unknown as EvidenceFile[];
    },
    async has(indicatorId: string) { return (await db.query(`SELECT id FROM ${table} WHERE indicator_id=@arg1 LIMIT 1`, [indicatorId])).rowCount > 0; },
    async get(id: string) { return (await db.query(`SELECT ${columns},indicator_id AS "indicatorId",content FROM ${table} WHERE id=@arg1`, [id])).rows[0] as unknown as EvidenceFile & { indicatorId: string; content: Buffer } | undefined; },
    async add(indicatorId: string, uploadedBy: string, files: ParsedEvidence['files']) {
      const existing = await this.list(indicatorId);
      if (existing.length + files.length > MAX_EVIDENCE_FILES_PER_INDICATOR) reject('Má»—i má»¥c Ä‘Æ°á»£c Ä‘Ã­nh kÃ¨m tá»‘i Ä‘a 10 tá»‡p.');
      for (const file of files) await db.query(`INSERT INTO ${table}
        (id,indicator_id,file_name,mime_type,byte_size,uploaded_by,uploaded_at,sha256,content)
        VALUES(@arg1,@arg2,@arg3,@arg4,@arg5,@arg6,@arg7,@arg8,@arg9)`,
      [randomUUID(), indicatorId, file.name, file.mimeType, file.content.length, uploadedBy, new Date().toISOString(), createHash('sha256').update(file.content).digest('hex'), file.content]);
    },
  };
}
export async function parseEvidence(req: IncomingMessage): Promise<ParsedEvidence> {
  if (!req.headers['content-type']?.startsWith('multipart/form-data;')) reject('HÃ£y gá»­i káº¿t quáº£ vÃ  tá»‡p theo biá»ƒu máº«u táº£i lÃªn.', 415);
  const raw = await new Promise<Buffer>((resolve, fail) => {
    const chunks: Buffer[] = []; let size = 0; let exceeded = false;
    req.on('data', (chunk: Buffer) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > MAX_EVIDENCE_REQUEST_SIZE) { exceeded = true; chunks.length = 0; fail(Object.assign(new Error('Tá»•ng dá»¯ liá»‡u má»—i láº§n gá»­i tá»‘i Ä‘a 10 MB.'), { status: 413 })); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!exceeded) resolve(Buffer.concat(chunks)); });
    req.on('error', fail);
    req.on('aborted', () => fail(Object.assign(new Error('Táº£i tá»‡p bá»‹ giÃ¡n Ä‘oáº¡n.'), { status: 400 })));
  });
  const fields: Record<string, string> = {};
  const files: { name: string; content: Buffer }[] = [];
  let invalid: string | undefined;
  await new Promise<void>((resolve, fail) => {
    let parser: ReturnType<typeof Busboy>;
    try { parser = Busboy({ headers: req.headers, defParamCharset: 'utf8', limits: { files: MAX_EVIDENCE_FILES_PER_UPLOAD, fileSize: MAX_EVIDENCE_FILE_SIZE, fields: 3, fieldSize: 8192, parts: 9 } }); }
    catch { fail(Object.assign(new Error('Biá»ƒu máº«u táº£i tá»‡p khÃ´ng há»£p lá»‡.'), { status: 400 })); return; }
    parser.on('field', (name, value, info) => {
      if (!['actual', 'evidence', 'completedChecklistIds'].includes(name) || name in fields || info.valueTruncated || info.nameTruncated) invalid = 'ThÃ´ng tin káº¿t quáº£ khÃ´ng há»£p lá»‡.';
      fields[name] = value;
    });
    parser.on('file', (field, stream, info) => {
      const chunks: Buffer[] = [];
      if (field !== 'files') invalid = 'TrÆ°á»ng tá»‡p khÃ´ng há»£p lá»‡.';
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('limit', () => { invalid = 'Má»—i tá»‡p tá»‘i Ä‘a 3 MB.'; });
      stream.on('error', fail);
      stream.on('end', () => {
        const name = basename((info.filename ?? '').replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '').trim();
        if (!name || name.length > 200 || stream.truncated) invalid ??= 'TÃªn tá»‡p khÃ´ng há»£p lá»‡ hoáº·c tá»‡p vÆ°á»£t 3 MB.';
        files.push({ name, content: Buffer.concat(chunks) });
      });
    });
    for (const event of ['filesLimit', 'fieldsLimit', 'partsLimit'] as const) parser.on(event, () => { invalid = 'Má»—i láº§n gá»­i tá»‘i Ä‘a 5 tá»‡p vÃ  cÃ¡c thÃ´ng tin káº¿t quáº£.'; });
    parser.on('error', () => fail(Object.assign(new Error('KhÃ´ng Ä‘á»c Ä‘Æ°á»£c biá»ƒu máº«u táº£i tá»‡p.'), { status: 400 })));
    parser.on('close', resolve);
    parser.end(raw);
  });
  if (invalid) reject(invalid, invalid.includes('3 MB') ? 413 : 400);
  if (!fields.actual?.trim() || !Number.isFinite(Number(fields.actual)) || Number(fields.actual) < 0) reject('Nháº­p sá»‘ lÆ°á»£ng thá»±c táº¿ Ä‘Ã£ hoÃ n thÃ nh, tá»« 0 trá»Ÿ lÃªn.');
  if ((fields.evidence ?? '').length > 2000) reject('MÃ´ táº£ minh chá»©ng tá»‘i Ä‘a 2.000 kÃ½ tá»±.');
  const validated: ParsedEvidence['files'] = [];
  for (const file of files) {
    if (!file.content.length) reject('KhÃ´ng gá»­i tá»‡p trá»‘ng.');
    const extension = extname(file.name).slice(1).toLowerCase();
    let mimeType: string;
    if (['txt', 'csv'].includes(extension)) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(file.content); } catch { reject('Tá»‡p vÄƒn báº£n cáº§n dÃ¹ng mÃ£ UTF-8.'); }
      if (file.content.includes(0)) reject('Ná»™i dung tá»‡p vÄƒn báº£n khÃ´ng há»£p lá»‡.');
      mimeType = extension === 'csv' ? 'text/csv' : 'text/plain';
    } else {
      let detected;
      try { detected = await fileTypeFromBuffer(file.content); } catch { reject('KhÃ´ng nháº­n dáº¡ng Ä‘Æ°á»£c ná»™i dung tá»‡p.'); }
      const normalizedExtension = extension === 'jpeg' ? 'jpg' : extension;
      if (!detected || !['jpg', 'png', 'webp', 'pdf', 'docx', 'xlsx'].includes(detected.ext) || detected.ext !== normalizedExtension) reject('Chá»‰ nháº­n áº£nh JPG/PNG/WebP, PDF, DOCX, XLSX, TXT hoáº·c CSV cÃ³ ná»™i dung Ä‘Ãºng Ä‘á»‹nh dáº¡ng.');
      mimeType = detected.mime;
    }
    validated.push({ ...file, mimeType });
  }
  let completedChecklistIds: string[] | undefined;
  if (fields.completedChecklistIds !== undefined) {
    try { completedChecklistIds = JSON.parse(fields.completedChecklistIds); } catch { reject('Checklist khÃ´ng há»£p lá»‡.'); }
    if (!Array.isArray(completedChecklistIds) || completedChecklistIds.length > 30 || completedChecklistIds.some(item => typeof item !== 'string' || item.length > 128)) reject('Checklist khÃ´ng há»£p lá»‡.');
  }
  return { actual: Number(fields.actual), evidence: fields.evidence ?? '', files: validated, ...(completedChecklistIds !== undefined ? { completedChecklistIds } : {}) };
}

