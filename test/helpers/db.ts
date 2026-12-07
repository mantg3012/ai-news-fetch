import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

function splitSqlStatements(sql: string): string[] {
  const withoutComments = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  return withoutComments
    .split(/;\s*(?:\n|$)/)
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
}

export async function resetAndSeedDb(): Promise<void> {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

  await env.DB.batch([
    env.DB.prepare('DELETE FROM alerts'),
    env.DB.prepare('DELETE FROM event_impacts'),
    env.DB.prepare('DELETE FROM items'),
    env.DB.prepare('DELETE FROM snapshots'),
    env.DB.prepare('DELETE FROM events'),
    env.DB.prepare('DELETE FROM apps'),
    env.DB.prepare('DELETE FROM sources'),
  ]);

  const seedStatements = splitSqlStatements(env.TEST_SEED_SQL);
  await env.DB.batch(seedStatements.map((stmt) => env.DB.prepare(stmt)));
}
