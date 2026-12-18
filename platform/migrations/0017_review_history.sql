create table review_history (
  source text not null check(source in ('Agents','Studio','Security')),
  request_id bigint not null,
  run_id bigint not null,
  reviewer integer not null references people(id),
  approved boolean not null,
  note text not null check(length(note)<=500),
  decided_at timestamptz not null default now(),
  primary key(source,request_id)
);
create index review_history_person on review_history(reviewer,decided_at desc);
