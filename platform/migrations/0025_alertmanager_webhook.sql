-- One Alertmanager webhook token per workspace. Only the SHA-256 hash of the
-- token is stored; the token itself is shown once when generated or rotated.
create table alertmanager_webhooks (
  team text primary key references teams(name),
  token_hash text not null unique,
  created_by int references people(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_used_at timestamptz
);
