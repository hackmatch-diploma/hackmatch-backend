import dotenv from 'dotenv';
import { createApp } from './app.js';
import { ConfigurationError, loadConfig } from './config.js';
import { openDatabase, requiredSchemaVersion } from './db.js';

dotenv.config({ quiet: true });

async function start() {
  const config = loadConfig();
  const host = process.env.HOST ?? '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0', '::1', '::'].includes(host)) throw new ConfigurationError(['HOST must be a supported bind address']);
  const url = process.env.DATABASE_URL;
  if (config.nodeEnv === 'production' && !url) throw new ConfigurationError(['DATABASE_URL is required in production']);
  const secret = process.env.JWT_SECRET ?? '';
  if (url && secret.length < 32) throw new ConfigurationError(['JWT_SECRET must contain at least 32 characters when DATABASE_URL is set']);
  const db = url ? openDatabase(url) : undefined;
  try { if (db && !(await db.query('SELECT version FROM schema_migrations WHERE version=$1', [requiredSchemaVersion])).rowCount) throw new ConfigurationError(['Run database migrations before starting the API']); }
  catch (error) { await db?.end(); throw error; }
  const server = createApp(config, db ? { db, secret } : undefined).listen(config.port, host);

  server.on('listening', () => {
    console.log('HackMatch API listening on http://' + host + ':' + config.port);
    if (!db) console.warn('Health-only mode: set DATABASE_URL and JWT_SECRET to enable business routes. Check GET /api/ready.');
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error('Startup failed: PORT is already in use');
    } else {
      console.error('Startup failed: could not open the HTTP listener');
    }
    process.exitCode = 1;
    void db?.end();
  });

  const shutdown = () => {
    server.close((error) => {
      if (error) process.exitCode = 1;
      void db?.end();
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
start().catch((error: unknown) => {
  console.error(error instanceof ConfigurationError ? error.message : 'Startup failed');
  process.exitCode = 1;
});
