alter table security_incidents
  add column priority smallint check(priority between 1 and 4),
  add column due_at timestamptz,
  add column resolved_at timestamptz,
  add column resolution text;

create table incident_journal (
  id bigserial primary key,
  incident_id bigint not null references security_incidents on delete cascade,
  author integer not null references people,
  action text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index incident_journal_timeline on incident_journal(incident_id,id desc);

create table incident_tasks (
  id bigserial primary key,
  incident_id bigint not null references security_incidents on delete cascade,
  author integer not null references people,
  plan text not null,
  status text not null default 'pending' check(status in ('pending','approved','rejected','completed','cancelled')),
  created_at timestamptz not null default now()
);
create index incident_tasks_queue on incident_tasks(incident_id,status);
alter table review_history drop constraint review_history_source_check;
alter table review_history add constraint review_history_source_check
  check(source in ('Agents','Studio','Security','Remediation'));
