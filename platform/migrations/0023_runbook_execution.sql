create table runbook_runs (
 id bigserial primary key,
 book bigint not null references runbook_versions(id),
 operator integer not null references people(id),
 environment text not null check(environment in ('Staging','Production')),
 steps jsonb not null,
 rollback text not null,
 status text not null default 'pending' check(status in ('pending','active','rejected','failed','completed','rolled_back','cancelled')),
 position integer not null default 0,
 history jsonb not null default '[]',
 created_at timestamptz not null default now()
);
create index runbook_operator on runbook_runs(operator,id desc);
alter table review_history drop constraint review_history_source_check;
alter table review_history add constraint review_history_source_check
 check(source in ('Agents','Studio','Security','Remediation','Runbook','Execution'));
