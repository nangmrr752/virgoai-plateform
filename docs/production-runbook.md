# Virgo AI production operations runbook

This runbook supplements the alpha installation guide. Complete the acceptance
checks in a staging environment before using organizational data.

## Pre-deployment gates

- Pin the application image by immutable digest; do not deploy `latest`.
- Use a dedicated namespace and a dedicated PostgreSQL database per organization.
- Keep PostgreSQL, the inference API, the executor API and its Docker daemon off
  public networks. Apply network policies and upstream firewall rules.
- Store `virgo-config` in a secret manager or encrypted Kubernetes Secret. The
  Secret must include `DATABASE_URL`, `SETUP_KEY`, `SETTINGS_KEY`, `ORIGIN` and `MODEL_URL`.
  Add optional integration credentials only when needed.
- Use an application database role with privileges limited to its database and
  schema. The role must be able to run the checked-in migrations at startup.
- Configure an HTTPS ingress. The chart supports `ingress.enabled`,
  `ingress.className`, host/path rules and references to pre-created TLS Secrets.
  Set `ORIGIN` to the exact external origin. Set `TRUST_PROXY=true` only when
  traffic can reach the app exclusively via a trusted proxy that overwrites
  forwarded headers.
- Configure the model server to restrict access and avoid sending prompts,
  retrieved documents or prior turns to an untrusted provider.
- Keep `CODER_EXECUTOR_TOKEN` and Git credentials in the executor environment,
  never in the platform container or client browser. Use an exact repository
  allowlist and branch-prefix allowlist.
- Keep at least one break-glass local administrator when OIDC is enabled.
- Verify the application image contains `api.mjs`, `agents.mjs`, `security.mjs`, `mcp.mjs`, `migrate.mjs` and the numbered migrations directory before rollout. Use the image health check and a successful `/health/ready` response as deployment gates.
- The platform container runs as a non-root user with a read-only root filesystem and a bounded temporary filesystem. Do not add application features that require persistent local container writes; persist operational data in PostgreSQL or a separately managed service.
- Provision the TLS Secret before enabling Helm ingress. Set `PG_POOL_MAX` according to the PostgreSQL connection budget across application instances and maintenance jobs.

## Database upgrades

The application runs migrations before opening its HTTP listener. It uses a
PostgreSQL advisory lock so simultaneous starts cannot run the same migration.
The initial schema is recorded as `0001_baseline`; later SQL files under
`platform/migrations` are applied in lexical version order.

Migration checksums are immutable. If an applied file has changed, startup
stops instead of silently accepting schema drift. Add a new forward migration
rather than editing an old file. Each migration and its history record are
committed in one transaction. A migration failure leaves that migration
unrecorded and prevents the application from starting.

Before a rollout:

1. Take a database backup and verify that `pg_restore --list` can read it.
2. Restore the backup into a separate empty staging database.
3. Deploy the candidate image against that staging database.
4. Run login, chat, knowledge, agent, incident triage and role-boundary smoke
   tests with synthetic data.
5. Confirm migration history and review logs before promoting the image.

Do not assume an older application image can run against a newer schema.
Use a forward fix or restore a verified database snapshot for recovery.

## Helm ingress and runtime configuration

The chart supports optional ingress, an ingress class, annotations, host/path rules and TLS Secret references. Create the TLS Secret in the release namespace before enabling ingress. For example, set the following values in a reviewed deployment values file:

```yaml
imagePullSecrets: []
replicas: 1
ingress:
  enabled: true
  className: nginx
  hosts:
    - host: ai.example.org
      paths:
        - path: /
          pathType: Prefix
  tls:
    - hosts:
        - ai.example.org
      secretName: virgo-ai-tls
```

The deployment includes startup, readiness and liveness probes. Readiness checks PostgreSQL connectivity; model server availability must be monitored separately. The root filesystem is read-only and `/tmp` is a bounded ephemeral volume. Pod scheduling controls, pull secrets and resource limits should be set explicitly for the target cluster.

