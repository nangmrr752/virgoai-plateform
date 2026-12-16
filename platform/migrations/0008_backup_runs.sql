create table backup_runs (
  singleton boolean primary key default true check (singleton),
  succeeded_at timestamptz not null default now()
);
