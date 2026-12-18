import React, { useEffect, useMemo, useState } from "react";
import {
  BrainCircuit as Bot,
  Plus,
  Play,
  Save,
  Archive,
  Brain,
  History,
  Wrench,
  Trash2,
  ArrowLeft,
  RefreshCw,
  Pencil,
} from "lucide-react";
import "./agents.css";

const FINISHED = new Set(["succeeded", "failed", "cancelled"]);
const STATUS_LABEL = {
  queued: "Queued",
  running: "Running",
  waiting_approval: "Waiting for approval",
};

export function AgentWorkspace({ user, org, fail, api }) {
  const [agents, setAgents] = useState([]);
  const [skills, setSkills] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [selected, setSelected] = useState(null);
  const [runs, setRuns] = useState([]);
  const [memories, setMemories] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [tab, setTab] = useState("run");
  const [approvals, setApprovals] = useState([]);
  const canBuild = user.modules.includes("Studio");
  const models = useMemo(
    () => [
      ...new Set(
        [org.models?.Chat, ...(org.models?.choices || [])].filter(Boolean),
      ),
    ],
    [org.models],
  );

  async function reloadAgents() {
    const data = await api("agents");
    setAgents(data);
  }

  async function loadRuns(id) {
    try {
      setRuns(await api("agents/" + id + "/runs"));
    } catch (error) {
      fail(error);
    }
  }

  async function loadMemories(id, enabled) {
    if (!enabled) {
      setMemories([]);
      return;
    }
    try {
      setMemories(await api("agents/" + id + "/memory"));
    } catch (error) {
      fail(error);
    }
  }

  const loadApprovals = () =>
    api("agents/approvals").then(setApprovals).catch(fail);

  useEffect(() => {
    api("agents").then(setAgents).catch(fail);
    api("agents/skills").then(setSkills).catch(fail);
    loadApprovals();
  }, []);

  async function decide(approval, decision) {
    try {
      await api("agents/approvals/" + approval.id, { decision });
      await loadApprovals();
      if (
        result?.id === approval.run_id ||
        result?.approval?.id === approval.id
      ) {
        setResult({ ...result, status: "queued", approval: undefined });
        follow(result.id)
          .then(() => selected && loadRuns(selected.id))
          .catch(fail);
      }
    } catch (error) {
      fail(error);
    }
  }

  function choose(agent) {
    setSelected(agent);
    setSelectedId(String(agent.id));
    setResult(null);
    setPrompt("");
    setTab("run");
    loadRuns(agent.id);
    loadMemories(agent.id, agent.memory_enabled);
  }

  function newAgent() {
    setEditingId("");
    setShowEditor(true);
    setSelected(null);
  }

  function editAgent(agent) {
    setEditingId(String(agent.id));
    setShowEditor(true);
  }

  async function saveAgent(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = Object.fromEntries(form.entries());
    data.tools = form.getAll("tool");
    data.memory_enabled = form.has("memory_enabled");
    data.allow_delegation = form.has("allow_delegation");
    data.require_approval = form.has("require_approval");
    data.max_tool_rounds = Number(data.max_tool_rounds || 3);
    try {
      const saved = await api(
        editingId ? "agents/" + editingId + "/update" : "agents",
        data,
      );
      setShowEditor(false);
      setSelected(saved);
      setSelectedId(String(saved.id));
      await reloadAgents();
      await loadRuns(saved.id);
      await loadMemories(saved.id, saved.memory_enabled);
    } catch (error) {
      fail(error);
    }
  }

  async function archiveAgent(agent) {
    if (
      !window.confirm(
        "Archive " + agent.name + "? Existing run history will be retained.",
      )
    )
      return;
    try {
      await api("agents/" + agent.id + "/archive", {});
      if (String(selectedId) === String(agent.id)) {
        setSelected(null);
        setSelectedId("");
      }
      await reloadAgents();
    } catch (error) {
      fail(error);
    }
  }

  // Phones stack Task above Result: bring the result into view.
  function showResult() {
    if (!matchMedia("(max-width: 900px)").matches) return;
    setTimeout(
      () =>
        document
          .querySelector(".agent-run-layout > :last-child")
          ?.scrollIntoView({ behavior: "smooth", block: "start" }),
      100,
    );
  }
  // The task text stays visible above its result after the box clears.
  const [asked, setAsked] = useState("");
  async function runAgent(event) {
    event.preventDefault();
    if (!selected || !prompt.trim() || loading) return;
    setLoading(true);
    setResult(null);
    setAsked(prompt);
    try {
      const response = await api("agents/" + selected.id + "/run", { prompt });
      setResult(response);
      setPrompt("");
      showResult();
      if (
        !FINISHED.has(response.status) &&
        response.status !== "waiting_approval"
      )
        await follow(response.id);
      await loadApprovals();
      await loadRuns(selected.id);
      await loadMemories(selected.id, selected.memory_enabled);
    } catch (error) {
      fail(error);
    } finally {
      setLoading(false);
    }
  }

  // Runs continue on the server; keep showing progress until they finish.
  async function follow(id) {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const run = await api("agents/runs/" + id);
      setResult(run);
      if (FINISHED.has(run.status) || run.status === "waiting_approval")
        return run;
    }
  }

  async function cancelRun() {
    if (!result?.id) return;
    try {
      setResult(await api("agents/runs/" + result.id + "/cancel", {}));
    } catch (error) {
      fail(error);
    }
  }

  async function clearMemory() {
    if (
      !selected ||
      !window.confirm("Clear this agent's private memory for your account?")
    )
      return;
    try {
      await api("agents/" + selected.id + "/memory/clear", {});
      setMemories([]);
    } catch (error) {
      fail(error);
    }
  }

  async function openRun(run) {
    setResult({
      id: run.id,
      answer: run.answer,
      tool_trace: run.tool_trace || [],
      input_tokens: run.input_tokens,
      output_tokens: run.output_tokens,
      estimated: run.estimated,
      status: run.status,
      error: run.error,
      prompt: run.prompt,
    });
    setTab("run");
    showResult();
    if (!FINISHED.has(run.status))
      follow(run.id)
        .then(() => loadRuns(run.agent_id ?? selected.id))
        .catch(fail);
  }

  if (showEditor) {
    const current = editingId
      ? agents.find((agent) => String(agent.id) === editingId)
      : null;
    return (
      <section className="stack agent-page">
        <div className="row wrap page-head">
          <button type="button" onClick={() => setShowEditor(false)}>
            <ArrowLeft /> Back
          </button>
          <h1>{current ? "Configure agent" : "Create agent"}</h1>
        </div>
        <form className="card stack agent-editor" onSubmit={saveAgent}>
          <div className="agent-form-grid">
            <label>
              Agent name
              <input
                name="name"
                required
                maxLength="80"
                defaultValue={current?.name || ""}
                placeholder="e.g. Kubernetes Troubleshooter"
              />
            </label>
            <label>
              Model
              <select
                name="model"
                defaultValue={current?.model || models[0]}
                required
              >
                {models.map((model) => (
                  <option key={model}>{model}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Description
            <input
              name="description"
              maxLength="500"
              defaultValue={current?.description || ""}
              placeholder="What this specialist is responsible for"
            />
          </label>
          <label>
            System instructions
            <textarea
              name="instructions"
              rows="7"
              required
              maxLength="12000"
              defaultValue={current?.instructions || ""}
              placeholder="Define the specialist's scope, operating rules, evidence requirements and response format."
            />
          </label>
          <div className="agent-form-grid">
            <label>
              Audience
              <select name="audience" defaultValue={current?.audience || "all"}>
                <option value="all">All workspace members</option>
                <option value="member">Members</option>
                <option value="builder">Builders</option>
                <option value="analyst">Analysts</option>
                <option value="developer">Developers</option>
                <option value="admin">Administrators</option>
              </select>
            </label>
            <label>
              Maximum tool rounds
              <select
                name="max_tool_rounds"
                defaultValue={current?.max_tool_rounds || 3}
              >
                {[1, 2, 3, 4].map((count) => (
                  <option key={count} value={count}>
                    {count} rounds
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="stack">
            <h3>
              <Wrench /> Allowed tools
            </h3>
            <p>
              Only selected tools are exposed to the model. External MCP tools
              must be approved by an administrator. Availability is checked
              again for the user running the agent.
            </p>
            <div className="agent-tool-grid">
              {skills.map((skill) => (
                <label className="agent-tool" key={skill.name}>
                  <input
                    type="checkbox"
                    name="tool"
                    value={skill.name}
                    defaultChecked={(current?.tools || []).includes(skill.name)}
                  />
                  <span>
                    <strong>
                      {skill.name}
                      {skill.external && (
                        <em className="agent-tool-tag">
                          {skill.effect === "write"
                            ? "External · can change data"
                            : "External"}
                        </em>
                      )}
                      {skill.approval_required && (
                        <em className="agent-tool-tag">
                          Needs approval for each call
                        </em>
                      )}
                    </strong>
                    <small>{skill.description}</small>
                  </span>
                </label>
              ))}
            </div>
            <label className="agent-toggle">
              <input
                type="checkbox"
                name="memory_enabled"
                defaultChecked={current?.memory_enabled || false}
              />
              <span>
                <strong>Enable personal memory</strong>
                <small>
                  Memories are isolated per user and per agent. Credentials are
                  rejected.
                </small>
              </span>
            </label>
            <label className="agent-toggle">
              <input
                type="checkbox"
                name="allow_delegation"
                defaultChecked={current?.allow_delegation || false}
              />
              <span>
                <strong>Allow one-level delegation</strong>
                <small>
                  The agent may delegate a subtask to another agent visible to
                  the same user. Child agents cannot delegate further.
                </small>
              </span>
            </label>
            <label className="agent-toggle">
              <input
                type="checkbox"
                name="require_approval"
                defaultChecked={current?.require_approval || false}
              />
              <span>
                <strong>Require approval for every tool call</strong>
                <small>
                  The run pauses before each tool call until the person running
                  it approves or denies it. Tools that can change data always
                  need approval unless an administrator allowed them without
                  review.
                </small>
              </span>
            </label>
          </div>
          <div className="row wrap">
            <button type="button" onClick={() => setShowEditor(false)}>
              Cancel
            </button>
            <button className="primary right">
              <Save /> Save agent
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section className="stack agent-page">
      <div className="page-head build-head">
        <div className="build-title">
          <span className="build-badge" aria-hidden="true">
            <Bot />
          </span>
          <div>
            <h1>Agents</h1>
            <p>
              Workspace specialists with controlled tools, private memory and
              traceable runs.
            </p>
          </div>
        </div>
        {canBuild && !selected && (
          <div className="row build-actions">
            <button className="primary" onClick={newAgent}>
              <Plus /> Create agent
            </button>
          </div>
        )}
      </div>

      {!selected && !!approvals.length && (
        <section
          className="card stack agent-approvals"
          aria-label="Tool calls waiting for approval"
        >
          <h3>Waiting for your approval ({approvals.length})</h3>
          {approvals.map((approval) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              decide={decide}
            />
          ))}
        </section>
      )}

      {!selected && (
        <div className="agent-card-grid">
          {agents.map((agent) => (
            <article className="build-card agent-card" key={agent.id}>
              <div className="build-card-top">
                <span className="build-icon" aria-hidden="true">
                  <Bot />
                </span>
                <div className="build-card-title">
                  <strong title={agent.name}>{agent.name}</strong>
                  <small>
                    <span className="build-type">Agent</span> · {agent.model} ·{" "}
                    {agent.audience === "all" ? "Workspace" : agent.audience}
                  </small>
                </div>
              </div>
              <p className="build-excerpt">
                {agent.description || "Workspace AI specialist"}
              </p>
              <div className="agent-meta">
                {agent.tools.length > 0 && (
                  <span>
                    {agent.tools.length}{" "}
                    {agent.tools.length === 1 ? "tool" : "tools"}
                  </span>
                )}
                {agent.memory_enabled && <span>Memory</span>}
                {agent.allow_delegation && <span>Delegation</span>}
                {agent.require_approval && <span>Approval per tool call</span>}
              </div>
              <div className="build-card-actions">
                <button className="primary" onClick={() => choose(agent)}>
                  <Play /> Open
                </button>
                {canBuild &&
                  (Number(agent.owner) === Number(user.id) ||
                    user.role === "admin") && (
                    <>
                      <button onClick={() => editAgent(agent)}>
                        <Pencil /> Edit
                      </button>
                      <button
                        className="build-remove"
                        aria-label={"Archive " + agent.name}
                        title="Archive"
                        onClick={() => archiveAgent(agent)}
                      >
                        <Archive />
                      </button>
                    </>
                  )}
              </div>
            </article>
          ))}
          {!agents.length && (
            <div className="card agent-empty">
              <Bot />
              <h2>No agents published yet</h2>
              <p>
                {canBuild
                  ? "Create your first specialist agent and choose its tools."
                  : "Ask a workspace builder to publish an agent for your team."}
              </p>
              {canBuild && (
                <button className="primary" onClick={newAgent}>
                  <Plus /> Create first agent
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="agent-detail stack">
          <div className="row wrap">
            <button
              className="crumb"
              onClick={() => {
                setSelected(null);
                setSelectedId("");
                setResult(null);
              }}
            >
              <ArrowLeft /> Agents
            </button>
          </div>
          <div className="card agent-heading">
            <Bot className="agent-avatar" />
            <div>
              <h2>{selected.name}</h2>
              <p>{selected.description}</p>
              <small>
                {selected.model} · {selected.tools.length}{" "}
                {selected.tools.length === 1 ? "tool" : "tools"} ·{" "}
                {selected.memory_enabled
                  ? "personal memory enabled"
                  : "no persistent memory"}
              </small>
            </div>
            {canBuild &&
              (Number(selected.owner) === Number(user.id) ||
                user.role === "admin") && (
                <button
                  className="agent-configure"
                  onClick={() => editAgent(selected)}
                >
                  <Pencil /> Configure
                </button>
              )}
          </div>
          <nav className="tabs" aria-label="Agent sections">
            {[
              ["run", "Run"],
              ["history", "Run history"],
              ...(selected.memory_enabled ? [["memory", "My memory"]] : []),
            ].map(([value, label]) => (
              <button
                key={value}
                aria-pressed={tab === value}
                onClick={() => setTab(value)}
              >
                {label}
              </button>
            ))}
          </nav>

          {tab === "run" && (
            <div className="grid agent-run-layout">
              <div className="card stack">
                <h3>Task</h3>
                <form className="stack" onSubmit={runAgent}>
                  <textarea
                    rows="6"
                    maxLength="32000"
                    required
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    placeholder="Describe the task for this specialist..."
                  />
                  <button
                    className="primary"
                    disabled={loading || !prompt.trim()}
                  >
                    {loading ? (
                      "Running…"
                    ) : (
                      <>
                        <Play /> Run agent
                      </>
                    )}
                  </button>
                </form>
                <div className="agent-meta">
                  <span>{selected.max_tool_rounds} tool rounds max</span>
                  <span>
                    {selected.allow_delegation
                      ? "One-level delegation enabled"
                      : "Delegation disabled"}
                  </span>
                </div>
              </div>
              <div className="card stack agent-result">
                <div className="row">
                  <h3>Result</h3>
                  {result?.id && (
                    <small className="right">Run #{result.id}</small>
                  )}
                </div>
                {!result && (
                  <p className="muted">
                    Agent output and tool activity will appear here.
                  </p>
                )}
                {result && (result.prompt || asked) && (
                  <p className="agent-asked">{result.prompt || asked}</p>
                )}
                {result?.status === "waiting_approval" && result.approval && (
                  <ApprovalCard
                    approval={{ ...result.approval, run_id: result.id }}
                    decide={decide}
                  />
                )}
                {result && !FINISHED.has(result.status || "succeeded") && (
                  <div className="row wrap agent-status" role="status">
                    <span className="tag">
                      {STATUS_LABEL[result.status] || result.status}
                    </span>
                    <small className="muted">
                      The run continues on the server, even if you leave this
                      page.
                    </small>
                    <button type="button" className="right" onClick={cancelRun}>
                      Cancel run
                    </button>
                  </div>
                )}
                {result?.status === "cancelled" && (
                  <p className="muted">Run cancelled.</p>
                )}
                {result?.status === "failed" && (
                  <p role="alert">{result.error || "Run failed."}</p>
                )}
                {result?.answer && (
                  <pre className="agent-answer">{result.answer}</pre>
                )}
                {result && FINISHED.has(result.status || "succeeded") && (
                  <>
                    <small>
                      {Number(result.input_tokens || 0).toLocaleString()} input
                      · {Number(result.output_tokens || 0).toLocaleString()}{" "}
                      output tokens{" "}
                      {result.estimated ? "· estimated" : "· provider reported"}
                    </small>
                    {!!(result.tool_trace || []).length && (
                      <details>
                        <summary>
                          Tool execution trace ({result.tool_trace.length})
                        </summary>
                        {result.tool_trace.map((entry, index) => (
                          <div className="agent-trace" key={index}>
                            <strong>{entry.tool}</strong>
                            <pre>{JSON.stringify(entry.result, null, 2)}</pre>
                          </div>
                        ))}
                      </details>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {tab === "history" && (
            <div className="card stack">
              <div className="row">
                <h3>My runs</h3>
                <button className="right" onClick={() => loadRuns(selected.id)}>
                  <RefreshCw /> Refresh
                </button>
              </div>
              {runs.map((run) => (
                <button
                  className="agent-run-row"
                  key={run.id}
                  onClick={() => openRun(run)}
                >
                  <span>
                    <strong>
                      #{run.id} · {run.status}
                    </strong>
                    <small>{run.prompt.slice(0, 140)}</small>
                  </span>
                  <small>{new Date(run.created_at).toLocaleString()}</small>
                </button>
              ))}
              {!runs.length && <p className="muted">No runs yet.</p>}
            </div>
          )}

          {tab === "memory" && (
            <div className="card stack">
              <div className="row">
                <h3>
                  <Brain /> My private memory
                </h3>
                <button className="right" onClick={clearMemory}>
                  <Trash2 /> Clear all
                </button>
              </div>
              <p>
                Only your account can see these memories for this agent. They
                are never exposed to other members.
              </p>
              {memories.map((memory) => (
                <div className="row wrap agent-memory" key={memory.memory_key}>
                  <strong>{memory.memory_key}</strong>
                  <span className="right">{memory.memory_value}</span>
                </div>
              ))}
              {!memories.length && (
                <p className="muted">No memories stored for this agent.</p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ApprovalCard({ approval, decide }) {
  if (approval.independent) return <p role="status">Waiting for another reviewer.</p>;
  return (
    <div
      className="agent-approval"
      role="group"
      aria-label={"Approve " + approval.tool}
    >
      <div className="row wrap">
        <strong>{approval.tool}</strong>
        <small className="muted">
          {approval.reason}
          {approval.agent ? " · " + approval.agent : ""}
          {approval.requested_by && approval.requested_by !== "you"
            ? " · requested by " + approval.requested_by
            : ""}
        </small>
      </div>
      <pre>{JSON.stringify(approval.arguments, null, 2)}</pre>
      <div className="row wrap">
        <small className="muted">
          Expires {new Date(approval.expires_at).toLocaleString()}
        </small>
        <button
          type="button"
          className="right"
          onClick={() => decide(approval, "deny")}
        >
          Deny
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => decide(approval, "approve")}
        >
          Approve
        </button>
      </div>
    </div>
  );
}
