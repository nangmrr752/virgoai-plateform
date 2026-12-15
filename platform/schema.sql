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
