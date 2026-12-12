import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { Pool } from "pg";
import { ensureDatabaseReady, type AppDatabase } from "./bootstrap";
import * as schema from "./schema";

export type DbAdapterKind = "postgres" | "pglite";

interface DbHandle {
  db: AppDatabase;
  adapter: DbAdapterKind;
  readyPromise?: Promise<void>;
}

const globalForDb = globalThis as unknown as {
  __photocopyDbHandle?: DbHandle;
};

export function getDb(): { db: AppDatabase; adapter: DbAdapterKind } {
  if (globalForDb.__photocopyDbHandle) {
    return {
      db: globalForDb.__photocopyDbHandle.db,
      adapter: globalForDb.__photocopyDbHandle.adapter,
    };
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 5,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
    const db = drizzlePg(pool, { schema });
    globalForDb.__photocopyDbHandle = { db, adapter: "postgres" };
    return { db, adapter: "postgres" };
  }

  if (process.env.VERCEL === "1") {
    throw new Error(
      "DATABASE_URL is required on Vercel (embedded PGlite filesystem is not persistent on serverless).",
    );
  }

  const dataDir = path.join(process.cwd(), ".data", "pglite");
  fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzlePglite(client, { schema }) as unknown as AppDatabase;
  globalForDb.__photocopyDbHandle = { db, adapter: "pglite" };
  return { db, adapter: "pglite" };
}

export async function getReadyDb(): Promise<{
  db: AppDatabase;
  adapter: DbAdapterKind;
}> {
  const { db, adapter } = getDb();
  const handle = globalForDb.__photocopyDbHandle!;
  if (!handle.readyPromise) {
    handle.readyPromise = ensureDatabaseReady(db).catch((err) => {
      handle.readyPromise = undefined;
      throw err;
    });
  }
  await handle.readyPromise;
  return { db, adapter };
}

export async function createInMemoryTestDb(): Promise<{
  db: AppDatabase;
  client: PGlite;
}> {
  const client = new PGlite();
  const db = drizzlePglite(client, { schema }) as unknown as AppDatabase;
  await ensureDatabaseReady(db);
  return { db, client };
}
