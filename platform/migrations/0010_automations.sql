create table studio_automations (
 id serial primary key,
 person integer not null references people(id) on delete cascade,
 workflow integer not null references resources(id) on delete cascade,
 revision integer not null,
 followup integer references resources(id) on delete cascade,
 followup_revision integer,
 prompt text not null,
 hours integer not null check(hours in (0,1,6,24,168)),
 due timestamptz,
 approval boolean not null,
 hook text unique,
 enabled boolean not null default true,
 unique(person,workflow)
);
create table studio_runs (
 id serial primary key,
 automation integer not null references studio_automations(id) on delete cascade,
 trigger_type text not null,
 status text not null check(status in ('queued','running','pending','rejected','completed','failed')),
 stage integer not null default 0,
 input text not null,
 output text,
 error text,
 created timestamptz not null default now(),
 updated timestamptz not null default now()
);
create index studio_run_history on studio_runs(automation,id desc);
create unique index studio_active on studio_runs(automation) where status in ('queued','running','pending');
