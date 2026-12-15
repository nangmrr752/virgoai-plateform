-- Per-tool daily limits and call records for MCP tools (docs/design/mcp-tools.md, step 3).
ALTER TABLE mcp_tools ADD COLUMN daily_limit integer CHECK (daily_limit IS NULL OR daily_limit BETWEEN 1 AND 100000);

CREATE TABLE mcp_calls(
  id bigserial primary key,
  tool_id bigint not null references mcp_tools(id) on delete cascade,
  team text,
  source text not null check (source in ('agent','admin_test')),
  ok boolean not null,
  ms integer not null,
  created_at timestamptz not null default now()
);
CREATE INDEX mcp_calls_tool_team_time ON mcp_calls(tool_id, team, created_at);
