import dotenv from 'dotenv';
import { createApp } from './app.js';
import { ConfigurationError, loadConfig } from './config.js';

dotenv.config({ quiet: true });

try {
  const config = loadConfig();
  const server = createApp(config).listen(config.port, '127.0.0.1');

  server.on('listening', () => {
    console.log('HackMatch API listening on http://127.0.0.1:' + config.port);
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error('Startup failed: PORT is already in use');
    } else {
      console.error('Startup failed: could not open the HTTP listener');
    }
    process.exitCode = 1;
  });

  const shutdown = () => {
    server.close((error) => {
      if (error) process.exitCode = 1;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error: unknown) {
  console.error(error instanceof ConfigurationError ? error.message : 'Startup failed');
  process.exitCode = 1;
}
