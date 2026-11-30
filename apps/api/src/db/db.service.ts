import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow } from 'pg';
import { config } from '../config';

export type Tx = {
  query<T extends QueryResultRow = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T extends QueryResultRow = any>(sql: string, params?: unknown[]): Promise<T | null>;
  client: PoolClient;
};

const wrap = (client: PoolClient): Tx => ({
  client,
  async query(sql, params) {
    const r = await client.query(sql, params as any[]);
    return r.rows;
  },
  async one(sql, params) {
    const r = await client.query(sql, params as any[]);
    return (r.rows[0] as any) ?? null;
  },
});

/**
 * Database access. Every tenant query runs inside `tenant(schoolId, fn)`, which opens a
 * transaction and sets `app.school_id` transaction-locally. Postgres RLS policies use that
 * value, so a query that forgets a WHERE school_id still cannot see another school's rows.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool = new Pool({ connectionString: config.DATABASE_URL, max: 20 });

  async tenant<T>(schoolId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(schoolId)) throw new Error('Invalid tenant id');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.school_id', $1, true)", [schoolId]);
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** Platform-level transaction (no tenant set: tenant tables are invisible). */
  async platform<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.school_id', '', true)");
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
