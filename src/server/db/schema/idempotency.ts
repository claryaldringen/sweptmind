import { pgTable, text, timestamp, jsonb, index, primaryKey } from "drizzle-orm/pg-core";
import { users } from "./auth";

/**
 * Mutations a client marked with an idempotency key (offline queue replay): the stored
 * answer is returned instead of executing the mutation again. `response` is null while
 * the mutation is running. Rows older than a week are deleted by `IdempotencyService`.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    operationName: text("operation_name").notNull(),
    claimId: text("claim_id").notNull(),
    response: jsonb("response").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.key] }),
    index("idempotency_keys_created_at_idx").on(table.createdAt),
  ],
);
