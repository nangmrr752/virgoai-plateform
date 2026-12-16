-- Admin settings per integration. Secret fields are AES-256-GCM sealed by the
-- application under SETTINGS_KEY; key_id is a fingerprint of that key.
create table settings(
  kind text not null check (kind ~ '^[a-z_]{1,40}$'),
  name text not null check (length(name) between 1 and 60),
  enabled boolean not null default true,
  config jsonb not null default '{}',
  secrets text,
  key_id text,
  updated timestamptz not null default now(),
  updated_by int references people(id) on delete set null,
  primary key (kind, name),
  check ((secrets is null) = (key_id is null))
);
