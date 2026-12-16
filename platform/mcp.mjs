import { toolMetric } from "./metrics.mjs";
// Remote MCP server registration and tool discovery (design: docs/design/mcp-tools.md).
import { createHash } from "node:crypto";

export const PROTOCOL_VERSION = "2025-06-18";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "host.docker.internal"];
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
// Token variables must use this prefix so a server can never be pointed at
// unrelated secrets such as DATABASE_URL or SETUP_KEY.
const TOKEN_ENV = /^MCP_TOKEN_[A-Z0-9_]{1,40}$/;
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_TOOLS = 200;
const TIMEOUT_MS = 20000;

function fail(message, status = 400) {
  throw Object.assign(Error(message), { public: true, status });
}

export function serverUrl(value) {
  if (typeof value !== "string" || value.length > 500)
    fail("Enter the MCP server URL");
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    fail("Enter a valid MCP server URL");
  }
  if (!(
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname))
  ))
    fail("MCP servers must use HTTPS, or HTTP on localhost");
  if (url.username || url.password)
    fail("Put credentials in a token variable, not the URL");
  url.hash = "";
  return url.toString();
}

export function serverName(value) {
  if (typeof value !== "string" || !NAME.test(value.trim()))
    fail("Use 1–32 lowercase letters, digits and hyphens for the server name");
  return value.trim();
}

export function tokenEnv(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !TOKEN_ENV.test(value.trim()))
    fail(
      "Token variable names must start with MCP_TOKEN_ and use A–Z, 0–9 and _",
    );
  return value.trim();
}

export function toolHash(tool) {
  const canonical = (value) =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        : value;
  return createHash("sha256")
    .update(
      JSON.stringify(
        canonical({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        }),
      ),
    )
    .digest("hex");
}

async function readLimited(response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      fail("MCP server response is too large", 502);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseMessages(text, contentType) {
  if (contentType.includes("text/event-stream")) {
    const messages = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data) messages.push(JSON.parse(data));
    }
    return messages;
  }
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** Minimal MCP client for the Streamable HTTP transport. */
export class McpClient {
  constructor(url, token, { timeout = TIMEOUT_MS } = {}) {
    this.url = url;
    this.token = token;
    this.timeout = timeout;
    this.session = null;
    this.protocol = null;
    this.nextId = 1;
  }

  async post(body, expectResponse) {
    let response;
    try {
      response = await fetch(this.url, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
          ...(this.session ? { "Mcp-Session-Id": this.session } : {}),
          ...(this.protocol ? { "MCP-Protocol-Version": this.protocol } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (error) {
      fail(
        error?.name === "TimeoutError"
          ? "MCP server timed out"
          : "MCP server unavailable",
        502,
      );
    }
    if (!response.ok) fail("MCP server returned HTTP " + response.status, 502);
    const session = response.headers.get("mcp-session-id");
    if (session) this.session = session;
    if (!expectResponse) {
      await response.body?.cancel();
      return null;
    }
    let messages;
    try {
      messages = parseMessages(
        await readLimited(response),
        response.headers.get("content-type") || "",
      );
    } catch (error) {
      if (error.public) throw error;
      fail("MCP server returned an invalid response", 502);
    }
    const reply = messages.find((message) => message && message.id === body.id);
    if (!reply) fail("MCP server did not answer the request", 502);
    if (reply.error)
      fail(
        "MCP server error: " +
          String(reply.error.message || "unknown").slice(0, 200),
        502,
      );
    return reply.result;
  }

  request(method, params) {
    return this.post(
      { jsonrpc: "2.0", id: this.nextId++, method, params },
      true,
    );
  }

  async initialize() {
    const result = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "virgo-ai", version: "0.1.0" },
    });
    this.protocol =
      typeof result?.protocolVersion === "string"
        ? result.protocolVersion
        : PROTOCOL_VERSION;
    await this.post(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      false,
    );
    return result;
  }

