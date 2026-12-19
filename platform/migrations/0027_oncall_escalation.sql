-- On-call escalation for unacknowledged incidents. Settings live in
-- workspace_notifications.config (escalation_enabled,
-- escalation_timeout_minutes, escalation_max) and reuse the same
-- Telegram/webhook/email channels; this only adds incident state.
-- next_escalation_at is DB-driven so escalation survives restarts and
-- replicas claim due incidents with a conditional update.
alter table security_incidents
  add column acknowledged_by int references people(id),
  add column acknowledged_at timestamptz,
  add column escalation_count integer not null default 0 check (escalation_count >= 0),
  add column last_escalated_at timestamptz,
  add column next_escalation_at timestamptz;
create index security_incidents_escalation_due
  on security_incidents(next_escalation_at)
  where next_escalation_at is not null;
