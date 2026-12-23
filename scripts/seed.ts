import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { hash } from "bcryptjs";
import * as schema from "../src/server/db/schema";

config({ path: ".env.local" });

const OVERRIDE_FLAG = "--i-know-this-is-not-a-local-database";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * The seed creates an account with a publicly known password, and .env.local on the server
 * is the production config — so it only runs against a local database, outside production.
 */
function hostOf(url: string | undefined): string | null {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return null; // missing or not a URL
  }
}

// *.orb.local / *.localhost: Docker (OrbStack) containers on this machine
const isLocalHost = (host: string | null): boolean =>
  host !== null &&
  (LOCAL_HOSTS.has(host) || host.endsWith(".localhost") || host.endsWith(".orb.local"));

function refuseUnlessLocal(): void {
  if (process.argv.includes(OVERRIDE_FLAG)) return;

  const dbHost = hostOf(process.env.DATABASE_URL);
  const appHost = hostOf(process.env.AUTH_URL);
  let reason: string | null = null;
  if (process.env.NODE_ENV === "production") {
    reason = "NODE_ENV is production";
  } else if (!isLocalHost(dbHost)) {
    reason = `the database host "${dbHost ?? "?"}" is not local`;
  } else if (appHost !== null && !isLocalHost(appHost)) {
    // On the server the database is on localhost too — the public AUTH_URL gives it away
    reason = `AUTH_URL points to "${appHost}", so this looks like a deployed configuration`;
  }
  if (reason === null) return;

  console.error(
    `Refusing to seed: ${reason}.\n` +
      "The seed creates test@example.com with a known password. " +
      `To run it anyway: yarn db:seed ${OVERRIDE_FLAG}`,
  );
  process.exit(1);
}

async function seed() {
  refuseUnlessLocal();

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL!,
  });
  const db = drizzle(pool, { schema });

  console.log("Seeding database...");

  // Create a test user
  const hashedPassword = await hash("password123", 12);
  const [user] = await db
    .insert(schema.users)
    .values({
      name: "Test User",
      email: "test@example.com",
      hashedPassword,
    })
    .returning();

  console.log("Created user:", user.email);

  // Create default "Tasks" list
  const [defaultList] = await db
    .insert(schema.lists)
    .values({
      userId: user.id,
      name: "Tasks",
      isDefault: true,
      sortOrder: 0,
    })
    .returning();

  console.log("Created default list:", defaultList.name);

  // Create sample tasks
  const sampleTasks = [
    { title: "Buy groceries", sortOrder: 0 },
    { title: "Read a book", sortOrder: 1 },
    { title: "Go for a walk", sortOrder: 2 },
    { title: "Finish project report", sortOrder: 3, dueDate: "2026-03-10" },
    { title: "Call dentist", sortOrder: 4, isCompleted: true, completedAt: new Date() },
  ];

  for (const task of sampleTasks) {
    await db.insert(schema.tasks).values({
      userId: user.id,
      listId: defaultList.id,
      ...task,
    });
  }

  console.log(`Created ${sampleTasks.length} sample tasks`);

  // Create additional list
  const [shoppingList] = await db
    .insert(schema.lists)
    .values({
      userId: user.id,
      name: "Shopping",
      sortOrder: 1,
    })
    .returning();

  await db.insert(schema.tasks).values({
    userId: user.id,
    listId: shoppingList.id,
    title: "Milk",
    sortOrder: 0,
  });

  console.log("Created Shopping list with 1 task");

  await pool.end();
  console.log("Seed complete!");
}

seed().catch((e) => {
  console.error(e);
  process.exit(1);
});
