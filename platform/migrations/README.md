# Database migrations

The first numbered migration, `0001_baseline`, is the immutable snapshot in `../schema.sql`. The runtime records its SHA-256 checksum in `virgo_schema_migrations` and applies each migration under a PostgreSQL advisory lock and transaction.

For every later schema change:

1. Add a new SQL file named `NNNN_short_description.sql` in this directory.
2. Never edit an already-applied migration or the baseline. The runtime verifies checksums and fails startup if an applied file has changed.
3. Keep each migration transactional and safe to retry only through the migration runner. Do not include explicit `BEGIN` or `COMMIT` statements.
4. Prefer additive changes and backward-compatible deployments. There is no automatic down-migration; use a separately reviewed forward migration to correct mistakes.
5. Test the migration against a disposable PostgreSQL database and validate backup/restore before production rollout.

Existing installations without a migration ledger are upgraded by applying the idempotent baseline once. It creates the ledger and then future numbered migrations are applied in order.
