# Database migrations

Virgo applies `schema.sql` as immutable baseline `0001_baseline` on the first
startup after migration tracking is introduced. Existing installations are
upgraded safely because the baseline uses idempotent `CREATE ... IF NOT EXISTS`
and additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements.

Add future migrations as sequentially numbered files:

```text
migrations/
  0002_add_example_index.sql
  0003_add_example_column.sql
```

Rules:

1. Never edit `schema.sql` or a migration after it has been applied to an
   environment. The runner checks SHA-256 checksums and refuses changed history.
2. Use forward-only, transactional DDL. The runner executes each file and its
   history insert in the same PostgreSQL transaction.
3. Do not use `CREATE INDEX CONCURRENTLY`, transaction control, or other
   statements PostgreSQL forbids inside a transaction. For a large production
   index, write a separately reviewed operational procedure.
4. Take and verify a database backup before risky schema changes.
5. Test upgrades from a copy of the prior production schema and data, not only
   against a fresh database.
6. Roll back an application release only when its schema remains backward
   compatible. Otherwise ship a forward fix or restore a verified backup.

A PostgreSQL advisory lock serializes migrations across application starts.
The application database role must be allowed to create/alter the application
schema and create the migration history table.
