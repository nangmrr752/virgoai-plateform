import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

const MIGRATION_LOCK_ID = 74828931n;
const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

function checksum(content) {
  return createHash("sha256").update(content).digest("hex");
}

async function applyMigration(client, version, content) {
  const digest = checksum(content);
  const existing = await client.query(
    "select checksum from virgo_schema_migrations where version=$1",
    [version],
  );
  if (existing.rows.length) {
    if (existing.rows[0].checksum !== digest) {
      throw new Error(
        `Migration ${version} has changed after it was applied. Create a new forward migration instead of editing an applied migration.`,
      );
    }
    return false;
  }

  await client.query("begin");
  try {
    await client.query(content);
    await client.query(
      "insert into virgo_schema_migrations(version,checksum) values($1,$2)",
      [version, digest],
    );
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    error.message = `Migration ${version} failed: ${error.message}`;
    throw error;
  }
}

/**
 * Apply the immutable schema baseline and ordered SQL migrations.
 *
 * The session-level advisory lock serializes application starts and releases
 * automatically if the connection is lost. Each migration and its history
 * row commit atomically in one PostgreSQL transaction.
 */
export async function migrate(pool) {
  const client = await pool.connect();
  let locked = false;
  const applied = [];
  try {
    await client.query("select pg_advisory_lock($1::bigint)", [
      MIGRATION_LOCK_ID.toString(),
    ]);
    locked = true;

    await client.query(`
      create table if not exists virgo_schema_migrations (
        version text primary key,
        checksum text not null check (checksum ~ '^[a-f0-9]{64}$'),
        applied_at timestamptz not null default now()
      )
    `);

    const baseline = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
    if (await applyMigration(client, "0001_baseline", baseline))
      applied.push("0001_baseline");

    const directory = new URL("./migrations/", import.meta.url);
    const entries = await readdir(directory, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
      .map((entry) => entry.name)
      .sort();

    for (const name of files) {
      if (!MIGRATION_NAME.test(name))
        throw new Error(`Invalid migration filename: ${name}`);
      const version = name.slice(0, -4);
      const sql = await readFile(new URL(name, directory), "utf8");
      if (!sql.trim()) throw new Error(`Migration ${version} is empty`);
      if (await applyMigration(client, version, sql)) applied.push(version);
    }
    return applied;
  } finally {
    if (locked)
      await client
        .query("select pg_advisory_unlock($1::bigint)", [
          MIGRATION_LOCK_ID.toString(),
        ])
        .catch(() => {});
    client.release();
  }
}
