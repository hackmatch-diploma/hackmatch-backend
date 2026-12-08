import express from 'express';
import cors from 'cors';
import type { Config } from './config.js';
import { errorHandler, notFound } from './errors.js';

export function createApp(config: Pick<Config, 'corsOrigin'>) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({
    origin: (origin, callback) => callback(null, origin === config.corsOrigin),
  }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
