import { deleteRequest } from './http';
import type { WorkspaceResponse } from './workspace-api';

export function deleteTask(id: string, version: string): Promise<WorkspaceResponse> {
  return deleteRequest(`/tasks/${encodeURIComponent(id)}`, { version });
}
