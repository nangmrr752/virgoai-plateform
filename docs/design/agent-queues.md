# Design: durable agent queues

Status: **Steps 1 and 2 implemented** (queue, worker, recovery, cancel and tool-call approval).

## Summary

Run agents in the background instead of inside the web request that starts them. A run is stored in PostgreSQL first, then a worker in the same process picks it up, works through it and saves its progress after every step. Runs then survive a restart, can be cancelled, and can stop and wait for a person to approve a tool call. Approval is the main reason for this work: the roadmap's approval items for Studio, Bots and Agents and step 4 of [MCP tools](mcp-tools.md) all depend on it.

## Problem

Today `POST /api/agents/:id/run` calls `executeRun` in `platform/agents.mjs` and waits for the whole run before answering:

- **A restart loses the run.** The row in `agent_runs` stays `running` forever, and the token reservation is only freed when it expires.
- **A run can't wait.** The run has to finish inside the request and its 120-second timeout, so it can never pause for a person to approve a write tool.
- **The client has to stay connected.** If a phone loses signal, the user never sees the answer, although the run continues and is billed.
- **Limits live in memory.** The "one active run per user" rule uses a `Set` in the process, so it disappears on restart. This is acceptable only because the Helm chart enforces one replica.

## Goals

- A run that has started is either completed, failed or cancelled. It never stays `running` forever, even after a crash or a deploy.
- Users can start a run, close the page and come back to the result.
- A run can pause before a tool call that needs a person's approval, wait for hours if needed, then continue from where it stopped.
- Users can cancel their own queued, running or waiting runs.
- Today's limits still apply: tool rounds, the eight-call limit, token budgets, and one active run per user.
- Quick runs still feel immediate in the UI.

## Non-goals for the first version

- **A separate worker deployment or an external queue** (Redis, RabbitMQ, a cloud queue). PostgreSQL is already required, and the platform runs as one replica. The table design below also works for several replicas later.
- **Scheduled or recurring runs.** These are easy to add on top of the queue later.
- **Streaming partial answers.** The UI polls for status. Server-sent events can come later.
- **Retrying a failed model call automatically in the middle of a run.** A run that fails stays failed; the user can start it again.

## Design

### Run states

```
queued ──► running ──► succeeded
   │          │  ▲
   │          │  └──── (approved / denied) ──┐
   │          ├──► waiting_approval ─────────┘
   │          ├──► failed
   └──────────┴──► cancelled
```

- **queued:** saved, not yet claimed by a worker.
- **running:** a worker owns it and holds a lease.
- **waiting_approval:** stopped before a tool call that needs a person. No worker owns it.
- **succeeded / failed / cancelled:** final.

`waiting_approval` and `cancelled` are new. The run's 120-second time limit counts only time spent running, not time spent waiting.

### Saved progress

After each model reply and each tool call, the worker saves the conversation so far to the run. The run's `messages` column holds the same list of messages that is sent to the model today. `tool_trace` and the token counts are saved at the same moment. A worker that picks up a run continues from `messages`, so finished steps never run twice.

A tool call that was started but not saved when a process stopped is never repeated. On recovery the run fails with "Interrupted during a tool call", because repeating a write could do it twice. A run interrupted while waiting for the model is retried once from its saved messages.

### Claiming work

One worker loop runs inside the API process (`agent-worker.mjs`). It claims work with a single statement:

```sql
update agent_runs set status='running', lease_until=now()+interval '60 seconds', attempts=attempts+1
 where id = (select id from agent_runs
              where status='queued' and not_before <= now()
              order by id
              for update skip locked
              limit 1)
returning *;
```

`for update skip locked` means two workers never claim the same run. That matters once there are several replicas. While running, the worker extends the lease every 20 seconds.

- **Wake-up:** the process that queues a run wakes its own worker at once, and every worker also checks for queued runs every 5 seconds. (`pg_notify` can replace the poll when there are several replicas.)
- **Concurrency:** at most `AGENT_WORKERS` runs at once per process, 4 by default, and still one active run per user. The per-user rule becomes a check in the database (`not exists (... status in ('running','waiting_approval') and person=$1)`) instead of the in-memory `Set`.
- **Recovery:** at start-up, and every minute, a run whose lease ended goes back to `queued` if it hasn't started a tool call. Otherwise it fails, as described above. After 3 attempts it fails with "Run could not be completed".
- **Shutdown:** on SIGTERM the worker stops claiming work, waits up to 30 seconds for runs in progress, then leaves the rest for recovery.

### Approval before a tool call

Each tool already has an effect: built-in tools from `TOOL_CATALOG`, and MCP tools from their administrator review. A tool call needs approval when:

- the tool's effect is `write` and it does not have "Allow without human review", or
- the agent has the new **Require approval for every tool call** setting.

When a call needs approval, the worker saves a row in `agent_approvals` with the tool, its arguments and the reason, sets the run to `waiting_approval` and stops working on it. The person who started the run approves or denies it in the Agents screen; for MCP tools an administrator can too. Then:

