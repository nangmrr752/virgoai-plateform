# Design: production readiness

Status: **Steps 1 and 2 implemented**. Step 3 remains proposed.

## Summary

Make Virgo safe to run as more than one copy, so one crash, node drain or upgrade no longer takes it down for everyone. Also add backups that leave the cluster, a restore drill that proves they work, and metrics that show problems before users report them. Everything stays on PostgreSQL: no Redis or other new service.

## Original problem

The original Helm chart refused more than one replica (`platform/helm/templates/app.yaml`): "sign-in throttling and inference admission are process-local". With one replica:

- Every upgrade, node drain or crash is an outage. The PodDisruptionBudget (`minAvailable: 1`) can only block a drain, not keep the service up.
- Long requests are cut off on restart. Chat streams can take up to 180 seconds and there is a 190-second stop grace period.
- One process limits how many users can be served.

Backups go to a volume in the same cluster. The runbook says plainly that this is not an off-site backup, and there is no routine that proves a restore works.

Health checks only say whether PostgreSQL answers. There are no numbers for queue depth, model latency, tool failures or sign-in throttling.

## State before step 1

| State | Where | Effect with 2+ replicas | Plan |
| --- | --- | --- | --- |
| Sign-in throttling (10 per account and 60 per address each minute) | `loginAttempts` Map in `api.mjs` | Limits multiply by the replica count | Move to PostgreSQL (step 1) |
| Chat admission (one stream per user, 8 per process) | `running` Set in `api.mjs` | One user can stream on every replica; the 8 cap is per process | Move to PostgreSQL leases (step 1) |
| Token reservations | `usage_reservations` table with an advisory lock | Already shared | No change |
| Agent queue and per-user run limit | `agent_runs` with `for update skip locked` and an advisory lock | Already shared; `AGENT_WORKERS` is per replica | No change; document it |
| Security feed polling | `pg_try_advisory_lock` | Already one poller | No change |
| Migrations | `pg_advisory_lock` at start-up | Already serialized | No change |
| Sessions, OIDC challenges | `sessions`, `challenges` tables | Already shared | No change |
| MCP clients | Per run or request | Fine | No change |
| Semantic index | `passages` table (pgvector) | Already shared | No change |

So only two things need to move. Everything else is already safe for several replicas.

## Design

### Step 1: run more than one replica (implemented)

**Sign-in throttling** moves to an unlogged table:

```sql
create unlogged table login_attempts(
  key text primary key,          -- 'ip:<address>' or 'account:<sha256 of email>'
  window_start timestamptz not null,
  count integer not null
);
```

One `insert … on conflict do update` per bucket increments the count, or resets it when the window is older than a minute, and returns the new count. The request is refused if any bucket is over its limit. The account key holds a hash of the email address, not the address itself. Old rows are deleted every minute by one replica, which takes an advisory lock for it. An unlogged table is fast and is emptied by a database crash, which only resets the throttle.

**Chat admission** uses short leases in a table, as the agent queue does:

```sql
create unlogged table inference_leases(
  id uuid primary key,
  person integer not null,
  replica text not null,
  expires_at timestamptz not null
);
```

Before a chat request streams, the server inserts a lease under an advisory transaction lock. It does so only if the user has no live lease and fewer than `INFERENCE_CAPACITY` leases (default 8) are live across all replicas. Leases last 60 seconds and are renewed every 20 seconds while the stream runs. They are deleted when it ends, and expire on their own if the process dies. Voice and Studio requests use the same path.

**Helm** drops the replica check and adds the following:
- `topologySpreadConstraints`, so replicas prefer different nodes;
- a rolling update with `maxUnavailable: 0`;
- a default PodDisruptionBudget of `minAvailable: 1` that only applies when `replicas > 1` (with one replica it would block node drains forever);
- a values note that `PG_POOL_MAX × replicas` plus backup and migration clients must fit in the database's connection limit.

**Readiness during shutdown:** on SIGTERM, `/health/ready` returns 503 at once, so the load balancer stops sending new requests to that replica while it finishes the ones in progress.

### Step 2: backups that leave the cluster, and a restore drill

The backup CronJob gains an optional upload step after its existing `pg_restore --list` check:

