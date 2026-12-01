import { apiPath, get } from './http';
import type { EvidenceFile } from '../shared/evidence';

/** Lấy danh sách tệp minh chứng của một chỉ tiêu hoặc nhiệm vụ. */
export function getEvidenceAttachments(
  kind: 'indicators' | 'tasks',
  id: string,
): Promise<{ items: EvidenceFile[] }> {
  return get(`/${kind}/${encodeURIComponent(id)}/attachments`);
}

/** Trình duyệt tải trực tiếp tệp cùng cookie phiên. */
export function evidenceDownloadUrl(fileId: string, preview = false): string {
  const path = `/evidence/${encodeURIComponent(fileId)}`;
  return apiPath(preview ? path + '?preview=1' : path);
}
