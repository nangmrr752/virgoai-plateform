-- Durable agent queue (docs/design/agent-queues.md, step 1).
-- Runs left running by the previous version can't be resumed.
UPDATE agent_runs SET status='failed', error='Interrupted by upgrade', completed_at=now()
 WHERE status IN ('queued','running');

ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_status_check;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_status_check
  CHECK (status IN ('queued','running','waiting_approval','succeeded','failed','cancelled'));

ALTER TABLE agent_runs
  ADD COLUMN messages jsonb,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN not_before timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN active_ms integer NOT NULL DEFAULT 0,
  ADD COLUMN cancel_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN tool_in_progress boolean NOT NULL DEFAULT false;

CREATE INDEX agent_runs_queue ON agent_runs(id) WHERE status='queued';
CREATE INDEX agent_runs_lease ON agent_runs(lease_until) WHERE status='running';
CREATE INDEX agent_runs_active_person ON agent_runs(person) WHERE status IN ('queued','running','waiting_approval');
