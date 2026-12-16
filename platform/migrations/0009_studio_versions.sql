alter table resources add column revision integer not null default 1;
create table studio_versions (
 resource integer references resources(id) on delete cascade,
 revision integer not null,
 title text not null,
 body text not null,
 saved_at timestamptz not null default now(),
 primary key(resource,revision)
);
