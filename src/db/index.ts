import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 5000,
      allowExitOnIdle: true,
    });

    global._postgresPool.on('error', (err: any) => {
      const msg = String(err?.message || err || '');
      if (
        msg.includes('Connection terminated') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ETIMEDOUT') ||
        err?.code === '57P01'
      ) {
        return;
      }
      console.warn('SQL pool idle client note:', msg);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });

export function isTransientSqlError(err: any): boolean {
  const msg = String(err?.message || err?.cause?.message || err || '');
  const code = String(err?.code || err?.cause?.code || '');
  return (
    msg.includes('Connection terminated') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('EPIPE') ||
    code === '57P01' ||
    code === '57P03' ||
    code === '08003' ||
    code === '08006'
  );
}

export async function withSqlRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isTransientSqlError(err)) throw err;
    await new Promise((r) => setTimeout(r, 150));
    return await fn();
  }
}
