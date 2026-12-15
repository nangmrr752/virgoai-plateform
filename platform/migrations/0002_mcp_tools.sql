-- Remote MCP servers and the tools discovered on them (docs/design/mcp-tools.md).
CREATE TABLE mcp_servers(
  id bigserial primary key,
  name text not null unique,
  url text not null,
  token_env text,
  teams jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  created_by integer references people(id) on delete set null,
  created_at timestamptz not null default now()
);

CREATE TABLE mcp_tools(
  id bigserial primary key,
  server_id bigint not null references mcp_servers(id) on delete cascade,
  name text not null,
  description text not null,
  input_schema jsonb not null,
  annotations jsonb not null default '{}'::jsonb,
  schema_hash text not null,
  effect text not null default 'read' check (effect in ('read','write')),
  approved boolean not null default false,
  allow_unreviewed_write boolean not null default false,
  approved_by integer references people(id) on delete set null,
  approved_at timestamptz,
  discovered_at timestamptz not null default now(),
  unique(server_id, name)
);
