import { readFile } from 'node:fs/promises';
import pg from 'pg';

export type Database = pg.Pool;
export type Sql = Pick<pg.PoolClient, 'query'>;

export async function transaction<T>(db: Database, action: (tx: Sql) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const migrations = ['001_initial.sql', '002_er_metadata.sql', '003_score_event_scope.sql'] as const;
export const requiredSchemaVersion = migrations.length;

export async function migrate(db: Database) {
  await transaction(db, async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(481201)');
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const { rows } = await tx.query<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map(row => row.version));
    for (const [index, filename] of migrations.entries()) {
      const version = index + 1;
      if (applied.has(version)) continue;
      const sql = await readFile(new URL('../migrations/' + filename, import.meta.url), 'utf8');
      await tx.query(sql);
      await tx.query('INSERT INTO schema_migrations(version) VALUES($1)', [version]);
    }
  });
}

export function openDatabase(url: string) {
  return new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 });
}
