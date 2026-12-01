import { get, post } from './http';
import type { Command, Store } from '../shared/domain';

export interface WorkspaceResponse {
  userId: string;
  data: Store;
}

/** Tải lại dữ liệu làm việc và quyền mới nhất từ backend. */
export function getWorkspace(): Promise<WorkspaceResponse> {
  return get('/session');
}

/** Gửi lệnh nghiệp vụ; backend kiểm tra quyền và cập nhật dữ liệu. */
export function sendCommand(command: Command): Promise<WorkspaceResponse> {
  return post('/commands', command);
}

/** Lưu kết quả KPI cùng các tệp minh chứng trong một request multipart. */
export function saveIndicatorResult(id: string, actual: number, evidence: string, files: File[]): Promise<WorkspaceResponse> {
  const form = new FormData();
  form.append('actual', String(actual));
  form.append('evidence', evidence);
  for (const file of files) form.append('files', file, file.name);
  return post(`/indicators/${encodeURIComponent(id)}/result`, form, 60_000);
}

/** Lưu tiến độ nhiệm vụ, checklist và tệp minh chứng. */
export function saveTaskProgress(
  id: string,
  progress: number,
  evidence: string,
  files: File[],
  submit: boolean,
  completedChecklistIds?: string[],
): Promise<WorkspaceResponse> {
  const form = new FormData();
  form.append('actual', String(progress));
  form.append('evidence', evidence);
  if (completedChecklistIds !== undefined) {
    form.append('completedChecklistIds', JSON.stringify(completedChecklistIds));
  }
  for (const file of files) form.append('files', file, file.name);
  const query = new URLSearchParams({ submit: submit ? '1' : '0' });
  return post(`/tasks/${encodeURIComponent(id)}/result?${query}`, form, 60_000);
}
