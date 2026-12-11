import express from 'express';
import cors from 'cors';
import type { Config } from './config.js';
import { errorHandler, notFound } from './errors.js';
import { createApi } from './api.js';
import type { Database } from './db.js';

export function createApp(config: Pick<Config, 'corsOrigin'>, services?: { db: Database; secret: string; now?: () => Date }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({
    origin: (origin, callback) => callback(null, origin === config.corsOrigin),
  }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/ready', async (_req, res) => {
    if (!services) { res.status(503).json({ error: { code: 'DATABASE_NOT_CONFIGURED', message: 'Configure DATABASE_URL to enable the application API' } }); return; }
    await services.db.query('SELECT 1');
    res.json({ status: 'ready' });
  });
  if (services) app.use('/api', createApi(services.db, services.secret, services.now));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
