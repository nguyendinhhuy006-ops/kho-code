import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);

export function createAuthService() {
  const dummySalt = randomBytes(24).toString('hex');

  async function hashPassword(password: string, salt: string) {
    return (await derive(password, salt, 64) as Buffer).toString('hex');
  }

  async function createCredential(password: string) {
    const salt = randomBytes(24).toString('hex');
    return { salt, hash: await hashPassword(password, salt) };
  }

  const dummyHash = hashPassword(randomBytes(20).toString('hex'), dummySalt);
  async function verifyPassword(password: string, credential?: { salt: string; hash: string }) {
    const hash = await hashPassword(password, credential?.salt ?? dummySalt);
    const expected = credential?.hash ?? await dummyHash;
    return timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expected, 'hex')) && !!credential;
  }

  return { hashPassword, createCredential, verifyPassword };
}

export function validatePassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) {
    throw Object.assign(new Error('Mật khẩu cần có từ 12 đến 128 ký tự.'), { status: 400 });
  }
  return value;
}
