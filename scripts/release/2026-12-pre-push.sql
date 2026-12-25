-- Release 2026-12 – data preparation that must run BEFORE `yarn db:push`.
--
-- The new schema adds constraints that existing rows may violate:
--   1. users.calendar_target_list_id         -> lists.id (ON DELETE SET NULL)
--   2. users.google_calendar_target_list_id  -> lists.id (ON DELETE SET NULL)
--   3. users.sharing_default_list_id         -> lists.id (ON DELETE SET NULL)
--   4. UNIQUE subscriptions (stripe_subscription_id)
--   5. UNIQUE shared_tasks (source_task_id, connection_id)
-- The rest of the release (new tables payment_requests / payment_credits, new enum
-- values and types, new columns with defaults, dropping fio_api_calls) needs no data
-- preparation and is left to drizzle-kit.
--
-- Usage (see scripts/release/README.md):
--   dry run:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v dry_run=1 -f scripts/release/2026-12-pre-push.sql
--   for real: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/release/2026-12-pre-push.sql
--
-- Everything runs in one transaction. The script is idempotent – a second run reports
-- zeros and changes nothing. Removed rows are first copied into the schema
-- "release_2026_12" (drizzle-kit only looks at "public", so it ignores these tables);
-- drop that schema once the release is confirmed healthy.

\set ON_ERROR_STOP on

BEGIN;

-- Block concurrent writes that could add new violations while the script runs.
-- (Reads continue; the locks are released at COMMIT/ROLLBACK.)
LOCK TABLE users, lists, subscriptions, shared_tasks IN SHARE ROW EXCLUSIVE MODE;

CREATE SCHEMA IF NOT EXISTS release_2026_12;

-- ---------------------------------------------------------------------------
-- Report – state BEFORE the fixes
-- ---------------------------------------------------------------------------
\echo
\echo '=== BEFORE: rows that would violate the new constraints ==='

SELECT 'users.calendar_target_list_id -> missing list' AS check, count(*) AS rows
  FROM users u
 WHERE u.calendar_target_list_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.calendar_target_list_id)
UNION ALL
SELECT 'users.google_calendar_target_list_id -> missing list', count(*)
  FROM users u
 WHERE u.google_calendar_target_list_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.google_calendar_target_list_id)
UNION ALL
SELECT 'users.sharing_default_list_id -> missing list', count(*)
  FROM users u
 WHERE u.sharing_default_list_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.sharing_default_list_id)
UNION ALL
SELECT 'subscriptions: surplus rows with a duplicate stripe_subscription_id',
       coalesce(sum(n - 1), 0)
  FROM (SELECT count(*) AS n
          FROM subscriptions
         WHERE stripe_subscription_id IS NOT NULL
         GROUP BY stripe_subscription_id
        HAVING count(*) > 1) d
UNION ALL
SELECT 'shared_tasks: surplus rows with a duplicate (source_task_id, connection_id)',
       coalesce(sum(n - 1), 0)
  FROM (SELECT count(*) AS n
          FROM shared_tasks
         GROUP BY source_task_id, connection_id
        HAVING count(*) > 1) d;

-- Informational only (not a constraint, nothing is changed): a configured list that
-- exists but belongs to another user. The application ignores such a setting.
\echo
\echo '=== INFO: list settings pointing at another user''s list (left as they are) ==='
SELECT count(*) AS rows
  FROM users u
  JOIN lists l
    ON l.id IN (u.calendar_target_list_id, u.google_calendar_target_list_id, u.sharing_default_list_id)
 WHERE l.user_id <> u.id;

-- Informational: objects the push is expected to create / drop.
\echo
\echo '=== INFO: expected before the push – fio_api_calls exists, payment_* do not ==='
SELECT t.name AS table_name, to_regclass('public.' || t.name) IS NOT NULL AS exists
  FROM (VALUES ('fio_api_calls'), ('payment_requests'), ('payment_credits')) AS t (name);

-- ---------------------------------------------------------------------------
-- Safety stop: the same Stripe subscription stored for two different users cannot be
-- resolved mechanically (one of them would lose Premium). Decide by hand, then re-run.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  conflicting integer;
BEGIN
  SELECT count(*) INTO conflicting
    FROM (SELECT stripe_subscription_id
            FROM subscriptions
           WHERE stripe_subscription_id IS NOT NULL
           GROUP BY stripe_subscription_id
          HAVING count(DISTINCT user_id) > 1) x;
  IF conflicting > 0 THEN
    RAISE EXCEPTION
      '% Stripe subscription id(s) are stored for more than one user – resolve manually: SELECT * FROM subscriptions WHERE stripe_subscription_id IN (SELECT stripe_subscription_id FROM subscriptions GROUP BY 1 HAVING count(DISTINCT user_id) > 1) ORDER BY stripe_subscription_id;',
      conflicting;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Fix 1–3: dangling list ids -> NULL
-- The list no longer exists, so the setting already has no effect; NULL is exactly what
-- ON DELETE SET NULL would have left behind. The previous values are kept in the archive.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_2026_12.nulled_user_list_ids (
  user_id text NOT NULL,
  column_name text NOT NULL,
  list_id text NOT NULL,
  nulled_at timestamptz NOT NULL DEFAULT now()
);