  async listTools() {
    const tools = [];
    let cursor;
    do {
      const result = await this.request("tools/list", cursor ? { cursor } : {});
      if (!Array.isArray(result?.tools))
        fail("MCP server returned no tool list", 502);
      tools.push(...result.tools);
      if (tools.length > MAX_TOOLS)
        fail("MCP server lists more than " + MAX_TOOLS + " tools", 502);
      cursor =
        typeof result.nextCursor === "string" && result.nextCursor
          ? result.nextCursor
          : null;
    } while (cursor);
    return tools.map((tool) => {
      if (
        !tool ||
        typeof tool.name !== "string" ||
        !/^[A-Za-z0-9_.-]{1,64}$/.test(tool.name)
      )
        fail("MCP server listed a tool with an invalid name", 502);
      const inputSchema =
        tool.inputSchema &&
        typeof tool.inputSchema === "object" &&
        !Array.isArray(tool.inputSchema)
          ? tool.inputSchema
          : { type: "object" };
      return {
        name: tool.name,
        description:
          typeof tool.description === "string"
            ? tool.description.slice(0, 2000)
            : "",
        inputSchema,
        annotations:
          tool.annotations && typeof tool.annotations === "object"
            ? tool.annotations
            : {},
      };
    });
  }

  callTool(name, args) {
    return this.request("tools/call", { name, arguments: args });
  }

  async close() {
    if (!this.session) return;
    try {
      await fetch(this.url, {
        method: "DELETE",
        redirect: "error",
        headers: {
          "Mcp-Session-Id": this.session,
          ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
        },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Servers may not support explicit session termination.
    }
  }
}

export async function discoverTools(server, env = process.env) {
  if (server.token_env && !env[server.token_env])
    fail(
      "Set " + server.token_env + " in the private environment and restart",
      400,
    );
  const client = new McpClient(
    server.url,
    server.token_env ? env[server.token_env] : null,
  );
  try {
    const info = await client.initialize();
    const tools = await client.listTools();
    return { serverInfo: info?.serverInfo || {}, tools };
  } finally {
    await client.close();
  }
}

export const MAX_RESULT_CHARS = 16000;

/** Agent-facing name, e.g. mcp.tickets.search_tickets. */
export const agentToolName = (server, tool) => "mcp." + server + "." + tool;

/** Model-facing function name: [a-zA-Z0-9_-], at most 64 characters, unique. */
export function functionNameFor(server, tool) {
  const base = ("mcp_" + server + "_" + tool).replace(/[^a-zA-Z0-9_-]/g, "_");
  if (base.length <= 64) return base;
  const suffix = createHash("sha256")
    .update(server + "\0" + tool)
    .digest("hex")
    .slice(0, 8);
  return base.slice(0, 55) + "_" + suffix;
}

/**
 * Validate tool arguments against the common subset of JSON Schema that MCP
 * servers use: type, properties, required, additionalProperties, enum,
 * string length, numeric range and array items. Unsupported keywords are
 * ignored; the server remains responsible for its own validation.
 */
export function validateArguments(schema, value, path = "arguments") {
  if (!schema || typeof schema !== "object") return;
  const fail = (message) => {
    throw Object.assign(Error(path + " " + message), {
      public: true,
      status: 400,
    });
  };
  const types = schema.type == null ? null : [].concat(schema.type);
  const typeOf = (v) =>
    v === null
      ? "null"
      : Array.isArray(v)
        ? "array"
        : Number.isInteger(v)
          ? "integer"
          : typeof v;
  if (types) {
    const actual = typeOf(value);
    const ok = types.some(
      (type) => type === actual || (type === "number" && actual === "integer"),
    );
    if (!ok) fail("must be " + types.join(" or "));
  }
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.some((item) => JSON.stringify(item) === JSON.stringify(value))
  )
    fail("is not an allowed value");
  if (typeof value === "string") {
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength)
      fail("is too short");
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength)
      fail("is too long");
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum)
      fail("is too small");
    if (typeof schema.maximum === "number" && value > schema.maximum)
      fail("is too large");
  }
  if (Array.isArray(value)) {
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems)
      fail("has too many items");
    if (schema.items && typeof schema.items === "object")
      value.forEach((item, index) =>
        validateArguments(schema.items, item, path + "[" + index + "]"),
      );
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const properties =
      schema.properties && typeof schema.properties === "object"
        ? schema.properties
        : {};
    for (const key of Array.isArray(schema.required) ? schema.required : [])
      if (!Object.hasOwn(value, key)) fail("is missing " + key);
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key))
        validateArguments(properties[key], item, path + "." + key);
      else if (schema.additionalProperties === false)
        fail("has unknown property " + key);
      else if (
        schema.additionalProperties &&
        typeof schema.additionalProperties === "object"
      )
        validateArguments(schema.additionalProperties, item, path + "." + key);
    }
  }
}

