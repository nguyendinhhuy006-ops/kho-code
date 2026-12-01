import { API_PREFIX } from '../../api.config.ts';

export function apiPath(path: string): string {
  return API_PREFIX + path;
}

/** Gửi request cùng origin để Vite/Vercel chuyển tiếp tới backend đang cấu hình. */
export async function get<T>(path: string, timeoutMs = 15_000): Promise<T> {
  return send<T>(path, 'GET', undefined, timeoutMs);
}

/** Gửi JSON hoặc FormData; FormData tự đặt multipart boundary bởi trình duyệt. */
export async function post<T>(path: string, input: unknown, timeoutMs = 15_000): Promise<T> {
  return send<T>(path, 'POST', input, timeoutMs);
}

export async function put<T>(path: string, input: unknown, timeoutMs = 15_000): Promise<T> {
  return send<T>(path, 'PUT', input, timeoutMs);
}

export async function deleteRequest<T>(path: string, input?: unknown, timeoutMs = 15_000): Promise<T> {
  return send<T>(path, 'DELETE', input, timeoutMs);
}

async function send<T>(path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', input: unknown, timeoutMs: number): Promise<T> {
  const multipart = input instanceof FormData;
  let response: Response;

  try {
    response = await fetch(apiPath(path), {
      method,
      headers: input === undefined || multipart ? {} : { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: input === undefined ? undefined : multipart ? input : JSON.stringify(input),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.');
  }

  let payload: { message?: string };
  try {
    payload = await response.json();
  } catch {
    throw new Error('Máy chủ chưa sẵn sàng. Vui lòng thử lại.');
  }

  if (!response.ok) {
    throw new HttpError(response.status, payload.message ?? 'Thao tác chưa thành công.');
  }

  return payload as T;
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}
