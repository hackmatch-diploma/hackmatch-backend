import dotenv from 'dotenv';
import { openDatabase, type Database } from '../db.js';
dotenv.config({ quiet: true });
export async function usingDatabase(action: (db: Database) => Promise<void>) {
  const url = process.env.DATABASE_URL;
  if (!url || !/^postgres(ql)?:\/\//.test(url)) throw new Error('Set DATABASE_URL to a PostgreSQL connection string');
  const db = openDatabase(url);
  try { await action(db); } finally { await db.end(); }
}
export function fail(error: unknown) {
  console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/g, '[database URL]') : 'Command failed');
  process.exitCode = 1;
}
