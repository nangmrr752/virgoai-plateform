create table runbook_versions (
  id bigserial primary key,
  incident_id bigint not null references security_incidents(id),
  team text not null references teams(name),
  version integer not null check(version > 0),
  title text not null,
  body text not null,
  author integer not null references people(id),
  status text not null check(status in ('draft','pending','approved','rejected','retired')),
  created_at timestamptz not null default now(),
  reviewer integer references people(id),
  decided_at timestamptz,
  unique(incident_id, version),
  check(reviewer is null or reviewer<>author)
);
create unique index runbook_pending on runbook_versions(incident_id) where status='pending';
create index runbook_lookup on runbook_versions(team,status,incident_id,version desc);
-- Retiring the current publication must not make an older procedure live again.
create view published_runbooks as
 select * from (
   select distinct on (team,incident_id) * from runbook_versions
   where status in ('approved','retired') order by team,incident_id,version desc
 ) v where status='approved';

alter table review_history drop constraint review_history_source_check;
alter table review_history add constraint review_history_source_check
  check(source in ('Agents','Studio','Security','Remediation','Runbook'));
