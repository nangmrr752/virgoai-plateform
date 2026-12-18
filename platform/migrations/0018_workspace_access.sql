-- Keep the configuration and its computed grants together. A revision is
-- published in one write, so workers never observe a half-applied membership.
create table workspace_access (
  team text primary key references teams(name),
  revision integer not null,
  config jsonb not null,
  grants jsonb not null
);

create function access_grants(workspace text, account integer)
returns jsonb language sql stable as $$
  select coalesce((select grants -> account::text from workspace_access
                   where team=workspace), '[]'::jsonb)
$$;

create function independent_review(workspace text, channel text)
returns boolean language sql stable as $$
  select coalesce((select (config->'independent') ? channel
                   from workspace_access where team=workspace),false)
$$;

-- Studio inputs are private by default. Only an independent checkpoint
-- exposes them to other reviewers, and only within the same workspace.
create function studio_decider(actor_id integer, owner_id integer)
returns boolean language sql stable as $$
  select exists (
    select 1 from people actor join people owner on owner.team=actor.team
    where actor.id=actor_id and owner.id=owner_id
      and actor.role!='disabled' and owner.role!='disabled'
      and (actor.role in ('admin','builder','developer')
           or access_grants(actor.team,actor.id) ? 'Studio')
      and case when independent_review(actor.team,'Studio') then
        actor.id<>owner.id and (actor.role='admin' or
          (owner.role<>'admin' and access_grants(actor.team,actor.id) ? 'StudioReview'))
      else actor.id=owner.id end
  )
$$;
