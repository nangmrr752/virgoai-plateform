-- Studio approvals are announced to their owner by email.
alter table notification_log drop constraint notification_log_source_check;
alter table notification_log add constraint notification_log_source_check
  check (source in ('approval','incident','triage','studio'));
