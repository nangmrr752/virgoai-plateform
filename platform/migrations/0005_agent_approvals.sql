-- Tool-call approval for queued agent runs (docs/design/agent-queues.md, step 2).
CREATE TABLE agent_approvals(
  id bigserial primary key,
  run_id bigint not null references agent_runs(id) on delete cascade,
  tool_call_id text not null,
  tool text not null,
  arguments jsonb not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','denied','expired')),
  decided_by integer references people(id) on delete set null,
  decided_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now(),
  unique(run_id, tool_call_id)
);
CREATE INDEX agent_approvals_pending ON agent_approvals(expires_at) WHERE status='pending';

ALTER TABLE agents ADD COLUMN require_approval boolean NOT NULL DEFAULT false;
