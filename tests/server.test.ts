import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const loader = import.meta.resolve('tsx');

async function freePort(): Promise<number> {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  const port = address.port;
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stop(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

async function start(cwd: string, env: Record<string, string | undefined>) {
  const childEnv = { ...process.env };
  for (const name of ['PORT', 'NODE_ENV', 'CORS_ORIGIN']) delete childEnv[name];
  const child = spawn(process.execPath, ['--import', loader, entry], {
    cwd, env: { ...childEnv, ...env }, windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  return { child, output: () => output };
}

async function waitForOutput(child: ChildProcessWithoutNullStreams, output: () => string, text: string) {
  const deadline = Date.now() + 10000;
  while (!output().includes(text)) {
    if (child.exitCode !== null) throw new Error('Server exited before readiness: ' + output());
    if (Date.now() >= deadline) throw new Error('Server readiness timed out: ' + output());
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

describe('real server startup', () => {
  it('rejects invalid PORT before opening a listener and exits nonzero', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'hackmatch-demo33-invalid-'));
    const { child, output } = await start(cwd, { PORT: 'not-a-port', NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:3000' });
    try {
      const [code] = await once(child, 'exit');
      expect(code).toBe(1);
      expect(output()).toContain('PORT must be an integer between 1 and 65535');
      expect(output()).not.toContain('listening');
    } finally {
      await stop(child);
      await rmdir(cwd);
    }
  }, 15000);

  it('loads .env from the checkout and serves health on its configured port', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'hackmatch-demo33-env-'));
    const port = await freePort();
    await writeFile(join(cwd, '.env'), 'PORT=' + port + '\nNODE_ENV=test\nCORS_ORIGIN=https://frontend.example\n');
    const { child, output } = await start(cwd, {});
    try {
      await waitForOutput(child, output, 'listening');
      const response = await fetch('http://127.0.0.1:' + port + '/api/health', {
        headers: { Origin: 'https://frontend.example' }, signal: AbortSignal.timeout(5000),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
      expect(response.headers.get('access-control-allow-origin')).toBe('https://frontend.example');
    } finally {
      await stop(child);
      await unlink(join(cwd, '.env'));
      await rmdir(cwd);
    }
  }, 15000);

  it('gives existing process variables precedence over .env', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'hackmatch-demo33-override-'));
    const port = await freePort();
    await writeFile(join(cwd, '.env'), 'PORT=invalid\nNODE_ENV=invalid\nCORS_ORIGIN=invalid\n');
    const { child, output } = await start(cwd, { PORT: String(port), NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:3000' });
    try {
      await waitForOutput(child, output, 'listening');
      const response = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(5000) });
      expect(response.status).toBe(200);
    } finally {
      await stop(child);
      await unlink(join(cwd, '.env'));
      await rmdir(cwd);
    }
  }, 15000);

  it('exits with a clear error when the selected port is already occupied', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'hackmatch-demo33-busy-'));
    const socket = createServer();
    socket.listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const address = socket.address();
    if (!address || typeof address === 'string') throw new Error('Missing occupied port');
    const { child, output } = await start(cwd, { PORT: String(address.port), NODE_ENV: 'test', CORS_ORIGIN: 'http://localhost:3000' });
    try {
      const [code] = await once(child, 'exit');
      expect(code).toBe(1);
      expect(output()).toContain('PORT is already in use');
      expect(output()).not.toContain('listening');
    } finally {
      await stop(child);
      await new Promise<void>(resolve => socket.close(() => resolve()));
      await rmdir(cwd);
    }
  }, 15000);
});
