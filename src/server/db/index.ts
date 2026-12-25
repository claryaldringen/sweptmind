import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

function createPool(): Pool {
  return new Pool({
    connectionString: env.DATABASE_URL,
    // One GraphQL request fans out into ~10 dataloader queries at once, and the cron
    // endpoints (push, calendar sync) run in the same process
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });
}

// Dev hot reload re-evaluates this module; without the cache every reload would leave
// another pool (and its connections) behind until Postgres runs out of them.
const globalForDb = globalThis as typeof globalThis & { __sweptmindPgPool?: Pool };

const pool = globalForDb.__sweptmindPgPool ?? createPool();
if (process.env.NODE_ENV !== "production") globalForDb.__sweptmindPgPool = pool;

export const db = drizzle(pool, { schema });
export type Database = typeof db;
