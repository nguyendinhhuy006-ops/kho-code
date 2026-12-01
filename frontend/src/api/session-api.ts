import { get, HttpError, post } from './http';
import type { WorkspaceResponse } from './workspace-api';

/** Đọc phiên đăng nhập hiện có khi ứng dụng khởi động. */
export async function getSession(): Promise<WorkspaceResponse | null> {
  try {
    return await get<WorkspaceResponse>('/session', 10_000);
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return null;
    throw error;
  }
}

/** Đăng nhập và nhận dữ liệu làm việc theo quyền của người dùng. */
export function login(email: string, password: string): Promise<WorkspaceResponse> {
  return post('/auth/login', { email, password });
}

/** Kết thúc phiên hiện tại ở backend. */
export function logout(): Promise<unknown> {
  return post('/auth/logout', {});
}

/** Đổi mật khẩu và để backend kết thúc các phiên đăng nhập khác. */
export function changePassword(currentPassword: string, newPassword: string): Promise<unknown> {
  return post('/auth/password', { currentPassword, newPassword });
}
