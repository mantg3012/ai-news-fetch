import type { D1Migration } from '@cloudflare/vitest-pool-workers';
import type { Env as AppEnv } from '../src/env';

declare module 'cloudflare:test' {
  interface ProvidedEnv extends AppEnv {
    TEST_MIGRATIONS: D1Migration[];
    TEST_SEED_SQL: string;
  }
}

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      TEST_MIGRATIONS: D1Migration[];
      TEST_SEED_SQL: string;
    }
    interface GlobalProps {
      mainModule: typeof import('../src/index');
    }
  }
}
