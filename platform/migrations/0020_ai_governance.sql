create table ai_policies (
  team text primary key references teams(name),
  revision integer not null,
  models text[] not null default '{}',
  local_only boolean not null default false,
  screen_credentials boolean not null default false,
  prices jsonb not null default '[]'
);
create table person_budgets (
  person integer primary key references people(id) on delete cascade,
  monthly_tokens bigint not null check (monthly_tokens between 0 and 1000000000000)
);
create index usage_reservations_person_expiry on usage_reservations(person,expires);
