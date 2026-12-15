import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const LOCK_ID = 72840118n;
const directory = fileURLToPath(new URL("./", import.meta.url));

function checksum(sql) {
  return createHash("sha256").update(sql).digest("hex");
}

export async function migrate(pool) {
  const client = await pool.connect();
  let locked = false;
  try {
    await client.query("select pg_advisory_lock($1::bigint)", [LOCK_ID.toString()]);
    locked = true;
    await client.query(`
      create table if not exists virgo_schema_migrations(
        version text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      )
    `);

    async function apply(version, sql) {
      const digest = checksum(sql);
      const existing = await client.query(
        "select checksum from virgo_schema_migrations where version=$1",
        [version],
      );
      if (existing.rows.length) {
        if (existing.rows[0].checksum !== digest)
          throw new Error(
            `Applied migration ${version} was modified. Add a new migration instead of editing an applied file.`,
          );
        return;
      }
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query(
          "insert into virgo_schema_migrations(version,checksum) values($1,$2)",
          [version, digest],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
      }
    }

    const baseline = await readFile(join(directory, "schema.sql"), "utf8");
    await apply("0001_baseline", baseline);

    const migrationDirectory = join(directory, "migrations");
    const files = (await readdir(migrationDirectory))
      .filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/.test(name))
      .sort();
    for (const name of files) {
      const version = basename(name, ".sql");
      const sql = await readFile(join(migrationDirectory, name), "utf8");
      await apply(version, sql);
    }
  } finally {
    if (locked)
      await client.query("select pg_advisory_unlock($1::bigint)", [LOCK_ID.toString()]).catch(() => {});
    client.release();
  }
}
