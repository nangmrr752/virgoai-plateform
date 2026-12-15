import React, { useEffect, useState } from "react";
import { Plus, RefreshCw, Trash2, Pencil, Plug } from "lucide-react";
import "./mcp.css";

const blank = { name: "", url: "", token_env: "", teams: [], enabled: true };

export function McpServers({ api, fail, teams }) {
  const [servers, setServers] = useState(null);
  const [editing, edit] = useState(null);
  const [busy, setBusy] = useState(0);
  const [status, say] = useState("");

  const load = () =>
    api("admin/mcp")
      .then((data) => setServers(data.servers))
      .catch(fail);
  useEffect(() => {
    load();
  }, []);

  async function save(e) {
    e.preventDefault();
    try {
      await api("admin/mcp/servers", editing);
      say("Saved " + editing.name);
      edit(null);
      await load();
    } catch (error) {
      fail(error);
    }
  }

  async function discover(server) {
    setBusy(server.id);
    say("");
    try {
      const r = await api("admin/mcp/servers/" + server.id + "/discover", {});
      say(
        `${server.name}: ${r.listed} tools listed · ${r.added} new · ${r.changed} changed · ${r.removed} removed`,
      );
      await load();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(0);
    }
  }

  async function review(tool, change) {
    const next = {
      approved: tool.approved,
      effect: tool.effect,
      allow_unreviewed_write: tool.allow_unreviewed_write,
      ...change,
    };
    if (
      next.approved &&
      next.effect === "write" &&
      next.allow_unreviewed_write &&
      !confirm(
        "Agents will be able to call " +
          tool.name +
          " and change data without a person reviewing each call. Continue?",
      )
    )
      return;
    try {
      await api("admin/mcp/tools/" + tool.id, next);
      await load();
    } catch (error) {
      fail(error);
    }
  }

  async function remove(server) {
    if (!confirm("Remove " + server.name + " and its discovered tools?"))
      return;
    try {
      await api("admin/mcp/servers/" + server.id + "/delete", {});
      say("Removed " + server.name);
      await load();
    } catch (error) {
      fail(error);
    }
  }

  return (
    <div className="stack mcp">
      <div className="card stack">
        <div className="row wrap">
          <h2>MCP servers</h2>
          {!editing && (
            <button
              className="primary right"
              onClick={() => edit({ ...blank })}
            >
              <Plus /> Add server
            </button>
          )}
        </div>
        <p className="muted">
          Connect remote Model Context Protocol servers and review their tools.
          Agents can use a tool only after you approve it. A tool that changes
          on the server loses its approval until you review it again.
        </p>
        {status && <span role="status">{status}</span>}

        {editing && (
          <form className="stack mcp-form" onSubmit={save}>
            <label>
              Name
              <input
                required
                value={editing.name}
                pattern="[a-z0-9](?:[a-z0-9\-]{0,30}[a-z0-9])?"
                placeholder="tickets"
                onChange={(e) => edit({ ...editing, name: e.target.value })}
              />
            </label>
            <label>
              Server URL
              <input
                required
                type="url"
                value={editing.url}
                placeholder="https://mcp.example.internal/mcp"
                onChange={(e) => edit({ ...editing, url: e.target.value })}
              />
            </label>
            <label>
              Token variable (optional)
              <input
                value={editing.token_env || ""}
                pattern="MCP_TOKEN_[A-Z0-9_]{1,40}"
                placeholder="MCP_TOKEN_TICKETS"
                onChange={(e) =>
                  edit({ ...editing, token_env: e.target.value.toUpperCase() })
                }
              />
              <small>
                Name of a private environment variable holding the bearer token.
                The token itself is never entered here.
              </small>
            </label>
            <fieldset>
              <legend>Workspaces allowed to use this server</legend>
              <div className="row wrap">
                {teams.map((team) => (
                  <label key={team} className="check">
                    <input
                      type="checkbox"
                      checked={editing.teams.includes(team)}
                      onChange={(e) =>
                        edit({
                          ...editing,
                          teams: e.target.checked
                            ? [...editing.teams, team]
                            : editing.teams.filter((t) => t !== team),
                        })
                      }
                    />
                    {team}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="check">
              <input
                type="checkbox"
                checked={editing.enabled}
                onChange={(e) =>
                  edit({ ...editing, enabled: e.target.checked })
                }
              />
              Enabled
            </label>
            <div className="row">
              <button className="primary">Save server</button>
              <button type="button" onClick={() => edit(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {servers && !servers.length && !editing && (
          <div className="mcp-empty">
            <Plug />
            <strong>No MCP servers yet</strong>
            <small>Add a server to discover the tools it offers.</small>
          </div>
        )}
      </div>

      {(servers || []).map((server) => (
        <article key={server.id} className="card stack mcp-server">
          <div className="row wrap">
            <h3>{server.name}</h3>
            {!server.enabled && <span className="tag">Disabled</span>}
            <div className="row right">
              <button
                disabled={busy === server.id}
                onClick={() => discover(server)}
              >
                <RefreshCw />{" "}
                {busy === server.id ? "Discovering…" : "Discover tools"}
              </button>
              <button
                aria-label={"Edit " + server.name}
                onClick={() => edit({ ...server })}
              >
                <Pencil />
              </button>
              <button
                aria-label={"Remove " + server.name}
                onClick={() => remove(server)}
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <small className="mcp-url">{server.url}</small>
          <small>
            {server.token_env
              ? server.token_env +
                (server.token_set ? " · set" : " · not set in the environment")
              : "No token"}
            {" · "}
            {server.teams.length
              ? server.teams.join(", ")
              : "No workspaces allowed"}
          </small>
          {server.tools.length ? (
            <ul className="mcp-tools">
              {server.tools.map((tool) => (
                <McpTool
                  key={tool.id}
                  tool={tool}
                  api={api}
                  save={(change) => review(tool, change)}
                />
              ))}
            </ul>
          ) : (
            <small className="muted">
              No tools discovered. Select Discover tools to list them.
            </small>
          )}
        </article>
      ))}
    </div>
  );
}

function sampleArguments(schema) {
  const out = {};
  for (const key of schema?.required || [])
    out[key] = { string: "", number: 0, integer: 0, boolean: false }[
      schema.properties?.[key]?.type
    ] ?? null;
  return JSON.stringify(out, null, 2);
}

function ToolStats({ tool }) {
  if (!tool.calls_7d)
    return <small className="muted">No agent calls in the last 7 days</small>;
  return (
    <small className="mcp-stats">
      Last 24 hours: {tool.calls_24h} calls
      {tool.failures_24h ? ` · ${tool.failures_24h} failed` : ""}
      {tool.avg_ms_24h != null ? ` · ${tool.avg_ms_24h} ms average` : ""}
      {" · "}
      {tool.calls_7d} in 7 days
      {tool.daily_limit ? ` · limit ${tool.daily_limit} a day per workspace` : ""}
    </small>
  );
}

function TestCall({ tool, api }) {
  const [text, setText] = useState(() => sampleArguments(tool.input_schema));
  const [output, setOutput] = useState(null);
  const [running, setRunning] = useState(false);
  async function run(e) {
    e.preventDefault();
    let args;
    try {
      args = JSON.parse(text || "{}");
    } catch {
      setOutput({ error: "Arguments are not valid JSON" });
      return;
    }
    if (
      tool.effect === "write" &&
      !confirm(
        "This really calls " + tool.name + " and may change data. Continue?",
      )
    )
      return;
    setRunning(true);
    try {
      const r = await api("admin/mcp/tools/" + tool.id + "/test", {
        arguments: args,
      });
      setOutput({ ...r.result, _ms: r.ms });
    } catch (error) {
      setOutput({ error: error.message || String(error) });
    } finally {
      setRunning(false);
    }
  }
  const { _ms, ...shown } = output || {};
  return (
    <form className="mcp-test" onSubmit={run}>
      <label>
        Arguments (JSON)
        <textarea
          rows={4}
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="row wrap">
        <button className="secondary" disabled={running}>
          {running ? "Calling…" : "Run test call"}
        </button>
        <small className="muted">
          A real call to the server. It is audited and does not count toward
          workspace limits.
        </small>
      </div>
      {output && (
        <pre className={"mcp-output" + (shown.error ? " bad" : "")}>
          {(_ms != null ? _ms + " ms\n" : "") +
            (shown.error
              ? shown.error
              : (shown.text ??
                (Object.keys(shown).length
                  ? JSON.stringify(shown, null, 2)
                  : "The tool returned no content")))}
        </pre>
      )}
    </form>
  );
}

function McpTool({ tool, save, api }) {
  const [testing, setTesting] = useState(false);
  const [limit, setLimit] = useState(tool.daily_limit ?? "");
  useEffect(() => setLimit(tool.daily_limit ?? ""), [tool.daily_limit]);
  const readOnlyHint = tool.annotations?.readOnlyHint;
  const usable =
    tool.approved && (tool.effect === "read" || tool.allow_unreviewed_write);
  return (
    <li>
      <code>{tool.name}</code>
      <span className={"tag" + (usable ? " ok" : "")}>
        {usable
          ? "Available to agents"
          : tool.approved
            ? "Approved · writes blocked"
            : "Not approved"}
      </span>
      {tool.description && <small>{tool.description}</small>}
      <div className="row wrap mcp-review">
        <label className="check">
          <input
            type="checkbox"
            checked={tool.approved}
            onChange={(e) => save({ approved: e.target.checked })}
          />
          Approved
        </label>
        <label className="check">
          Effect
          <select
            value={tool.effect}
            onChange={(e) =>
              save({
                effect: e.target.value,
                allow_unreviewed_write: false,
              })
            }
          >
            <option value="read">Read only</option>
            <option value="write">Can change data</option>
          </select>
        </label>
        {tool.effect === "write" && (
          <label className="check">
            <input
              type="checkbox"
              checked={tool.allow_unreviewed_write}
              onChange={(e) =>
                save({ allow_unreviewed_write: e.target.checked })
              }
            />
            Allow without human review
          </label>
        )}
        {readOnlyHint !== undefined && (
          <small className="muted">
            Server hint: {readOnlyHint ? "read only" : "may change data"} (not
            trusted)
          </small>
        )}
        <label className="check">
          Daily limit per workspace
          <input
            type="number"
            min="1"
            max="100000"
            placeholder="None"
            className="mcp-limit"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            onBlur={() =>
              String(limit) !== String(tool.daily_limit ?? "") &&
              save({ daily_limit: limit === "" ? null : Number(limit) })
            }
          />
        </label>
        <button
          type="button"
          className="secondary"
          aria-expanded={testing}
          onClick={() => setTesting(!testing)}
        >
          {testing ? "Close test" : "Test call"}
        </button>
      </div>
      <ToolStats tool={tool} />
      {testing && <TestCall tool={tool} api={api} />}
    </li>
  );
}