### Rolling upgrades and replicas

For the first upgrade from local limits, drain traffic and stop the old API pods before admitting traffic to the new version. Schedule downtime for this transition. Confirm migration 0007 has run and every replica uses the same PostgreSQL primary, secrets and `INFERENCE_CAPACITY` (default 8). Unlogged counters and leases reset after a database crash or failover. Drain existing streams before reopening traffic after failover.

Set `replicas` to two or more for redundancy. Helm prefers different nodes and defaults to a disruption budget of one available pod when scaled out. Subsequent rolling upgrades allow one surge pod and zero unavailable pods. Watch rollout status and readiness. SIGTERM makes readiness fail while existing requests drain. Keep the 190-second grace period.

Budget `PG_POOL_MAX × replicas` (default 20 per pod), plus surge and draining pods, migration clients, backups and administrative headroom below PostgreSQL's connection limit. Multiply `AGENT_WORKERS` by the active replica count when sizing model capacity. Chat leases are shared independently of agent workers.

## Scheduled Kubernetes backups

The Helm chart provides an opt-in PostgreSQL backup CronJob:

```sh
helm upgrade --install virgo platform/helm \
  --set-string image="$IMAGE_DIGEST" \
  --set backup.enabled=true \
  --set backup.schedule="0 2 * * *" \
  --set backup.retentionDays=14 \
  --set backup.storage.size=50Gi \
  --wait
```

The CronJob reads only the `DATABASE_URL` key from `virgo-config`, dumps a
custom-format archive, excludes active session/challenge table data, verifies
the archive index and rotates old files on its PVC. It does not back up
Kubernetes Secrets or model weights.

The PVC is not an off-site backup. Configure encrypted volume snapshots or a
separate off-cluster replication/export process, and monitor CronJob failures
and available volume capacity. Restrict access to backup archives: they contain
application prompts, documents, conversations, agent memory, audit entries and
incident records.

## Compose backup and restore

Run backups from `platform/`:

```sh
./backup.sh /path/to/private-backups
```

Store backups outside the repository, encrypt them and copy them off the host.
Restore only into a newly created empty test database:

```sh
RESTORE_DATABASE_URL='postgresql://virgo:...@db-host/virgo_restore_test' \
CONFIRM_EMPTY_DATABASE=YES \
./restore.sh /path/to/private-backups/virgo-YYYYMMDDTHHMMSSZ.dump
```

The restore helper verifies the archive and uses a single transaction. It does
not drop existing objects. Never point it at the live production database.
Validate row counts, document access, model routing and OIDC login before
considering a recovered database usable.

## Health and operations

- `/health/live` indicates that the HTTP process is serving.
- `/health/ready` checks PostgreSQL connectivity. It intentionally does not
  require model server availability; alert on model reachability separately.
- Watch deployment restarts, migration failures, PostgreSQL storage, connection
  saturation, executor queue/concurrency, backup job failures and feed-ingestion
  health.
- Forward audit records to a separately administered, append-only destination
  if privileged database administrators must not be able to alter audit history.
- Set an explicit log/data retention policy. Export required audit and incident
  evidence before deletion.

## Recovery exercise

At least quarterly, restore the latest backup to an isolated database and deploy
the matching application image. Verify:

- migration history and application startup;
- user/team/role boundaries and agent private memory;
- chat history and selected Knowledge documents;
- usage budgets and audit records;
- security events, incident links, triage and decisions;
- OIDC login and break-glass administrator access.

Record the backup timestamp, image digest, migration versions, restore duration,
validation results and follow-up actions. A backup is not considered proven
until a restore exercise succeeds.

## Encrypted off-site copies and recovery drills

