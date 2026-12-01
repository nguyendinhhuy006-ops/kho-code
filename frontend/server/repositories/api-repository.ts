import type { createDatabase } from '../database.ts';

type Database = ReturnType<typeof createDatabase>;

/** Application data access for state, credentials, sessions and login throttling. */
export function createApiRepository(db: Database) {
  return {
    transaction: <T>(work: () => Promise<T>) => db.transaction(work),
    readStore: () => db.readStore(),
    writeStore: (value: unknown) => db.writeStore(value),
    findSession: async (tokenHash: string) => (await db.query(
      'SELECT user_id, expires FROM {{sessions}} WHERE token_hash=@arg1', [tokenHash],
    )).rows[0] as { user_id: string; expires: string } | undefined,
    findCredential: async (userId: string) => (await db.query(
      'SELECT salt,hash FROM {{credentials}} WHERE user_id=@arg1', [userId],
    )).rows[0] as { salt: string; hash: string } | undefined,
    findCredentialHash: async (userId: string) => (await db.query(
      'SELECT hash FROM {{credentials}} WHERE user_id=@arg1', [userId],
    )).rows[0] as { hash: string } | undefined,
    loginAttempt: async (key: string) => (await db.query(
      'SELECT count, until_time FROM {{attempts}} WHERE [key]=@arg1', [key],
    )).rows[0] as { count: number; until_time: string } | undefined,
    clearLoginAttempt: (key: string) => db.query('DELETE FROM {{attempts}} WHERE [key]=@arg1', [key]),
    recordLoginFailure: (key: string) => db.recordFailure(key),
    revokeSession: (tokenHash: string) => db.query('DELETE FROM {{sessions}} WHERE token_hash=@arg1', [tokenHash]),
    revokeExpiredSessions: (now: number) => db.query('DELETE FROM {{sessions}} WHERE expires < @arg1', [now]),
    createSession: (tokenHash: string, userId: string, expires: number) => db.query(
      'INSERT INTO {{sessions}}(token_hash,user_id,expires) VALUES(@arg1,@arg2,@arg3)', [tokenHash, userId, expires],
    ),
    updateCredential: (salt: string, hash: string, userId: string) => db.query(
      'UPDATE {{credentials}} SET salt=@arg1,hash=@arg2 WHERE user_id=@arg3', [salt, hash, userId],
    ),
    revokeOtherSessions: (userId: string, keepTokenHash: string) => db.query(
      'DELETE FROM {{sessions}} WHERE user_id=@arg1 AND token_hash<>@arg2', [userId, keepTokenHash],
    ),
    setCredential: (userId: string, salt: string, hash: string) => db.setCredential(userId, salt, hash),
  };
}
