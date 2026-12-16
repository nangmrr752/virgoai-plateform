-- Two-step sign-in. TOTP secrets are sealed by the application under
-- SETTINGS_KEY; totp_step is the last accepted time step (replay guard).
alter table people
  add column totp_secret text,
  add column totp_key_id text,
  add column totp_pending text,
  add column totp_pending_key text,
  add column totp_enabled_at timestamptz,
  add column totp_step bigint not null default 0;
create table mfa_tickets(
  token text primary key,
  person int not null references people(id) on delete cascade,
  expires timestamptz not null,
  attempts int not null default 0
);
create table mfa_recovery(
  person int not null references people(id) on delete cascade,
  hash text not null,
  used_at timestamptz,
  primary key (person, hash)
);
