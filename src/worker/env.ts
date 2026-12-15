import type {PoolEnvironment} from '../shared/rooms/pool.js';
/** Bindings are generated from wrangler.jsonc; secrets are supplied at deploy time. */
export interface WorkerEnv extends RuntimeBindings, PoolEnvironment {
  CHAT_CODE_PEPPER?: string;
  CHAT_CODE_HASHES?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  LOCAL_DEV?: boolean;
}