function structured(value) {
  if (!value || typeof value !== "object") return {};
  const json = JSON.stringify(value);
  return json.length <= MAX_RESULT_CHARS
    ? { structured: value }
    : { structured_json: json.slice(0, MAX_RESULT_CHARS), truncated: true };
}

/** Keep text and structured content only, bounded in size. */
export function toolResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
  const dropped = content.filter((item) => item?.type !== "text").length;
  const output = {
    ...(text ? { text: text.slice(0, MAX_RESULT_CHARS) } : {}),
    ...structured(result?.structuredContent),
    ...(dropped ? { omitted_non_text_items: dropped } : {}),
    ...(text.length > MAX_RESULT_CHARS ? { truncated: true } : {}),
  };
  return result?.isError
    ? { error: output.text || "The MCP tool reported an error", ...output }
    : output;
}

/**
 * Approved MCP tools an agent in this workspace may use right now. A tool is
 * usable only while its server is enabled and allows the workspace, it is
 * approved, and a write tool has the explicit unreviewed-write opt-in.
 */
export async function usableTools(rows, team) {
  const found = await rows(
    `select t.id,t.name,t.description,t.input_schema,t.schema_hash,t.effect,t.allow_unreviewed_write,
            s.id server_id,s.name server,s.url,s.token_env
       from mcp_tools t join mcp_servers s on s.id=t.server_id
      where s.enabled and t.approved and s.teams ? $1
      order by s.name,t.name`,
    team,
  );
  return found.map((row) => ({
    name: agentToolName(row.server, row.name),
    functionName: functionNameFor(row.server, row.name),
    description:
      "[External tool from " +
      row.server +
      (row.effect === "write" ? ", can change data" : "") +
      "] " +
      row.description,
    parameters:
      row.input_schema && typeof row.input_schema === "object"
        ? row.input_schema
        : { type: "object" },
    effect: row.effect,
    // Write tools without the unreviewed opt-in run only after a person approves each call.
    approval_required: row.effect === "write" && !row.allow_unreviewed_write,
    mcp: {
      id: Number(row.id),
      tool: row.name,
      hash: row.schema_hash,
      server: {
        id: Number(row.server_id),
        name: row.server,
        url: row.url,
        token_env: row.token_env,
      },
    },
  }));
}

/** Check a tool is still usable with the same hash, then call it. */
export async function callApprovedTool(
  rows,
  team,
  tool,
  args,
  env = process.env,
  clients = new Map(),
  humanApproved = false,
  source = "agent",
) {
  const current = await rows(
    `select 1 from mcp_tools t join mcp_servers s on s.id=t.server_id
      where t.id=$1 and t.schema_hash=$2 and t.approved and s.enabled and s.teams ? $3
        and (t.effect='read' or t.allow_unreviewed_write or $4)`,
    tool.mcp.id,
    tool.mcp.hash,
    team,
    humanApproved,
  );
  if (!current.length) fail("This MCP tool is no longer approved", 403);
  const limit = await rows(
    `select t.daily_limit,
            (select count(*)::int from mcp_calls c
              where c.tool_id=t.id and c.team=$2 and c.source<>'admin_test'
                and c.created_at > now() - interval '1 day') used
       from mcp_tools t where t.id=$1`,
    tool.mcp.id,
    team,
  );
  if (limit[0]?.daily_limit != null && limit[0].used >= limit[0].daily_limit)
    fail("This MCP tool reached its daily limit for your workspace", 429);
  validateArguments(tool.parameters, args);
  return invokeTool(rows, tool.mcp, args, { team, source }, env, clients);
}