- **Approved:** the run goes back to `queued` and the call runs when the run is next claimed. Hash pinning and the call limits are checked again at that moment.
- **Denied:** the model gets the result `{ "error": "A person denied this tool call" }` and continues.

Approvals expire after 24 hours. The run then fails with "Approval expired". All approvals and denials are audited, without the arguments, as tool calls are today.

### Token budgets

A worker makes a token reservation each time it starts working on a run and frees it when it stops: when the run reaches a final state, when it starts waiting for approval, or when the process stops (an unreleased reservation also expires on its own). Continuing after approval makes a new reservation. That way a run waiting overnight doesn't hold a workspace's budget.

### Delegation

`agents.delegate` runs a child agent inside the parent's step, as it does now, with the parent's lease. Child runs can't wait for approval in the first version: a tool call in a child run that needs approval is not made, and the child's model gets an error result saying so. This keeps one waiting run per chain and can be revisited later.

### Data model

Migration `0004_agent_queue.sql`:

```sql
alter table agent_runs drop constraint agent_runs_status_check;
alter table agent_runs add constraint agent_runs_status_check
  check (status in ('queued','running','waiting_approval','succeeded','failed','cancelled'));
alter table agent_runs
  add column messages jsonb,
  add column attempts integer not null default 0,
  add column lease_until timestamptz,
  add column not_before timestamptz not null default now(),
  add column active_ms integer not null default 0,
  add column cancel_requested boolean not null default false,
  add column tool_in_progress boolean not null default false;
create index agent_runs_queue on agent_runs(id) where status='queued';
create index agent_runs_lease on agent_runs(lease_until) where status='running';

create table agent_approvals(
  id bigserial primary key,
  run_id bigint not null references agent_runs(id) on delete cascade,
  tool text not null,
  arguments jsonb not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','denied','expired')),
  decided_by integer references people(id) on delete set null,
  decided_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now()
);
create index agent_approvals_pending on agent_approvals(run_id) where status='pending';

alter table agents add column require_approval boolean not null default false;
```

Rows that are `queued` or `running` when the migration runs are marked `failed` with "Interrupted by upgrade". Step 1 adds `messages` through `tool_in_progress` to `agent_runs`; `agent_approvals` and `agents.require_approval` come with step 2.

### API

- `POST /api/agents/:id/run` stores the run, waits up to `wait` seconds (0 to 30, default 30) and returns the finished run if it ends in time: `200` when it succeeded, `502` when it failed, `409` when it was cancelled. Otherwise it returns `202 {id, status}` and the client follows the run. Quick runs look the same as before.
- `GET /api/agents/runs/:runId`: the run's status, answer, trace and pending approval (owner only).
- `POST /api/agents/runs/:runId/cancel`: sets `cancel_requested`. The worker checks it between steps and stops the run as `cancelled`.
- `GET /api/agents/approvals`: pending approvals the user can decide.
- `POST /api/agents/approvals/:id` with `{decision: "approve" | "deny"}`.

### Interface

- The run panel shows the status (Queued, Running, Waiting for approval, Cancelled) and a **Cancel** button, and keeps updating after the page is reloaded.
- A waiting run shows an approval card with the tool name, its arguments in readable form and **Approve** / **Deny** buttons.
- An **Approvals** count appears in the Agents navigation while something is waiting.
- The agent editor gets a **Require approval for every tool call** checkbox.

## Security

| Risk | Mitigation |
| --- | --- |
| A write repeated after a crash | A started tool call is never repeated; the run fails instead |
| Approving a call that changed after it was shown | The saved arguments are what runs; MCP hash pinning is checked again before the call |
| Someone else approving a user's call | Only the run's owner, or an administrator for MCP tools, can decide; each decision is audited |
| A waiting run blocking budgets or capacity | Reservations are freed while waiting, and approvals expire after 24 hours |
| Sensitive data kept in `messages` | Same retention and access as `agent_runs.tool_trace` today; covered by the existing retention work |

## Testing

- Claiming: two workers never claim the same run; a run whose lease ended is recovered once; three attempts end in failure.
- A run interrupted during a tool call fails and does not repeat the call.
- Approval: a write tool pauses the run; approving continues it and calls the tool once; denying continues it without the call; expiry fails the run.
- Cancelling a queued, running and waiting run.
- `?wait=30` returns the finished run for a quick run and `202` for a slow one.
- Browser smoke test of the run panel and approval card at phone and desktop widths.

## Delivery plan

1. **Done.** **Queue and worker.** Migration, worker with leases and recovery, the new run endpoints, `?wait=30`, cancel, and the status in the run panel. No approvals yet.
2. **Done.** **Approvals.** `agent_approvals`, the approval rules above, the approval card and count, and the agent's **Require approval** setting. Write tools without "Allow without human review" become usable with approval. This completes MCP step 4 for Agents.
3. **Later:** Chat and Studio use the same queue for tool calls; scheduled runs; streaming.

## Open questions

1. Is 4 parallel runs per process a good default for your hardware and model servers?
2. Should approvals expire after 24 hours, or should the administrator set this?
3. Should administrators be able to approve any user's pending tool calls, or only those for MCP tools?
4. Should "Require approval for every tool call" be on by default for new agents?
