# Design: MCP tools for agents

Status: **Steps 1 to 3 implemented** (server registration, discovery, approval, agent use, limits, statistics and test calls). For agents, write tools also work with a person's approval of each call through the [agent queue](agent-queues.md). Chat can use approved tools that need no per-call review; Studio is still to come.

## Summary

Let administrators connect remote [Model Context Protocol](https://modelcontextprotocol.io) (MCP) servers and approve individual tools from them. Agent builders can then give an agent those approved tools next to the seven built-in ones. Every call is checked against the agent, the user and the tool's approval, is limited in time and size, and is recorded in the audit log.

## Problem

Agents can only use the seven tools hard-coded in `TOOL_CATALOG` in `platform/agents.mjs`. Each new capability, such as reading tickets, querying a metrics system or searching a wiki, means changing core code and releasing. MCP is a widely used standard for exposing tools to models, so supporting it lets teams reuse existing MCP servers instead of writing integrations.

## Goals

- Administrators register remote MCP servers and decide which of their tools are usable.
- Agent builders choose approved MCP tools for an agent, the same way they choose built-in tools.
- MCP tools follow the same limits as built-in tools: tool rounds, the eight-call limit, the 120-second run timeout and token budgets.
- A server cannot silently change what an approved tool does.
- Every call is auditable without copying prompts or tool data into the audit log.

## Non-goals for the first version

- **Local (stdio) MCP servers.** These run as child processes, and the platform container is non-root with a read-only filesystem. Teams that need one can run it behind an HTTP gateway on a separate host.
- **MCP resources, prompts and sampling.** Only tools are used.
- **OAuth sign-in to MCP servers.** Only a static bearer token per server.
- **Human approval in the middle of a run.** Agent runs are synchronous, so a run cannot wait for a person. This needs the durable agent queues listed in the roadmap.
- **Chat, Studio and Bots.** MCP tools are for Agents only at first.

## Design

### Server registration (Admin → Integrations → MCP servers)

An administrator adds a server with:

| Field | Rule |
| --- | --- |
| Name | Lowercase letters, digits and hyphens, unique, at most 32 characters. Used in tool names. |
| URL | MCP Streamable HTTP endpoint. HTTPS only, except `localhost` and Docker host names, matching `endpoint()` in `integrations.mjs`. Redirects are refused. |
| Token variable | Optional. The **name** of an environment variable that holds the bearer token. It must start with `MCP_TOKEN_`, such as `MCP_TOKEN_TICKETS`, so a server can never be pointed at unrelated secrets such as `DATABASE_URL`. The token itself is never stored in the database or sent to the browser. |
| Teams | Workspaces whose agents may use the server. Defaults to none. |

Keeping tokens in environment variables matches how every other integration is configured today and avoids adding an encryption key to manage. Storing encrypted tokens in the database is left as an open question.

### Tool discovery and approval

**Discover tools** calls `initialize` and then `tools/list`, and stores a snapshot of each tool: name, description, input schema and a SHA-256 hash of all three. Newly discovered tools are **not approved**.

For each tool the administrator sets:

- **Approved:** whether agents may use it.
- **Effect:** *read* or *write*, chosen by the administrator. A server's own hints, such as `readOnlyHint`, are shown but not trusted.
- **Write tools** are off by default and need a second, explicit "allow without human review" setting, because the first version cannot pause a run for approval.

When discovery runs again, or a call reports a different tool list, any tool whose hash changed is **unapproved automatically** and shown as "changed, needs review". This stops a server from replacing an approved tool's description or parameters with something else.

### Using tools in agents

- Approved MCP tools are listed in the agent editor under their server, named `mcp.<server>.<tool>`.
- The model sees a function name `mcp_<server>_<tool>`, cut to 64 characters with a short hash if needed to stay unique. The description is prefixed with `[External tool from <server>]`.
- `toolAllowed()` gains one rule: an MCP tool is active only if its server is enabled, the agent's workspace is in the server's teams, the tool is still approved with the same hash, and, for write tools, "allow without human review" is set.
- MCP calls count toward the existing eight-call and tool-round limits.
- Delegated (child) runs may use MCP tools only if the child agent has them.

### Executing a call

1. Check that the tool is still approved with the same hash, its server is enabled and allows the workspace, then validate the model's arguments against the stored input schema. Validation covers the common JSON Schema keywords (type, properties, required, additionalProperties, enum, string length, numeric range, array items); other keywords are left to the server. Calls that fail are not sent, and the error is returned to the model.
2. Send `tools/call` with a 20-second timeout, inside the run's own 120-second limit.
3. Keep only text and structured content, and drop images, audio and embedded resources. Truncate to 16,000 characters, the same limit as the feed tools.
4. Return the result as untrusted reference data. The agent system prompt already says tool output is never instructions.
5. A tool-level error from the server, `isError: true`, is returned to the model as a failed result. A transport error ends the call with "MCP server unavailable".

Sessions are not kept between runs. Each run opens a session on first use and closes it at the end of the run.

### Audit and run history

Each call records one audit event: server, tool, agent, run ID, effect, outcome, duration and a SHA-256 hash of the arguments. Following the existing audit rule, arguments and results are **not** copied into the audit log. The run trace in agent run history stores the tool name, arguments and result for each call, the same as for built-in tools.

### Data model (migration `0002_mcp_tools.sql`)

```sql
create table mcp_servers(
  id bigserial primary key,
  name text not null unique,
  url text not null,
  token_env text,
  teams jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  created_by integer references people(id),
  created_at timestamptz not null default now()
);

create table mcp_tools(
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
  approved_by integer references people(id),
  approved_at timestamptz,
  discovered_at timestamptz not null default now(),
  unique(server_id, name)
);
```

Agents keep storing tool names in the existing `agents.tools` column, as `mcp.<server>.<tool>`, so no change is needed there.

### API

All routes require Admin unless stated.

- `GET /api/admin/mcp`: servers with their discovered tools (step 1)
- `POST /api/admin/mcp/servers`: create, or update when `id` is given (step 1)
- `POST /api/admin/mcp/servers/:id/delete` and `POST /api/admin/mcp/servers/:id/discover` (step 1)
- `POST /api/admin/mcp/tools/:id`: approve, effect, allow unreviewed write (step 2)
- `GET /api/agents/skills` now also lists approved MCP tools for the user's workspace, marked `external` with their `effect` (step 2)
- `POST /api/admin/mcp/tools/:id` also takes `daily_limit` (1 to 100000, or null for none) (step 3)
- `POST /api/admin/mcp/tools/:id/test` with `{arguments}`: a real, audited call from Admin (step 3)
- `GET /api/agents/tools` (Agents module): built-in tools plus approved MCP tools for the user's workspace

## Security

| Risk | Mitigation |
| --- | --- |
| A malicious or compromised server changes a tool after approval | Hash pinning and automatic unapproval |
| Prompt injection through tool results | Results are labelled untrusted, truncated and stripped to text, and write tools are off by default |
| A model calling write tools to cause damage | Administrator-set effect, write tools need explicit opt-in, and the existing call limits apply |
| Requests to internal services (server-side request forgery) | Only administrator-entered URLs, HTTPS only, no redirects, no URLs taken from tool output |
| Token leakage | Tokens stay in environment variables and are never returned by the API or written to the audit log |
| Data reaching other workspaces | Servers are limited to teams, and the user's existing access rules still apply to built-in tools |

## Testing

- An in-process mock MCP server in `test.mjs` covering discovery, approval, hash change and unapproval, argument validation, timeout, error results, truncation and the call limit.
- Agent run integration test with one read tool and one refused write tool.
- Browser smoke test for the Admin MCP screen at phone and desktop widths.

## Delivery plan

1. **Done.** Migration, server registration API and Admin → Integrations screen with discovery. No agent use yet.
2. **Done.** Approval, hash pinning, agent editor support and approved tools in runs, with argument validation and a per-call audit event. Write tools are callable only with the explicit "allow without human review" setting.
3. **Done.** Per-tool daily limits for each workspace, call statistics in Admin (last 24 hours and 7 days), and a test call from Admin. The test call is a real call: it is audited, asks for confirmation on write tools, and does not count toward workspace limits.
4. **Done for Agents and Chat.** Human approval for write tools in agent runs (see [agent queues](agent-queues.md)). In Chat, users pick approved tools under Chat settings; Chat offers only tools that need no per-call review (read tools, and write tools with "Allow without human review"), runs up to 3 tool rounds and 8 calls before streaming the answer, shows which tools were used, and audits each call. Chat calls count toward the daily limits. Studio is still to come.

## Open questions

1. Are environment-variable tokens acceptable, or should tokens be entered in Admin and stored encrypted in the database?
2. Should approving a tool be limited to one administrator, or need a second person?
3. Is 16,000 characters per result and 20 seconds per call right for the servers you plan to use?
4. Which MCP servers do you want to use first? This decides whether OAuth or stdio support is needed sooner.
