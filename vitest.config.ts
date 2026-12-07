import fs from 'node:fs/promises';
import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, 'src/db/migrations');
  const seedPath = path.join(import.meta.dirname, 'src/db/seed/dev_seed.sql');
  const [migrations, seedSql] = await Promise.all([
    readD1Migrations(migrationsPath),
    fs.readFile(seedPath, 'utf8'),
  ]);

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.toml' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_SEED_SQL: seedSql,
            ADMIN_TOKEN: 'test-admin-token',
            GEMINI_API_KEY: 'test-gemini-api-key',
          },
        },
      }),
    ],
  };
});