Build the separate tools image from the platform directory with
`docker build -f Dockerfile.backup-tools -t "$TOOLS_IMAGE" .`. Publish it to your
registry and pin its digest in `backup.toolsImage`. It includes PostgreSQL 17
clients. Use a compatible database version. Test with synthetic records first.

Generate an age key pair on the recovery host with `age-keygen -o identity`.
Keep the identity offline with a second protected copy. Supply only its public
recipient to the backup deployment. Create a dedicated upload Secret with
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_DEFAULT_REGION`. Limit
it to upload and object metadata reads for the chosen prefix. Use a separate
bucket or prefix per installation. Example Helm overrides follow.

```yaml
backup:
  enabled: true
  toolsImage: registry.example.org/virgo-backup:tested
  offsite:
    enabled: true
    endpoint: https://storage.example.org
    bucket: example-backups
    prefix: virgo/production
    recipient: replace-with-age-public-recipient
    existingSecret: virgo-upload
```

Allow space for the local dump and encrypted copy on the PVC. Encrypt the
volume and restrict access. A failed upload or size check fails the job and
leaves the verified local dump available. Alert on failed jobs. Configure
retention at the bucket, for example with this 90-day lifecycle rule. Set
noncurrent version retention separately on versioned buckets.

```json
{"Rules":[{"ID":"virgo","Status":"Enabled","Filter":{"Prefix":"virgo/production/"},"Expiration":{"Days":90}}]}
```

Run `sh /tools/restore-drill.sh` in the tools image on an isolated recovery
host. Supply the matching `S3_ENDPOINT`, `S3_BUCKET`, `S3_PREFIX`, read-only
AWS credentials with list and get access, and `AGE_IDENTITY` pointing to the
mounted private key. Supply `PGHOST`, `PGUSER`, `PGPASSWORD` and optionally
`PGPORT` for a dedicated disposable PostgreSQL server. The account needs
CREATEDB and access to the postgres maintenance database. Never target a
production server. Restored SQL can execute database code. Allow temporary
space for both encrypted and decrypted archives.

For monthly automation in a separate recovery environment, enable
`backup.drill.enabled` with the same storage settings and tools image.
Set `backup.drill.existingSecret` to the recovery environment Secret containing
the AWS and PG variables and `backup.drill.identitySecret` to a separate
Secret with the identity in its `key` field. Keep the private key out of
the source cluster. Size `backup.drill.scratchSize` for both files.

The drill checks the newest encrypted dump, applies migrations, requires
nonempty people, resources and turns and an audit entry within 48 hours.
Quiet installations may fail the freshness check. Check logs for the exit
status and duration. After an interrupted job check for leftover drill_
databases on the disposable server. Record each exercise below.

| UTC date | Archive | Restore seconds | Recovery target | Result | Owner and follow-up |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

## Monitoring

Scrape GET /metrics on the API pod's separate metrics port (9464). Limit
access with network policy. The HTTP ingress does not route to that port.
Use either `metrics.annotations=true` for pod discovery or
`metrics.serviceMonitor=true` for Prometheus Operator. The latter requires
the ServiceMonitor CRD. Enable `metrics.rules=true` with the ServiceMonitor
and PrometheusRule CRD. Ensure the operator selects these objects and keeps
the namespace and virgo_release labels. Route alerts through Alertmanager.

The rules cover unavailable targets, sustained pool waits, queue age over
five minutes, model error ratios above 10% for ten minutes and, when the
backup job is enabled, no successful backup within 26 hours. Adjust for
non-daily schedules. Deploy migration 0008 before updating backup jobs.
The job needs insert and update rights on backup_runs. It records success
after configured upload checks. Verify recovery separately.

Aggregate shared gauges (leases, queues, approvals and backup timestamp)
with max across replicas. Sum rates for local counters. Chat model timings
cover the whole admitted workflow including tools and persistence. Agent
timings cover each upstream request through response headers. MCP labels
use numeric server IDs. No prompts, query strings or account labels are
included. Probe readiness independently for end-to-end service checks.
