import pg from "pg";
import { readdir } from "node:fs/promises";
import { migrate } from "./migrate.mjs";

if (!/^drill_[a-f0-9]{32}$/.test(process.env.PGDATABASE || ""))
  throw new Error("Expected a temporary drill database");
const pool = new pg.Pool();
try {
  await migrate(pool);
  const expected = 1 + (await readdir(new URL("./migrations/", import.meta.url)))
    .filter((file) => file.endsWith(".sql")).length;
  const { rows: [result] } = await pool.query(`
    select (select count(*) from people) as people,
           (select count(*) from resources) as resources,
           (select count(*) from turns) as turns,
           (select count(*) from virgo_schema_migrations) as versions,
           (select max(created) between now()-interval '48 hours' and now() from audit_log) as recent
  `);
  if (!result.recent || Number(result.versions) !== expected ||
      [result.people, result.resources, result.turns].some((count) => Number(count) < 1))
    throw new Error("Restore did not pass migration, data or audit freshness checks");
  console.log("Verified migrations, people, resources, turns and audit freshness");
} finally {
  await pool.end();
}