WITH fixed AS (
  UPDATE users u
     SET calendar_target_list_id = NULL
    FROM (SELECT id, calendar_target_list_id AS old_list_id FROM users) o
   WHERE o.id = u.id
     AND u.calendar_target_list_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.calendar_target_list_id)
  RETURNING u.id, o.old_list_id
)
INSERT INTO release_2026_12.nulled_user_list_ids (user_id, column_name, list_id)
SELECT id, 'calendar_target_list_id', old_list_id FROM fixed;

WITH fixed AS (
  UPDATE users u
     SET google_calendar_target_list_id = NULL
    FROM (SELECT id, google_calendar_target_list_id AS old_list_id FROM users) o
   WHERE o.id = u.id
     AND u.google_calendar_target_list_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.google_calendar_target_list_id)
  RETURNING u.id, o.old_list_id
)
INSERT INTO release_2026_12.nulled_user_list_ids (user_id, column_name, list_id)
SELECT id, 'google_calendar_target_list_id', old_list_id FROM fixed;

WITH fixed AS (
  UPDATE users u
     SET sharing_default_list_id = NULL
    FROM (SELECT id, sharing_default_list_id AS old_list_id FROM users) o
   WHERE o.id = u.id
     AND u.sharing_default_list_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.sharing_default_list_id)
  RETURNING u.id, o.old_list_id
)
INSERT INTO release_2026_12.nulled_user_list_ids (user_id, column_name, list_id)
SELECT id, 'sharing_default_list_id', old_list_id FROM fixed;

-- ---------------------------------------------------------------------------
-- Fix 4: duplicate subscriptions.stripe_subscription_id (same user – see the stop above)
-- Keep ONE row per Stripe subscription: the one with the latest current_period_end,
-- because "paid until" is what decides Premium, so the user never loses paid time.
-- Ties: most recently updated, then most recently created, then highest id.
-- The surplus rows are archived as JSON and deleted. Rows without a Stripe id
-- (bank transfers) are never touched.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_2026_12.removed_subscriptions (
  id text NOT NULL,
  row_data jsonb NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now()
);

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY stripe_subscription_id
           ORDER BY current_period_end DESC, updated_at DESC, created_at DESC, id DESC
         ) AS rn
    FROM subscriptions
   WHERE stripe_subscription_id IS NOT NULL
), removed AS (
  DELETE FROM subscriptions s
   USING ranked r
   WHERE r.id = s.id
     AND r.rn > 1
  RETURNING s.*
)
INSERT INTO release_2026_12.removed_subscriptions (id, row_data)
SELECT id, to_jsonb(removed) FROM removed;

-- ---------------------------------------------------------------------------
-- Fix 5: duplicate shared_tasks (source_task_id, connection_id)
-- Keep the OLDEST share (created_at, then id): its copy is the one the recipient has had
-- from the start. Only the surplus link rows are deleted – the recipient's extra copies of
-- the task (target_task_id) stay as ordinary tasks; they just stop following the original.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_2026_12.removed_shared_tasks (
  id text NOT NULL,
  row_data jsonb NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now()
);

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY source_task_id, connection_id
           ORDER BY created_at ASC, id ASC
         ) AS rn
    FROM shared_tasks
), removed AS (
  DELETE FROM shared_tasks s
   USING ranked r
   WHERE r.id = s.id
     AND r.rn > 1
  RETURNING s.*
)
INSERT INTO release_2026_12.removed_shared_tasks (id, row_data)
SELECT id, to_jsonb(removed) FROM removed;

-- ---------------------------------------------------------------------------
-- Report – state AFTER the fixes (every count must be 0) and what was archived in total
-- ---------------------------------------------------------------------------
\echo
\echo '=== AFTER: every count must be 0 ==='

SELECT 'users.calendar_target_list_id -> missing list' AS check, count(*) AS rows
  FROM users u
 WHERE u.calendar_target_list_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.calendar_target_list_id)
UNION ALL
SELECT 'users.google_calendar_target_list_id -> missing list', count(*)
  FROM users u
 WHERE u.google_calendar_target_list_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.google_calendar_target_list_id)
UNION ALL
SELECT 'users.sharing_default_list_id -> missing list', count(*)
  FROM users u
 WHERE u.sharing_default_list_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM lists l WHERE l.id = u.sharing_default_list_id)
UNION ALL
SELECT 'subscriptions: surplus rows with a duplicate stripe_subscription_id',
       coalesce(sum(n - 1), 0)
  FROM (SELECT count(*) AS n
          FROM subscriptions
         WHERE stripe_subscription_id IS NOT NULL
         GROUP BY stripe_subscription_id
        HAVING count(*) > 1) d
UNION ALL
SELECT 'shared_tasks: surplus rows with a duplicate (source_task_id, connection_id)',
       coalesce(sum(n - 1), 0)
  FROM (SELECT count(*) AS n
          FROM shared_tasks
         GROUP BY source_task_id, connection_id
        HAVING count(*) > 1) d;

\echo
\echo '=== Archive in schema release_2026_12 (totals over all runs) ==='
SELECT 'nulled_user_list_ids' AS archive, count(*) AS rows FROM release_2026_12.nulled_user_list_ids
UNION ALL
SELECT 'removed_subscriptions', count(*) FROM release_2026_12.removed_subscriptions
UNION ALL
SELECT 'removed_shared_tasks', count(*) FROM release_2026_12.removed_shared_tasks;

\if :{?dry_run}
  \echo
  \echo 'DRY RUN – rolling back, nothing was changed.'
  ROLLBACK;
\else
  COMMIT;
  \echo
  \echo 'Committed.'
\endif
