alter table studio_runs drop constraint studio_runs_status_check;
alter table studio_runs add constraint studio_runs_status_check
 check(status in ('queued','running','pending','rejected','completed','failed','cancelled'));
create index studio_run_status on studio_runs(status,automation,id desc);