- **Target:** any S3-compatible bucket (AWS S3, MinIO, Cloudflare R2, Backblaze B2, Ceph), configured with `backup.offsite.endpoint`, `bucket` and `prefix`. Keys come from a Secret named in the values, never from values files.
- **Encryption:** each archive is encrypted with `age` for a public key in the values (`backup.offsite.recipient`), before it leaves the cluster. The private key is kept outside the cluster. The bucket provider never sees plaintext.
- **Retention:** done by the bucket's lifecycle rules. The runbook shows the rule; the CronJob doesn't delete remote files.
- **Check:** the job lists the uploaded object, compares its size, and fails loudly if either step fails.

A new **restore drill**, `platform/restore-drill.sh` and an optional monthly CronJob:
1. Download the newest archive and decrypt it, which needs the private key, so this runs where the key is.
2. Restore it into a new, empty database.
3. Run `migrate.mjs` against it, then a few checks: row counts for people, resources and turns are above zero, the newest audit entry is less than 48 hours old, and schema migrations are up to date.
4. Report the result and how long it took, then drop the database.

The runbook gets the drill steps and a recovery-time record to fill in.

### Step 3: metrics and alerts

`GET /metrics` in Prometheus text format, on a separate port (`METRICS_PORT`, default 9464), so it is never exposed through the ingress. No user data and no email addresses, only counts:

- `virgo_http_requests_total{route,status}` and `virgo_http_request_duration_seconds` (histogram), with route templates such as `/api/chat/:mod`, never raw paths;
- `virgo_inference_active`, `virgo_inference_rejected_total`, `virgo_model_request_duration_seconds{module}`, `virgo_model_errors_total{module}`;
- `virgo_agent_runs{status}`, `virgo_agent_queue_oldest_seconds`, `virgo_agent_approvals_pending`;
- `virgo_mcp_calls_total{server,ok}`, `virgo_mcp_call_duration_seconds{server}`;
- `virgo_login_throttled_total`, `virgo_db_pool_waiting`, `virgo_db_pool_total`;
- `virgo_backup_last_success_timestamp`, read from a small `backup_runs` table the CronJob writes.

Queue and backup values come from the database, so every replica reports the same numbers. The chart adds `prometheus.io` annotations and an optional `ServiceMonitor`, plus a `PrometheusRule` with alerts for:
- no successful backup in 26 hours;
- the oldest queued agent run waiting more than 5 minutes;
- model error rate above 10% for 10 minutes;
- readiness failing;
- database pool waits.

## Security

| Risk | Mitigation |
| --- | --- |
| Throttle bypass across replicas | Shared counters in PostgreSQL; account keys are hashed |
| Metrics exposing data | Separate port, not in the ingress; counts and route templates only, no user or prompt data |
| Backup archives leaving the cluster | Encrypted with `age` before upload; private key kept off the cluster; keys from a Secret |
| A restore drill touching production | The drill creates and drops its own database and refuses to run against the configured `DATABASE_URL` database name |

## Testing

- Two API processes against one database in `test.mjs`:
  - sign-in throttling holds across both;
  - one chat stream per user across both;
  - capacity is shared;
  - an expired lease frees capacity.
- Readiness returns 503 after SIGTERM while a stream finishes.
- `helm template` checks for `replicas: 3`: no failure, spread constraints and PodDisruptionBudget present.
- The backup script against MinIO in CI: upload, list, then download, decrypt and restore through the drill.
- `/metrics` parses as Prometheus text, contains no email addresses or prompt text, and is not served on the main port.

## Delivery plan

1. **Several replicas:** shared throttling and admission, Helm changes, readiness during shutdown, the two-process tests.
2. **Off-site backups and restore drill.**
3. **Metrics and alerts.**

## Open questions

1. Which S3-compatible storage will you use for off-site backups, and in which region?
2. Is `age` acceptable for backup encryption, or do you need a KMS (AWS KMS, Vault) instead?
3. Do you run Prometheus (or a compatible system such as Grafana Agent or VictoriaMetrics) in the cluster?
4. How many replicas do you plan to run, and what is your PostgreSQL connection limit?