/** Record one call to an MCP tool for limits and statistics. */
async function recordCall(rows, toolId, team, source, ok, ms) {
  await rows(
    "insert into mcp_calls(tool_id,team,source,ok,ms) values($1,$2,$3,$4,$5)",
    toolId,
    team,
    source,
    ok,
    Math.max(0, Math.round(ms)),
  );
}

async function invokeTool(rows, mcp, args, { team, source }, env, clients) {
  const server = mcp.server;
  if (server.token_env && !env[server.token_env])
    fail("MCP server token is not configured", 503);
  let client = clients.get(server.id);
  if (!client) {
    client = new McpClient(
      server.url,
      server.token_env ? env[server.token_env] : null,
    );
    await client.initialize();
    clients.set(server.id, client);
  }
  const started = Date.now();
  let result;
  try {
    result = toolResult(await client.callTool(mcp.tool, args));
  } catch (error) {
    toolMetric(server.id, false, Date.now() - started);
    await recordCall(rows, mcp.id, team, source, false, Date.now() - started);
    throw error;
  }
  toolMetric(server.id, !result?.error, Date.now() - started);
  await recordCall(rows, mcp.id, team, source, !result?.error, Date.now() - started);
  return result;
}

/** Parse an administrator-set daily limit: null for no limit. */
export function dailyLimit(value) {
  if (value === null || value === "" || value === undefined) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100000)
    fail("Daily limit must be a whole number from 1 to 100000, or empty", 400);
  return n;
}

function publicServer(row, env) {
  return {
    id: Number(row.id),
    name: row.name,
    url: row.url,
    token_env: row.token_env,
    token_set: row.token_env ? Boolean(env[row.token_env]) : null,
    teams: row.teams || [],
    enabled: row.enabled,
    discovered_at: row.discovered_at,
  };
}

