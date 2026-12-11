import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdir, cp, access, writeFile, unlink, mkdtemp } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import EmbeddedPostgres from 'embedded-postgres';
import { migrate } from '../../src/db.js';

export async function testDatabase() {
  const name = 'test_' + randomBytes(8).toString('hex');
  let cluster: EmbeddedPostgres | undefined;
  let stopCluster = async () => {};
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const root = join(tmpdir(), 'hackmatch-postgres-tests');
    await mkdir(root, { recursive: true });
    const directory = await mkdtemp(join(root, name));
    const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
    const address = socket.address(); if (!address || typeof address === 'string') throw new Error('Missing port');
    const port = address.port;
    await new Promise<void>(done => socket.close(() => done()));
    const password = randomBytes(24).toString('hex');
    if (process.platform === 'win32') {
      // initdb re-executes itself using the Windows locale; its binary path must be ASCII.
      const source = resolve(dirname(fileURLToPath(import.meta.resolve('@embedded-postgres/windows-x64'))), '../native');
      const native = join(root, 'native-17.12');
      try { await access(join(native, 'bin', 'initdb.exe')); } catch { await cp(source, native, { recursive: true }); }
      if (/[^\x20-\x7e]/.test(root)) throw new Error('Use TEST_DATABASE_URL when the Windows temporary path contains non-ASCII characters');
      const run = promisify(execFile);
      const passwordFile = join(directory, 'password');
      const data = join(directory, 'data');
      await writeFile(passwordFile, password + '\n');
      try { await run(join(native, 'bin', 'initdb.exe'), ['-D', data, '-U', 'postgres', '--auth=scram-sha-256', '--pwfile=' + passwordFile, '--locale=C', '--encoding=UTF8'], { windowsHide: true }); }
      finally { await unlink(passwordFile); }
      const control = async (args: string[]) => {
        const child = spawn(join(native, 'bin', 'pg_ctl.exe'), args, { windowsHide: true, stdio: 'ignore' });
        const [code] = await once(child, 'exit');
        if (code !== 0) throw new Error('PostgreSQL cluster control failed; inspect the temporary server.log');
      };
      await control(['start', '-D', data, '-o', '-h 127.0.0.1 -p ' + port, '-l', join(directory, 'server.log'), '-w']);
      stopCluster = () => control(['stop', '-D', data, '-m', 'fast', '-w']);
    } else {
      cluster = new EmbeddedPostgres({ databaseDir: directory, user: 'postgres', password, port, persistent: true, authMethod: 'scram-sha-256', autoRehydrateSymlinks: true, postgresFlags: ['-h', '127.0.0.1'], onLog: () => {}, onError: () => {} });
      await cluster.initialise(); await cluster.start();
      stopCluster = () => cluster!.stop();
    }
    url = 'postgres://postgres:' + password + '@127.0.0.1:' + port + '/postgres';
  }
  const admin = new pg.Pool({ connectionString: url });
  await admin.query('CREATE SCHEMA ' + name);
  const db = new pg.Pool({ connectionString: url, options: '-c search_path=' + name, max: 10 });
  await migrate(db);
  return { db, async close() {
    await db.end();
    await admin.query('DROP SCHEMA ' + name + ' CASCADE'); await admin.end();
    await stopCluster();
  } };
}
