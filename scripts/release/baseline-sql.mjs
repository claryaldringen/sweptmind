#!/usr/bin/env node
// Prints the SQL that marks the baseline migration (the first entry of
// drizzle/meta/_journal.json) as already applied – WITHOUT executing the migration.
// It connects to nothing; pipe the output to psql yourself (see baseline-migrations.md).
//
// The values mirror drizzle-orm 0.45 (node_modules/drizzle-orm/migrator.js and
// pg-core/dialect.js):
//   hash       = sha256 (hex) of the whole .sql file as stored on disk
//   created_at = "when" of the journal entry (ms); a migration is applied only when
//                its "when" is greater than the newest created_at in the table
//   table      = drizzle.__drizzle_migrations (id serial, hash text, created_at bigint)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "drizzle");
const journal = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8"));
const entry = journal.entries[0];
if (!entry) {
  console.error("drizzle/meta/_journal.json has no entries – run `yarn db:generate --name baseline`");
  process.exit(1);
}
if (journal.entries.length > 1) {
  console.error(
    `-- NOTE: the journal has ${journal.entries.length} entries; only the first (${entry.tag}) is marked.\n` +
      "-- The later ones will be executed by `yarn db:migrate`.",
  );
}

const hash = createHash("sha256")
  .update(readFileSync(join(folder, `${entry.tag}.sql`)).toString())
  .digest("hex");
const when = Number(entry.when);
if (!Number.isSafeInteger(when)) {
  console.error(`Unexpected "when" in the journal: ${entry.when}`);
  process.exit(1);
}

console.log(`-- Marks ${entry.tag} as applied without running it. Idempotent.
BEGIN;
CREATE SCHEMA IF NOT EXISTS "drizzle";
CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);
INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at")
SELECT '${hash}', ${when}
 WHERE NOT EXISTS (
   SELECT 1 FROM "drizzle"."__drizzle_migrations" WHERE created_at >= ${when}
 );
SELECT id, hash, created_at FROM "drizzle"."__drizzle_migrations" ORDER BY created_at;
COMMIT;`);
