CREATE TABLE IF NOT EXISTS org(id int primary key check(id=1), name text not null, models jsonb not null);
CREATE TABLE IF NOT EXISTS people(id serial primary key, email text unique not null, hash text, role text not null, identity text unique);
CREATE TABLE IF NOT EXISTS sessions(token text primary key, person int references people, expires timestamptz not null);
CREATE TABLE IF NOT EXISTS resources(id serial primary key, kind text not null, title text not null, body text not null, author int references people);
CREATE TABLE IF NOT EXISTS events(id serial primary key, person int references people, module text, action text, ms integer, created timestamptz default now());
CREATE TABLE IF NOT EXISTS turns(id serial primary key, person int references people, module text, thread uuid, prompt text, answer text, created timestamptz default now());
CREATE INDEX IF NOT EXISTS personal_threads ON turns(person,module,thread,id);
CREATE INDEX IF NOT EXISTS event_dates ON events(created);
CREATE TABLE IF NOT EXISTS challenges(token text primary key, verifier text, expires timestamptz);
ALTER TABLE turns ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE turns ADD COLUMN IF NOT EXISTS favorite boolean NOT NULL DEFAULT false;
ALTER TABLE turns ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE turns ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]';
ALTER TABLE resources ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'all';
CREATE TABLE IF NOT EXISTS teams(name text PRIMARY KEY);
INSERT INTO teams VALUES ('General') ON CONFLICT DO NOTHING;
ALTER TABLE people ADD COLUMN IF NOT EXISTS team text NOT NULL DEFAULT 'General' REFERENCES teams(name);
CREATE INDEX IF NOT EXISTS people_by_team ON people(team,id);

CREATE TABLE IF NOT EXISTS audit_log(
  id bigserial primary key,
  person int references people,
  team text not null,
  module text not null,
  action text not null,
  ms integer,
  created timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS audit_log_dates ON audit_log(created DESC);
CREATE INDEX IF NOT EXISTS audit_log_team_dates ON audit_log(team,created DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;
DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
BEFORE UPDATE OR DELETE ON audit_log
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE IF NOT EXISTS model_usage(
  id bigserial primary key,
  person int references people,
  team text not null,
  module text not null,
  model text not null,
  input_tokens bigint not null check(input_tokens >= 0),
  output_tokens bigint not null check(output_tokens >= 0),
  estimated boolean not null default true,
  ms integer,
  created timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS model_usage_team_dates ON model_usage(team,created DESC);
CREATE INDEX IF NOT EXISTS model_usage_person_dates ON model_usage(person,created DESC);

CREATE TABLE IF NOT EXISTS team_budgets(
  team text primary key,
  monthly_tokens bigint not null default 0 check(monthly_tokens >= 0),
  updated_by int references people,
  updated_at timestamptz not null default now()
);

CREATE TABLE IF NOT EXISTS usage_reservations(
  id text primary key,
  person int references people,
  team text not null,
  reserved_tokens bigint not null check(reserved_tokens > 0),
  created timestamptz not null default now(),
  expires timestamptz not null
);
CREATE INDEX IF NOT EXISTS usage_reservations_team_expiry ON usage_reservations(team,expires);

CREATE TABLE IF NOT EXISTS agents(
  id bigserial primary key,
  team text not null references teams(name),
  owner int not null references people(id),
  name text not null,
  description text not null default '',
  instructions text not null,
  model text not null,
  audience text not null default 'all'
    check(audience in ('all','member','builder','analyst','developer','admin')),
  tools jsonb not null default '[]'::jsonb,
  memory_enabled boolean not null default false,
  allow_delegation boolean not null default false,
  max_tool_rounds smallint not null default 3 check(max_tool_rounds between 1 and 4),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(team,name)
);
CREATE INDEX IF NOT EXISTS agents_team_active ON agents(team,active,id);

CREATE TABLE IF NOT EXISTS agent_runs(
  id bigserial primary key,
  agent_id bigint not null references agents(id),
  parent_run bigint references agent_runs(id),
  person int not null references people(id),
  team text not null,
  status text not null check(status in ('queued','running','succeeded','failed')),
  prompt text not null,
  answer text,
  model text not null,
  tool_trace jsonb not null default '[]'::jsonb,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  estimated boolean not null default true,
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS agent_runs_person_history ON agent_runs(person,agent_id,id DESC);
CREATE INDEX IF NOT EXISTS agent_runs_parent ON agent_runs(parent_run);

CREATE TABLE IF NOT EXISTS agent_memories(
  id bigserial primary key,
  agent_id bigint not null references agents(id),
  person int not null references people(id),
  memory_key text not null,
  memory_value text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(agent_id,person,memory_key)
);
CREATE INDEX IF NOT EXISTS agent_memories_person ON agent_memories(agent_id,person,updated_at DESC);

CREATE TABLE IF NOT EXISTS security_incidents(
  id bigserial primary key,
  team text not null references teams(name),
  group_key text not null,
  source text not null,
  title text not null,
  severity text not null check(severity in ('critical','high','medium','low','info')),
  status text not null default 'open'
    check(status in ('open','triaged','awaiting_approval','resolved','closed')),
  summary text not null default '',
  occurrence_count integer not null default 0 check(occurrence_count >= 0),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  created_by int references people(id),
  assigned_to int references people(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS security_incidents_team_status ON security_incidents(team,status,updated_at DESC);
CREATE INDEX IF NOT EXISTS security_incidents_team_severity ON security_incidents(team,severity,last_seen DESC);
CREATE UNIQUE INDEX IF NOT EXISTS security_incidents_open_group
  ON security_incidents(team,group_key)
  WHERE status IN ('open','triaged','awaiting_approval');

CREATE TABLE IF NOT EXISTS security_events(
  id bigserial primary key,
  team text not null references teams(name),
  incident_id bigint references security_incidents(id) on delete set null,
  source text not null,
  fingerprint text not null,
  occurred_at timestamptz,
  severity text not null check(severity in ('critical','high','medium','low','info')),
  category text not null,
  summary text not null,
  message text not null,
  resource jsonb not null default '{}'::jsonb,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(team,source,fingerprint)
);
CREATE INDEX IF NOT EXISTS security_events_team_dates ON security_events(team,occurred_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS security_events_incident ON security_events(incident_id,id DESC);

CREATE TABLE IF NOT EXISTS security_incident_events(
  incident_id bigint not null references security_incidents(id) on delete cascade,
  event_id bigint not null unique references security_events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(incident_id,event_id)
);

CREATE TABLE IF NOT EXISTS security_triage(
  id bigserial primary key,
  incident_id bigint not null references security_incidents(id) on delete cascade,
  team text not null references teams(name),
  created_by int not null references people(id),
  model text not null,
  summary text not null,
  root_cause text not null,
  recommendation text not null,
  confidence numeric(4,3) not null default 0.5 check(confidence >= 0 and confidence <= 1),
  evidence jsonb not null default '[]'::jsonb,
  status text not null default 'pending_approval'
    check(status in ('pending_approval','approved','rejected')),
  decided_by int references people(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS security_triage_incident ON security_triage(incident_id,id DESC);

CREATE TABLE IF NOT EXISTS security_feed_runs(
  source text primary key,
  status text not null check(status in ('ok','failed','disabled')),
  last_attempt timestamptz not null default now(),
  last_success timestamptz,
  records_read integer not null default 0,
  new_events integer not null default 0,
  error text
);
