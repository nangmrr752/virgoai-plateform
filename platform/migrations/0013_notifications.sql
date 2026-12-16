-- One row per notified item, claimed with insert-on-conflict so each item is
-- sent once across replicas. results holds per-destination HTTP status only.
create table notification_log(
  source text not null check (source in ('approval','incident','triage')),
  ref_id bigint not null,
  title text not null,
  results jsonb not null default '[]',
  created timestamptz not null default now(),
  primary key (source, ref_id)
);
create index notification_log_created on notification_log(created desc);
