import { post } from './http';
import type { Command } from '../shared/domain';
import type { WorkspaceResponse } from './workspace-api';

type AdminCommand = Extract<Command, { type: 'user.save' | 'access.save' | 'unit.save' | 'year.save' }>;

/** API Node nhận quyền, danh mục và thông tin tài khoản qua cùng tuyến lệnh. */
export function saveAdministration(command: AdminCommand, password?: string): Promise<WorkspaceResponse> {
  if (command.type === 'user.save' && password) {
    return post('/commands', { ...command, password });
  }

  return post('/commands', command);
}
