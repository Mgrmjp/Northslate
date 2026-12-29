import { Client } from 'pg';
import type { Mode } from '../providers/permissions';
import { WorkerError } from '../worker-error';

export function databaseUrl(mode: Mode, env: NodeJS.ProcessEnv) {
  const fixture = mode === 'fixture';
  if (fixture && env.NODE_ENV === 'production') throw new WorkerError('Fixtures disabled in production');
  const key = fixture ? 'DATABASE_URL_FIXTURE' : 'DATABASE_URL';
  const value = env[key];
  if (!value) throw new WorkerError(`${key} is required`);
  const url = URL.parse(value);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
      url.pathname.length < 2 || fixture !== (url.pathname === '/northslate_fixture')) {
    throw new WorkerError(`Invalid database target for ${key}`);
  }
  return value;
}

export async function connect(mode: Mode) {
  const client = new Client({ connectionString: databaseUrl(mode, process.env), connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    // Verify the actual destination before giving callers a connection, even behind a proxy.
    const result = await client.query('select current_database() as name');
    if ((result.rows[0].name === 'northslate_fixture') !== (mode === 'fixture')) {
      throw new WorkerError('Database mode mismatch');
    }
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}
