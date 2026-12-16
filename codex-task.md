# Task for Codex: Virgo AI Platform, production readiness step 1 (several replicas)

## Context

Repository: `nangmrr752/virgoai-plateform`. The application is in `platform/`:
- Node 22+, ESM, Express 5, PostgreSQL through `pg`, React 19 and Vite.
- Main files:
  - `api.mjs`: server, auth, chat, budgets;
  - `agents.mjs`: agents, the durable run queue and approvals;
  - `mcp.mjs`: MCP tools;
  - `security.mjs`, `features.mjs`, `capabilities.mjs`, `integrations.mjs`;
  - `migrate.mjs` with `migrations/NNNN_*.sql`;
  - `src/*.jsx`: UI;
  - `helm/`: Kubernetes chart;
  - `test.mjs`: integration tests, which start real `api.mjs` processes against PostgreSQL.

Read these first:
- `docs/design/production-readiness.md`: the design for this task. Implement **step 1 only**. It may still be in open PR 26 (`claude/great-wright-jw27nd`); if `main` doesn't have it, read it from that branch.
- `docs/design/agent-queues.md` and `docs/design/mcp-tools.md`: show the patterns already used (leases, advisory locks, `for update skip locked`).
- `CONTRIBUTING.md`, `ROADMAP.md`, `CHANGELOG.md`, `platform/README.md`, `docs/production-runbook.md`.

## Goal

Make it safe to run more than one API replica. Only two pieces of state are process-local today. Everything else already shares state through PostgreSQL; leave it alone.

1. **Sign-in throttling**: the `loginAttempts` Map and `consumeLoginAttempt()` in `platform/api.mjs`. Limits: 10 per account and 60 per IP address per 60-second window.
2. **Chat admission**: the `running` Set in `platform/api.mjs`, inside `app.post("/api/chat/:mod")`. The rule is one active stream per user and at most 8 at once. The same path serves Chat, Studio, Bots and the other modules.

## What to build

1. **Migration `platform/migrations/0007_shared_admission.sql`** (new file; never edit existing migrations, they are checksummed):
   ```sql
   create unlogged table login_attempts(key text primary key, window_start timestamptz not null, count integer not null);
   create unlogged table inference_leases(id uuid primary key, person integer not null, replica text not null, expires_at timestamptz not null);
   create index inference_leases_expiry on inference_leases(expires_at);
   ```
   Update the migration list asserted in `test.mjs` (search for `"0006_chat_tools"`).

2. **Shared sign-in throttling** in `api.mjs`:
   - Replace the Map with one `insert … on conflict(key) do update` per bucket. It resets the count when `window_start` is older than 60 seconds, otherwise increments it, and returns the count.
   - Refuse with the existing 429 message when any bucket is over its limit.
   - Account keys are `account:` plus the SHA-256 of the lower-cased email address, never the plain address. IP keys are `ip:<address>`.
   - Clean up expired rows once a minute, under `pg_try_advisory_lock`, so only one replica does it.
   - Remove the old Map and its interval.

3. **Shared chat admission** in `api.mjs`:
   - Before streaming, inside a transaction with `pg_advisory_xact_lock(hashtext('inference-admission'))`:
     - delete expired leases;
     - refuse with 429 "Inference capacity reached. Try again shortly." if the user has a live lease, or if the live count is at least `INFERENCE_CAPACITY` (env, default 8);
     - otherwise insert a lease with `expires_at = now() + 60s` and `replica = os.hostname()`.
   - Renew the lease every 20 seconds while the request runs.
   - Delete the lease in the existing `finally`.
   - Remove the `running` Set.

4. **Readiness during shutdown:** in `shutdown()` in `api.mjs`, set a flag so `/health/ready` returns `503 {ok:false, shutting_down:true}` right away. `/health/live` stays 200.

5. **Helm (`platform/helm`):**
   - Remove the `fail` in `templates/app.yaml` that rejects `replicas != 1`.
   - Add a rolling update with `maxSurge: 1` and `maxUnavailable: 0`.
   - Add a soft `topologySpreadConstraints` on `kubernetes.io/hostname`.
   - Render `templates/pdb.yaml` only when `replicas > 1`.
   - In `values.yaml`, document that `PG_POOL_MAX × replicas` plus backup and migration clients must fit the database connection limit, and that `AGENT_WORKERS` is per replica.
   - Check: `helm template platform/helm --set replicas=3 --set-string image=x` must succeed, and so must `--set replicas=1`. CI runs a Helm validation job; see `.github/workflows/ci.yml`.

6. **Tests in `platform/test.mjs`.** Add a test that starts **two** `api.mjs` processes on different ports against the same test schema; copy how the existing tests spawn one, with `PGOPTIONS` set to the search path. Check:
   - sign-in throttling holds across both processes: 10 bad attempts spread over A and B, then the next is 429 on either;
   - one chat stream per user across processes: hold a stream open on A with a slow mock model, then a request on B gets 429;
   - capacity is shared: run with `INFERENCE_CAPACITY=1`;
   - an expired lease frees capacity: set `expires_at` in the past through `db.query`;
   - `/health/ready` returns 503 after SIGTERM while a stream is still open.

   Never skip or weaken existing tests. Make timing-dependent checks deterministic. The agent queue's recovery loop already caused one race; see the comments near `AGENT_RECOVERY_MS`.

7. **Docs:**
   - `docs/design/production-readiness.md`: mark step 1 done.
   - `CHANGELOG.md` and `platform/README.md`: production runtime settings, `INFERENCE_CAPACITY`.
   - `docs/production-runbook.md`: replicas, connection budget, rolling upgrades.
   - `ROADMAP.md`: the Operations row.

## How to run things

```bash
cd platform && npm ci
```

```bash
cd platform && npm run build
```

```bash
cd platform && TEST_DATABASE_URL=postgres://USER@127.0.0.1:5432/DB npm test
```

The tests need PostgreSQL 16 with the `vector` extension available, because the semantic tests need it; see the CI workflow. Run the full suite several times before pushing; it must pass every time.

## Rules

- Branch from the latest `main`. Keep the change limited to step 1. Don't start steps 2 or 3 (off-site backups, metrics).
- Signed-off commits (`git commit -s`, DCO; see `CONTRIBUTING.md`). Open the PR as a draft, using `.github/pull_request_template.md`.
- Never send user data to external services. Never log email addresses, prompts or tool arguments. Audit entries keep their current style.
- Match the existing code style of each file. Don't reformat whole files; `api.mjs` and `agents.mjs` aren't Prettier-formatted.
- The database is the only shared component: no Redis or other new service.
- Keep every existing API response shape and error message unless the design says otherwise.

## Definition of done

- Build passes, and the full test suite passes repeatedly, including the new two-process test.
- `helm template` works for 1 and 3 replicas, and the CI Helm job passes.
- No process-local throttling or admission state is left in `api.mjs`.
- Docs are updated as listed above. The draft PR describes the change and the test results.

## Later work (not part of this task)

- Production readiness step 2: `age`-encrypted off-site backups to S3-compatible storage, and a restore drill.
- Production readiness step 3: Prometheus `/metrics` on a separate port, plus alert rules.
- Open questions in the design doc that the owner still has to answer: storage provider, KMS or `age`, Prometheus, replica count and connection limit.
- MCP tools in Studio. External bot channels (Slack, Teams, Telegram). Knowledge OCR and source sync.