export function installMcpRoutes({
  app,
  rows,
  one,
  check,
  event,
  env = process.env,
}) {
  async function teamsFrom(value) {
    check(
      Array.isArray(value) && value.length <= 100,
      "Choose workspaces for this server",
      400,
    );
    const known = new Set(
      (await rows("select name from teams")).map((team) => team.name),
    );
    const teams = [...new Set(value.map(String))];
    check(
      teams.every((team) => known.has(team)),
      "Unknown workspace",
      400,
    );
    return teams;
  }

  app.get("/api/admin/mcp", async (req, res) => {
    const servers = await rows(
      "select s.*,(select max(discovered_at) from mcp_tools where server_id=s.id) discovered_at from mcp_servers s order by name",
    );
    const tools = await rows(
      `select t.id,t.server_id,t.name,t.description,t.input_schema,t.annotations,t.effect,t.approved,
              t.allow_unreviewed_write,t.daily_limit,t.schema_hash,t.discovered_at,
              count(c.id) filter (where c.created_at > now() - interval '1 day' and c.source<>'admin_test')::int calls_24h,
              count(c.id) filter (where c.created_at > now() - interval '1 day' and c.source<>'admin_test' and not c.ok)::int failures_24h,
              round(avg(c.ms) filter (where c.created_at > now() - interval '1 day' and c.source<>'admin_test'))::int avg_ms_24h,
              count(c.id) filter (where c.source<>'admin_test')::int calls_7d,
              max(c.created_at) filter (where c.source<>'admin_test') last_call_at
         from mcp_tools t
         left join mcp_calls c on c.tool_id=t.id and c.created_at > now() - interval '7 days'
        group by t.id
        order by t.server_id,t.name`,
    );
    res.json({
      servers: servers.map((row) => ({
        ...publicServer(row, env),
        tools: tools
          .filter((tool) => Number(tool.server_id) === Number(row.id))
          .map(({ server_id, ...tool }) => ({ ...tool, id: Number(tool.id) })),
      })),
    });
  });

  app.post("/api/admin/mcp/servers", async (req, res) => {
    const body = req.body || {};
    const name = serverName(body.name);
    const url = serverUrl(body.url);
    const token = tokenEnv(body.token_env);
    const teams = await teamsFrom(body.teams ?? []);
    const enabled = body.enabled !== false;
    let row;
    if (body.id != null) {
      const id = Number(body.id);
      check(Number.isSafeInteger(id) && id > 0, "Invalid server", 400);
      const before = await one("select url from mcp_servers where id=$1", id);
      check(before, "MCP server not found", 404);
      row = await one(
        "update mcp_servers set name=$2,url=$3,token_env=$4,teams=$5,enabled=$6 where id=$1 returning *",
        id,
        name,
        url,
        token,
        JSON.stringify(teams),
        enabled,
      ).catch((error) => {
        check(
          error.code !== "23505",
          "An MCP server with this name exists",
          409,
        );
        throw error;
      });
      // A different endpoint may serve different tools: require fresh review.
      if (before.url !== url)
        await rows(
          "update mcp_tools set approved=false where server_id=$1",
          id,
        );
      await event(req, "Admin", "Updated MCP server " + name);
    } else {
      row = await one(
        "insert into mcp_servers(name,url,token_env,teams,enabled,created_by) values($1,$2,$3,$4,$5,$6) returning *",
        name,
        url,
        token,
        JSON.stringify(teams),
        enabled,
        req.user.id,
      ).catch((error) => {
        check(
          error.code !== "23505",
          "An MCP server with this name exists",
          409,
        );
        throw error;
      });
      await event(req, "Admin", "Added MCP server " + name);
    }
    res.json(publicServer(row, env));
  });

  app.post("/api/admin/mcp/servers/:id/delete", async (req, res) => {
    const row = await one(
      "delete from mcp_servers where id=$1 returning name",
      Number(req.params.id),
    );
    check(row, "MCP server not found", 404);
    await event(req, "Admin", "Removed MCP server " + row.name);
    res.json({ ok: true });
  });

  app.post("/api/admin/mcp/servers/:id/discover", async (req, res) => {
    const server = await one(
      "select * from mcp_servers where id=$1",
      Number(req.params.id),
    );
    check(server, "MCP server not found", 404);
    const started = Date.now();
    const { tools } = await discoverTools(server, env);
    const existing = new Map(
      (
        await rows(
          "select name,schema_hash from mcp_tools where server_id=$1",
          server.id,
        )
      ).map((tool) => [tool.name, tool.schema_hash]),
    );
    let added = 0;
    let changed = 0;
    for (const tool of tools) {
      const hash = toolHash(tool);
      if (!existing.has(tool.name)) added += 1;
      else if (existing.get(tool.name) !== hash) changed += 1;
      await rows(
        `insert into mcp_tools(server_id,name,description,input_schema,annotations,schema_hash)
         values($1,$2,$3,$4,$5,$6)
         on conflict(server_id,name) do update set
           description=excluded.description,
           input_schema=excluded.input_schema,
           annotations=excluded.annotations,
           approved=case when mcp_tools.schema_hash=excluded.schema_hash then mcp_tools.approved else false end,
           allow_unreviewed_write=case when mcp_tools.schema_hash=excluded.schema_hash then mcp_tools.allow_unreviewed_write else false end,
           schema_hash=excluded.schema_hash,
           discovered_at=now()`,
        server.id,
        tool.name,
        tool.description,
        JSON.stringify(tool.inputSchema),
        JSON.stringify(tool.annotations),
        hash,
      );
    }
    const names = tools.map((tool) => tool.name);
    const removed = (
      await rows(
        "delete from mcp_tools where server_id=$1 and not (name = any($2::text[])) returning name",
        server.id,
        names,
      )
    ).length;
    await event(
      req,
      "Admin",
      `Discovered MCP tools on ${server.name}: ${tools.length} listed, ${added} new, ${changed} changed, ${removed} removed`,
      Date.now() - started,
    );
    res.json({ listed: tools.length, added, changed, removed });
  });

  app.post("/api/admin/mcp/tools/:id", async (req, res) => {
    const id = Number(req.params.id);
    check(Number.isSafeInteger(id) && id > 0, "Invalid tool", 400);
    const body = req.body || {};
    check(["read", "write"].includes(body.effect), "Choose read or write", 400);
    const approved = body.approved === true;
    const unreviewed =
      body.effect === "write" && body.allow_unreviewed_write === true;
    const setLimit = Object.hasOwn(body, "daily_limit");
    const limit = setLimit ? dailyLimit(body.daily_limit) : null;
    const row = await one(
      `update mcp_tools t set approved=$2,effect=$3,allow_unreviewed_write=$4,
              daily_limit=case when $6 then $7::integer else t.daily_limit end,
              approved_by=case when $2 then $5::integer else null end,
              approved_at=case when $2 then now() else null end
         from mcp_servers s
        where t.id=$1 and s.id=t.server_id
        returning t.name,s.name server,t.daily_limit`,
      id,
      approved,
      body.effect,
      unreviewed,
      req.user.id,
      setLimit,
      limit,
    );
    check(row, "MCP tool not found", 404);
    await event(
      req,
      "Admin",
      `${approved ? "Approved" : "Unapproved"} MCP tool ${row.server}.${row.name} (${body.effect}${unreviewed ? ", unreviewed writes allowed" : ""}, daily limit ${row.daily_limit ?? "none"})`,
    );
    res.json({ ok: true });
  });

  // A real call made by an administrator to check a tool works. It runs even
  // for unapproved tools, does not count toward workspace limits, and is audited.
  app.post("/api/admin/mcp/tools/:id/test", async (req, res) => {
    const id = Number(req.params.id);
    check(Number.isSafeInteger(id) && id > 0, "Invalid tool", 400);
    const row = await one(
      `select t.id,t.name,t.input_schema,t.effect,s.id server_id,s.name server,s.url,s.token_env
         from mcp_tools t join mcp_servers s on s.id=t.server_id where t.id=$1`,
      id,
    );
    check(row, "MCP tool not found", 404);
    const args = req.body?.arguments ?? {};
    check(
      args && typeof args === "object" && !Array.isArray(args),
      "Arguments must be a JSON object",
      400,
    );
    check(JSON.stringify(args).length <= 20000, "Arguments are too large", 400);
    validateArguments(row.input_schema, args);
    const started = Date.now();
    const clients = new Map();
    let result;
    try {
      result = await invokeTool(
        rows,
        {
          id: Number(row.id),
          tool: row.name,
          server: {
            id: Number(row.server_id),
            name: row.server,
            url: row.url,
            token_env: row.token_env,
          },
        },
        args,
        { team: null, source: "admin_test" },
        env,
        clients,
      );
    } catch (error) {
      result = { error: error.public ? error.message : "Tool call failed" };
    } finally {
      await Promise.all([...clients.values()].map((client) => client.close()));
    }
    const ms = Date.now() - started;
    await event(
      req,
      "Admin",
      `Test call of MCP tool ${row.server}.${row.name} ${result?.error ? "failed" : "succeeded"} (${row.effect})`,
      ms,
    );
    res.json({ result, ms });
  });
}
