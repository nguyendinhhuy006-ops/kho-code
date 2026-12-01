import { createAuthClient } from '@neon/neon-js/auth';

const authUrl = import.meta.env.VITE_NEON_AUTH_URL?.trim();

const client = authUrl ? createAuthClient(authUrl) : null;

export const isNeonAuthConfigured = client !== null;

function getClient() {
  if (!client) throw new Error('Chưa cấu hình địa chỉ Neon Auth.');
  return client;
}

/** Neon Auth quản lý phiên riêng cho trang đăng ký. */
export function getNeonSession() {
  return getClient().getSession();
}

export function registerWithNeon(name: string, email: string, password: string) {
  return getClient().signUp.email({ name, email, password });
}

export function signInWithNeon(email: string, password: string) {
  return getClient().signIn.email({ email, password });
}

export function signOutFromNeon() {
  return getClient().signOut();
}
