alter table sessions
  add column public_id uuid unique not null default gen_random_uuid(),
  add column started timestamptz,
  add column method text not null default 'legacy';
alter table sessions alter column started set default now();
create index sessions_by_person on sessions(person,expires);

-- Only retain configured group matches, never the whole directory token.
alter table people
  add column directory_groups text[] not null default '{}',
  add column directory_synced timestamptz;

create function directory_matches(workspace text, claims text[])
returns text[] language sql stable as $$
  select array(
    select distinct g->>'directory'
    from workspace_access w cross join lateral jsonb_array_elements(w.config->'groups') g
    where w.team=workspace and g->>'directory' = any(claims)
      and g->>'directory' <> ''
    order by 1
  )
$$;

-- Keep the manual grants and recompute directory-derived access from the
-- current workspace policy, including when a mapping is removed.
create or replace function access_grants(workspace text, account integer)
returns jsonb language sql stable as $$
  select coalesce((
    select coalesce(w.grants -> account::text,'[]'::jsonb) ||
      coalesce((
        select jsonb_agg(distinct permission)
        from people p
        cross join lateral jsonb_array_elements(w.config->'groups') g
        cross join lateral jsonb_array_elements(w.config->'roles') r
        cross join lateral jsonb_array_elements_text(r->'permissions') permission
        where p.id=account and p.team=w.team and p.hash is null
          and p.identity is not null and p.role<>'disabled'
          and g->>'directory'=any(p.directory_groups)
          and (g->'roles') ? (r->>'name')
      ),'[]'::jsonb)
    from workspace_access w where w.team=workspace
  ),'[]'::jsonb)
$$;
