import { Operations } from "./operations.jsx";
import { Governance } from "./governance.jsx";
import { Sessions } from "./sessions.jsx";
import { Access } from "./access.jsx";
import { Approvals } from "./approvals.jsx";
import { AuditHistory } from "./audit.jsx";
import Automation from "./automation.jsx";
import { Graph, graphPrefix } from "./graph.jsx";
import { Overview } from "./overview.jsx";
import { AgentWorkspace } from "./agents.jsx";
import { SecurityDashboard } from "./security.jsx";
import {
  Eye,
  EyeOff,
  SlidersHorizontal,
  Wrench,
  Sparkles,
  ArrowLeft,
  Search,
  FileText,
  PanelLeft,
  ChevronRight,
  AudioLines,
} from "lucide-react";
import { Runtime, Repository } from "./tools.jsx";
import { McpServers } from "./mcp.jsx";
import { Playground } from "./playground.jsx";
import { Workspace as CodeWorkspace } from "./workspace.jsx";
import { Conversation } from "./conversation.jsx";
import { Answer, Archive, LibraryEditor, extract } from "./extras.jsx";
import { Voice } from "./voice.jsx";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutDashboard,
  Server,
  ClipboardCheck,
  MessagesSquare,
  CodeXml,
  ShieldCheck,
  ShieldAlert,
  Workflow,
  Bot,
  BrainCircuit,
  BookOpen,
  Settings,
  LogOut,
  Menu,
  X,
  ArrowUp,
  Plus,
  Square,
  Paperclip,
  Sun,
  Moon,
  History,
  Trash2,
} from "lucide-react";
import { ThreadList, Suggestions, Steps, Typing } from "./chatui.jsx";
import { Library, Sheet, AUDIENCE_LABEL, describe } from "./build.jsx";
import { CodeStep, TwoStep } from "./account.jsx";
import {
  AdminNav,
  Settings as SettingsSection,
  settingsSections,
} from "./admin.jsx";
import "./style.css";
import "./refresh.css";
import "./polish.css";
import "./layout.css";
import "./chat.css";
import "./build.css";
import "./admin.css";
import "./review.css";
import "./calm.css";
const icons = {
  Overview: LayoutDashboard,
  Operations: Server,
  Chat: MessagesSquare,
  Coder: CodeXml,
  Security: ShieldCheck,
  Studio: Workflow,
  Bots: Bot,
  Agents: BrainCircuit,
  Approvals: ClipboardCheck,
  Knowledge: BookOpen,
  Admin: Settings,
};
const tips = {
  Chat: "Ask a question or bring a document",
  Coder: "Review code and plan tests",
  Security: "What should we investigate?",
  Studio: "Run a private prompt workflow",
  Bots: "Talk with a published assistant",
  Agents: "Run specialist agents with scoped tools and private memory",
  Knowledge: "Browse shared documents",
};
async function api(path, data, signal) {
  const r = await fetch(
    "/api/" + path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
          signal,
        }
      : {},
  );
  if (!r.ok) throw Error((await r.json()).error);
  return signal ? r.body.pipeThrough(new TextDecoderStream()) : r.json();
}
function form(e) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
}
function Brand() {
  return (
    <strong className="brand">
      <img src="/logo.svg" alt="" />
      Virgo AI
    </strong>
  );
}
function Login({ setup, sso, reload }) {
  const [error, set] = useState(() => {
    const e = new URLSearchParams(location.search).get("signin_error") || "";
    if (e) history.replaceState(null, "", location.pathname + location.hash);
    return e;
  });
  const [visible, setVisible] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [setupKey, setSetupKey] = useState("");
  const [model, setModel] = useState("");
  const [probe, setProbe] = useState(null);
  const [checking, setChecking] = useState(false);
  async function checkModels() {
    setChecking(true);
    setProbe(null);
    try {
      const r = await api("setup/models", { key: setupKey });
      setProbe(r);
      if (r.ok && r.models.length && !r.models.includes(model))
        setModel(r.models[0]);
    } catch (e) {
      setProbe({ ok: false, error: e.message });
    } finally {
      setChecking(false);
    }
  }
  if (ticket)
    return (
      <main className="login">
        <div className="card stack">
          <Brand />
          <CodeStep
            api={api}
            ticket={ticket.ticket}
            methods={ticket.methods || ["totp"]}
            done={reload}
            back={() => setTicket(null)}
          />
        </div>
      </main>
    );
  return (
    <main className="login">
      <form
        className="card stack"
        onSubmit={async (e) => {
          try {
            const r = await api("signin", { ...form(e), setup });
            if (r?.mfa) {
              setVisible(false);
              return setTicket(r);
            }
            await reload();
          } catch (e) {
            set(e.message);
          }
        }}
      >
        <Brand />
        <h1>{setup ? "Create your workspace" : "Welcome back"}</h1>
        {setup && (
          <>
            <label>
              Installation key
              <input
                name="key"
                type="password"
                required
                value={setupKey}
                onChange={(e) => setSetupKey(e.target.value)}
              />
            </label>
            <label>
              Organization
              <input name="name" required />
            </label>
            <label>
              Default model
              {probe?.ok && probe.models.length ? (
                <select
                  name="model"
                  required
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  {probe.models.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  name="model"
                  placeholder="Exact name from your local server"
                  required
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              )}
            </label>
            <div className="setup-check">
              <button
                type="button"
                onClick={checkModels}
                disabled={!setupKey || checking}
              >
                {checking ? "Checking…" : "Check model server"}
              </button>
              {probe &&
                (probe.ok ? (
                  <p role="status">
                    {probe.models.length
                      ? `Model server reachable — ${probe.models.length} model${probe.models.length === 1 ? "" : "s"} found. Choose your default above.`
                      : "Model server reachable, but it has no models yet. Pull one first (for Ollama: ollama pull llama3.1:8b), then check again."}
                  </p>
                ) : (
                  <p role="alert">
                    {probe.error} Start Ollama (or your model server) on the
                    Docker host, set MODEL_URL in platform/.env if it runs
                    elsewhere, or use the bundled profile: docker compose
                    --profile ollama up -d with
                    MODEL_URL=http://ollama:11434/v1. You can still create the
                    organization now and fix the model later in Admin → Models.
                  </p>
                ))}
            </div>
          </>
        )}
        <label>
          {setup ? "Administrator email" : "Email"}
          <input type="email" name="email" autoComplete="username" required />
        </label>
        <div>
          <label htmlFor="login-password">Password</label>
          <div className="login-password">
            <input
              id="login-password"
              name="password"
              type={visible ? "text" : "password"}
              autoComplete={setup ? "new-password" : "current-password"}
              aria-describedby="password-length"
              minLength="12"
              required
            />
            <button
              type="button"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
          <small id="password-length">At least 12 characters</small>
        </div>
        {error && <span role="alert">{error}</span>}
        <button className="primary">
          {setup ? "Create organization" : "Sign in"}
        </button>
        {sso && !setup && <a href="/api/sso">Sign in with your organization</a>}
      </form>
    </main>
  );
}
function Admin({ user, org, reload, fail }) {
  const [tab, switchTab] = useState("People");
  const [data, set] = useState(),
    [models, list] = useState([]),
    [usage, setUsage] = useState(null),
    [msg, notice] = useState("");
  const load = () => api("admin").then(set).catch(fail);
  const loadUsage = () => api("admin/usage").then(setUsage).catch(fail);
  useEffect(() => {
    load();
    loadUsage();
  }, []);
  async function save(path, data) {
    try {
      await api("admin/" + path, data);
      await load();
      await loadUsage();
      await reload();
      notice("Changes saved");
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }
  return (
    <section className="admin-console">
      <div className="page-head">
        <h1>Admin</h1>
        <p>Organization, AI, access and integrations.</p>
      </div>
      <div className="admin-body">
        <AdminNav
          tab={tab}
          go={(name) => {
            switchTab(name);
            notice("");
            if (name === "People") load();
          }}
        />
        <div className="admin-main stack">
          <h2 className="admin-title">{tab}</h2>
          {tab === "Governance" && data && (
            <Governance api={api} user={user} teams={data.teams} reload={reload} />
          )}
          {tab === "Sessions" && <Sessions api={api} admin />}
          {tab === "Roles & groups" && data && (
            <Access api={api} teams={data.teams} user={user} reload={reload} />
          )}
          {settingsSections.includes(tab) && (
            <SettingsSection teams={data?.teams} key={tab} section={tab} api={api} fail={fail} />
          )}
          <div className="stack" hidden={tab !== "Models"}>
            <Runtime api={api} fail={fail} />
          </div>
          {tab === "MCP tools" && (
            <McpServers api={api} fail={fail} teams={data?.teams || []} />
          )}
          {msg && <span role="status">{msg}</span>}
          <form
            hidden={tab !== "Models"}
            className="stack card"
            onSubmit={(e) => save("models", form(e))}
          >
            <div className="row">
              <h2>Model routing</h2>
              <button
                type="button"
                onClick={() =>
                  api("admin/models")
                    .then((m) => {
                      list(m);
                      notice(
                        m.length +
                          (m.length === 1 ? " model" : " models") +
                          " available",
                      );
                    })
                    .catch(fail)
                }
              >
                Discover models
              </button>
            </div>
            {data?.approvedModels?.length ? (
              <p>
                <strong>Approved chat models</strong> · {data.approvedModels.join(", ")}
                <br />
                Deployment policy blocks other model IDs, including existing routes.
              </p>
            ) : data ? (
              <small>No deployment allowlist configured. Set CHAT_MODEL_ALLOWLIST to restrict model IDs.</small>
            ) : null}
            <datalist id="models">
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </datalist>
            <div className="grid">
              {["Chat", "Coder", "Security", "Studio", "Bots"].map((k) => (
                <label key={k}>
                  {k}
                  <input
                    list="models"
                    name={k}
                    required={k === "Chat"}
                    defaultValue={org.models[k]}
                    placeholder="Use Chat model"
                  />
                </label>
              ))}
            </div>
            <label>
              Additional Chat models (comma separated)
              <input
                name="choices"
                defaultValue={org.models.choices?.join(", ")}
              />
            </label>
            <button
              type="button"
              onClick={(e) => {
                const model = e.target.form.elements.Chat.value;
                notice("Testing…");
                api("admin/probe", { model })
                  .then((r) => notice(model + " responded in " + r.ms + " ms"))
                  .catch((e) => notice(e.message));
              }}
            >
              Test Chat model
            </button>
            <button className="primary">Save routes</button>
          </form>
          {data && (
            <>
              <div className="stack" hidden={tab !== "People"}>
                <div className="card people-card">
                  <small>The reviewer role adds access to view and decide other non-admin users’ MCP requests in the same workspace.</small>
                  <div className="row wrap people-head">
                    <h2>Accounts</h2>
                    <small className="right">
                      {data.people.length}{" "}
                      {data.people.length === 1 ? "person" : "people"}
                    </small>
                  </div>
                  <div
                    className="people-table"
                    role="table"
                    aria-label="Accounts"
                  >
                    <div className="people-row people-th" role="row">
                      <span role="columnheader">Account</span>
                      <span role="columnheader">Workspace</span>
                      <span role="columnheader">Role</span>
                      <span role="columnheader">Two-step</span>
                    </div>
                    {data.people.map((p) => (
                      <div className="people-row" role="row" key={p.id}>
                        <span role="cell" className="people-who">
                          <span className="avatar" aria-hidden="true">
                            {p.email[0].toUpperCase()}
                          </span>
                          <span className="people-email">
                            {p.email}
                            {p.id === user.id && <small> · you</small>}
                          </span>
                        </span>
                        <span role="cell" className="people-team">
                          {p.team}
                        </span>
                        <span role="cell">
                          <select
                            aria-label={"Role for " + p.email}
                            disabled={p.id === user.id}
                            value={p.role}
                            onChange={(e) =>
                              save("user", { id: p.id, role: e.target.value })
                            }
                          >
                            {data.roles.map((r) => (
                              <option key={r}>{r}</option>
                            ))}
                          </select>
                        </span>
                        <span role="cell" className="people-mfa">
                          {p.mfa ? (
                            <small className="admin-status live">On</small>
                          ) : (
                            <small className="admin-status">Off</small>
                          )}
                          {p.mfa && p.id !== user.id && (
                            <button
                              type="button"
                              className="admin-link"
                              onClick={() =>
                                confirm(
                                  "Reset two-step sign-in for " +
                                    p.email +
                                    "? They will be signed out and can set it up again.",
                                ) && save("user/mfa-reset", { id: p.id })
                              }
                            >
                              Reset
                            </button>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="people-forms">
                  <form
                    className="card admin-form-card"
                    onSubmit={(e) => {
                      const f = e.currentTarget;
                      save("user", form(e)).then((ok) => ok && f.reset());
                    }}
                  >
                    <h2>Add account</h2>
                    <div className="admin-form-grid">
                      <label>
                        Email
                        <input
                          name="email"
                          type="email"
                          placeholder="name@example.org"
                          required
                        />
                      </label>
                      <label>
                        Password
                        <input
                          name="password"
                          type="password"
                          minLength="12"
                          autoComplete="new-password"
                          placeholder="Leave blank for SSO"
                        />
                      </label>
                      <label>
                        Workspace
                        <select name="team" defaultValue="General">
                          {data.teams.map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Role
                        <select name="role" defaultValue="member">
                          {data.roles.map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <button className="primary">Create account</button>
                  </form>
                  <form
                    className="card admin-form-card"
                    onSubmit={(e) => {
                      const f = e.currentTarget;
                      save("team", form(e)).then((ok) => ok && f.reset());
                    }}
                  >
                    <h2>Workspaces</h2>
                    <div className="team-chips">
                      {data.teams.map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                    </div>
                    <label>
                      New workspace
                      <input
                        required
                        maxLength={60}
                        name="name"
                        placeholder="e.g. Finance"
                      />
                    </label>
                    <button>Create workspace</button>
                  </form>
                </div>
              </div>
              <div className="card stack" hidden={tab !== "Usage"}>
                <div className="row wrap">
                  <h2>Monthly model usage</h2>
                  <small className="right">{usage?.month || "Loading…"}</small>
                </div>
                <p>
                  Usage is tracked by workspace. A limit of zero means
                  unlimited.
                </p>
                {(usage?.teams || []).map((team) => {
                  const used = BigInt(team.used_tokens || 0);
                  const limit = BigInt(team.monthly_tokens || 0);
                  const percent =
                    limit > 0n
                      ? Math.min(100, Number((used * 100n) / limit))
                      : 0;
                  return (
                    <div className="stack" key={team.team}>
                      <div className="row wrap">
                        <strong>{team.team}</strong>
                        <small className="right">
                          {Number(used).toLocaleString()} /{" "}
                          {limit > 0n
                            ? Number(limit).toLocaleString()
                            : "Unlimited"}{" "}
                          tokens
                        </small>
                      </div>
                      {limit > 0n && (
                        <progress
                          value={percent}
                          max="100"
                          aria-label={team.team + " budget usage"}
                        />
                      )}
                      <small>
                        Input {Number(team.input_tokens || 0).toLocaleString()}{" "}
                        · Output{" "}
                        {Number(team.output_tokens || 0).toLocaleString()}
                      </small>
                    </div>
                  );
                })}
                <h3>Usage by model</h3>
                {(usage?.byModel || []).length === 0 && (
                  <small>No model usage recorded yet.</small>
                )}
                {(usage?.byModel || []).map((item) => (
                  <div
                    className="row wrap"
                    key={item.team + item.module + item.model}
                  >
                    <small>
                      {item.team} · {item.module} · {item.model}
                    </small>
                    <small className="right">
                      {Number(item.total_tokens).toLocaleString()} tokens ·{" "}
                      {item.requests} requests
                    </small>
                  </div>
                ))}
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save("budget", form(e));
                  }}
                >
                  <h3>Set workspace monthly token budget</h3>
                  <label>
                    Workspace
                    <select name="team" required>
                      {data.teams.map((team) => (
                        <option key={team}>{team}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Monthly token limit
                    <input
                      name="monthly_tokens"
                      type="number"
                      min="0"
                      max="1000000000000"
                      step="1"
                      defaultValue="0"
                      required
                    />
                  </label>
                  <small>
                    Set 0 for unlimited. Admission uses a conservative estimate;
                    usage records are marked estimated when your model server
                    does not report token totals.
                  </small>
                  <button className="primary">Save budget</button>
                </form>
              </div>
              {tab === "Audit" && <AuditHistory api={api} />}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
function Workspace({ page, user, org, fail }) {
  const [wsTab, setWsTab] = useState("files");
  const [items, list] = useState([]),
    [selected, choose] = useState(""),
    [threads, history] = useState([]),
    [thread, id] = useState(() => crypto.randomUUID()),
    [turns, show] = useState([]),
    [draft, edit] = useState(""),
    [active, run] = useState(null),
    [pending, update] = useState(""),
    [panel, open] = useState(""),
    [step, setStep] = useState(1);
  const [view, changeView] = useState("Chat");
  const [search, filter] = useState("");
  const [graph, canvas] = useState(null);
  const [automating, automate] = useState(false);
  const [home, goHome] = useState(page === "Studio" || page === "Bots");
  const [trace, progress] = useState([]);
  const [live, setLive] = useState([]);
  const [result, outcome] = useState("");
  const [create, creating] = useState(false);
  const [config, settings] = useState(false);
  const Icon = icons[page];
  const prompt = draft;
  const [talking, setTalking] = useState(false);
  const [indexStatus, indexed] = useState({});
  const [lang, language] = useState(localStorage.voiceLanguage || "default");
  // Chat, Coder and Security can use any model the administrator allows.
  const pickable = ["Chat", "Coder", "Security"].includes(page);
  const choices = [
    ...new Set(
      [org.models[page], org.models.Chat, ...(org.models.choices || [])].filter(
        Boolean,
      ),
    ),
  ].filter(id => !org.allowedModels?.length || org.allowedModels.includes(id));
  const [model, setModelChoice] = useState(() => {
    const saved = localStorage["model:" + page];
    return pickable && choices.includes(saved)
      ? saved
      : (pickable && choices[0]) || org.models[page] || org.models.Chat;
  });
  const pick = (m) => {
    setModelChoice(m);
    localStorage["model:" + page] = m;
  };
  const [toolOptions, setToolOptions] = useState([]);
  const [chatTools, setChatTools] = useState([]);
  const path = "chat/" + page,
    kind = page === "Chat" ? "Knowledge" : page,
    library = kind === "Knowledge" || kind === "Studio" || kind === "Bots",
    canWrite = user.modules.includes("Studio");
  const bot =
    page === "Bots" || page === "Studio"
      ? items.find((i) => String(i.id) === String(selected)) || null
      : null;
  const load = () =>
    api("library")
      .then((data) => list(data.filter((x) => x.kind === kind)))
      .catch(fail);
  const recent = () => api(path).then(history).catch(fail);
  useEffect(() => {
    if (library) load();
    if (page !== "Knowledge") recent();
    if (page === "Chat")
      api("chat-tools")
        .then((tools) => {
          setToolOptions(tools);
          setChatTools((chosen) =>
            chosen.filter((name) => tools.some((tool) => tool.name === name)),
          );
        })
        .catch(() => setToolOptions([]));
  }, []);
  const current = React.useRef(null);
  useEffect(() => () => current.current?.abort(), []);
  // Size the composer to its text however it changed: typing, Ask Coder
  // drafts, suggestions, or clearing after send. Hooks must stay above the
  // early returns below (library home, Knowledge).
  // Security: the incident the conversation is about, set by "Ask Virgo".
  const [about, setAbout] = useState(null);
  useEffect(() => {
    if (page !== "Security") return;
    const ask = (e) => {
      setAbout(e.detail.incident || null);
      edit(e.detail.text || "");
      requestAnimationFrame(() =>
        document.querySelector(".sc-assistant .composer textarea")?.focus(),
      );
    };
    addEventListener("virgo:ask", ask);
    return () => removeEventListener("virgo:ask", ask);
  }, []);
  const composerBox = useRef(null);
  useLayoutEffect(() => {
    const box = composerBox.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 240) + "px";
  }, [prompt, view, home]);
  useEffect(() => {
    const log = document.querySelector(".log");
    if (!log) return;
    const last = log.lastElementChild;
    if (last && turns.length && !pending)
      log.scrollTop = Math.min(
        last.offsetTop,
        log.scrollHeight - log.clientHeight,
      );
    else log.scrollTop = log.scrollHeight;
  }, [turns, pending]);
  useEffect(() => {
    if (!draft) {
      const box = document.querySelector(".composer textarea");
      if (box) box.style.height = "";
    }
  }, [draft]);
  function openThread(t) {
    return api(path + "?thread=" + t.thread)
      .then((data) => {
        reset();
        id(t.thread);
        show(data);
        choose("");
        const prev = data.at(-1)?.model;
        if (pickable && choices.includes(prev)) setModelChoice(prev);
      })
      .catch(fail);
  }
  const organize = (data) =>
    api(path + "/organize", data)
      .then(recent)
      .catch(fail);
  function reset() {
    progress([]);
    show([]);
    id(crypto.randomUUID());
    open("");
    edit("");
    setAbout(null);
  }
  async function send(e, spoken, controller, onText) {
    e?.preventDefault();
    const prompt = spoken || draft;
    if (!prompt.trim() || active) return;
    const ctrl = controller || new AbortController();
    current.current = ctrl;
    run(ctrl);
    update("");
    progress([]);
    setLive([]);
    setStep(1);
    outcome("Running");
    open("");
    try {
      const stream = await api(
        path,
        {
          prompt,
          thread,
          model,
          resource: selected || null,
          ...(page === "Chat" && chatTools.length ? { tools: chatTools } : {}),
          ...(page === "Security" && about ? { incident: about.id } : {}),
        },
        ctrl.signal,
      );
      let meta = {},
        answer = "",
        buffer = "",
        done = false;
      for await (const chunk of stream) {
        const lines = (buffer + chunk).split("\n");
        buffer = lines.pop();
        for (const line of lines) {
          const packet = JSON.parse(line);
          if (packet.error) throw Error(packet.error);
          if (packet.node) progress((path) => [...path, packet]);
          if (packet.tool)
            setLive((steps) => [
              ...steps.map((x) => ({ ...x, state: "done" })),
              { label: packet.tool, state: "running" },
            ]);
          if (packet.step) {
            setStep(packet.step);
            meta = {
              model: packet.model,
              sources: packet.sources,
              tools: packet.tools,
            };
          }
          if (packet.text) {
            answer += packet.text;
            update(answer);
            onText?.(packet.text);
          }
          if (packet.done) done = true;
        }
      }
      if (!done) throw Error("Stream interrupted. Try again.");
      outcome("Completed");
      show([...turns, { prompt, answer, ...meta }]);
      edit("");
      update("");
      recent();
      return answer;
    } catch (e) {
      outcome(ctrl.signal.aborted ? "Stopped" : "Failed");
      if (!ctrl.signal.aborted) fail(e);
    } finally {
      current.current = null;
      run(null);
    }
  }
  const createForm = (
    <form
      className="stack"
      onSubmit={(e) => {
        const f = e.currentTarget;
        api("library", { kind, ...form(e) })
          .then(() => {
            f.reset();
            creating(false);
            filter("");
            load();
          })
          .catch(fail);
      }}
    >
      {kind === "Studio" ? (
        <input
          required
          name="title"
          placeholder={
            kind === "Bots"
              ? "e.g. HR policy helper"
              : kind === "Knowledge"
                ? "e.g. Incident response policy"
                : "Title"
          }
          maxLength={120}
          defaultValue={create.title ? create.title + " (copy)" : ""}
        />
      ) : (
        <label>
          {kind === "Bots" ? "Name" : "Title"}
          <input
            required
            name="title"
            placeholder={
              kind === "Bots"
                ? "e.g. HR policy helper"
                : kind === "Knowledge"
                  ? "e.g. Incident response policy"
                  : "Title"
            }
            maxLength={120}
            defaultValue={create.title ? create.title + " (copy)" : ""}
          />
        </label>
      )}
      <LibraryEditor
        kind={kind}
        fail={fail}
        initial={
          create.body
            ? create.body.startsWith("virgo-flow:1\n")
              ? JSON.parse(create.body.slice(13))
              : create.body
                  .split(/\r?\n---\r?\n/)
                  .map((prompt) => ({ prompt, when: "", otherwise: "" }))
            : undefined
        }
      />{" "}
      <button className="primary">
        {kind === "Studio"
          ? "Save private workflow"
          : kind === "Bots"
            ? "Publish bot"
            : "Publish document"}
      </button>
    </form>
  );
  const manager =
    kind === "Studio" && automating ? (
      <>
        <button onClick={() => automate(false)}>Back to workflows</button>
        <Automation items={items} api={api} fail={fail} />
      </>
    ) : (
      <div className="stack">
        {kind === "Studio" && !create && (
          <button className="primary" onClick={() => canvas(true)}>
            <Workflow />
            Advanced canvas
          </button>
        )}
        {kind === "Studio" && !create && (
          <button onClick={() => automate(true)}>Automations</button>
        )}
        {graph && (
          <Graph
            item={graph === true ? null : graph}
            api={api}
            close={() => canvas(null)}
            saved={() => {
              canvas(null);
              filter("");
              load();
            }}
          />
        )}
        <div className="row wrap">
          <label className="filter">
            <Search />
            <input
              aria-label="Search library"
              type="search"
              placeholder="Search titles"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
          {canWrite && (
            <button className="primary" onClick={() => creating(!create)}>
              {create ? <X /> : <Plus />}
              {create
                ? "Cancel"
                : kind === "Studio"
                  ? "New workflow"
                  : kind === "Bots"
                    ? "New bot"
                    : "Add document"}
            </button>
          )}
        </div>
        {!create &&
          items
            .filter((x) => x.title.toLowerCase().includes(search.toLowerCase()))
            .map((x) => (
              <details className="entry" key={x.id}>
                <summary>
                  <Icon />
                  <strong>{x.title}</strong>
                  <small className="right">
                    {kind === "Studio"
                      ? "Private"
                      : AUDIENCE_LABEL[x.audience] || x.audience}
                  </small>
                  <ChevronRight />
                </summary>
                {kind === "Studio" && x.body.startsWith(graphPrefix) ? (
                  <button onClick={() => canvas(x)}>
                    Open canvas · v{x.revision}
                  </button>
                ) : kind === "Studio" && x.body.startsWith("virgo-flow:1\n") ? (
                  <ol>
                    {JSON.parse(x.body.slice(13)).map((s, i) => (
                      <li key={i}>
                        {s.when.trim()
                          ? "If contains “" +
                            s.when +
                            "” → " +
                            s.prompt +
                            " · Otherwise → " +
                            s.otherwise
                          : s.prompt}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <pre>{x.body}</pre>
                )}
                {kind === "Studio" && (
                  <div className="row wrap">
                    {!x.body.startsWith(graphPrefix) && (
                      <button onClick={() => creating(x)}>Edit a copy</button>
                    )}
                    <button
                      className="primary"
                      disabled={!!active}
                      onClick={() => {
                        choose(String(x.id));
                        reset();
                        open("");
                      }}
                    >
                      Use workflow
                    </button>
                  </div>
                )}
                {kind === "Knowledge" &&
                  org.semantic &&
                  canWrite &&
                  (x.author === user.id || user.role === "admin") && (
                    <button
                      onClick={() =>
                        api("library/index", { id: x.id })
                          .then((r) =>
                            indexed((v) => ({
                              ...v,
                              [x.id]: r.count + " passages indexed",
                            })),
                          )
                          .catch(fail)
                      }
                    >
                      {indexStatus[x.id] || "Index for semantic search"}
                    </button>
                  )}
                {canWrite &&
                  (x.author === user.id || user.role === "admin") && (
                    <button
                      onClick={() =>
                        confirm("Remove " + x.title + "?") &&
                        api("library", { id: x.id, kind })
                          .then(() => {
                            choose("");
                            load();
                          })
                          .catch(fail)
                      }
                    >
                      Remove
                    </button>
                  )}
              </details>
            ))}
        {!create &&
          !items.some((x) =>
            x.title.toLowerCase().includes(search.toLowerCase()),
          ) && (
            <p>{items.length ? "No matching titles." : "No entries yet."}</p>
          )}
        {canWrite && create && createForm}
      </div>
    );
  const libraryPage =
    page === "Studio" || page === "Bots" || page === "Knowledge";
  const graphView = graph && (
    <Graph
      item={graph === true ? null : graph}
      api={api}
      close={() => canvas(null)}
      saved={() => {
        canvas(null);
        filter("");
        load();
      }}
    />
  );
  if (libraryPage && (home || page === "Knowledge")) {
    if (kind === "Studio" && automating)
      return (
        <section className="build">
          <div className="page-head build-head">
            <button className="crumb" onClick={() => automate(false)}>
              <ArrowLeft /> Studio
            </button>
            <h1>Automations</h1>
          </div>
          <div className="card">
            <Automation items={items} api={api} fail={fail} />
          </div>
        </section>
      );
    return (
      <>
        <Library
          api={api}
          kind={kind}
          Icon={Icon}
          items={items}
          user={user}
          canWrite={canWrite}
          graphPrefix={graphPrefix}
          busy={!!active}
          indexStatus={indexStatus}
          semantic={org.semantic}
          onCreate={() => creating(true)}
          onTemplate={async (template) => {
            try {
              await api("library", {
                kind,
                title: template.title,
                body: template.body,
                audience: template.audience || "all",
              });
              filter("");
              await load();
            } catch (e) {
              fail(e);
              throw e;
            }
          }}
          onCanvas={kind === "Studio" ? (x) => canvas(x) : null}
          onAutomations={kind === "Studio" ? () => automate(true) : null}
          onRun={(x) => {
            choose(String(x.id));
            reset();
            goHome(false);
          }}
          onCopy={(x) => creating(x)}
          onRemove={(x) =>
            confirm("Remove " + x.title + "?") &&
            api("library", { id: x.id, kind })
              .then(() => {
                choose("");
                load();
              })
              .catch(fail)
          }
          onIndex={(x) =>
            api("library/index", { id: x.id })
              .then((r) =>
                indexed((v) => ({
                  ...v,
                  [x.id]: r.count + " passages indexed",
                })),
              )
              .catch(fail)
          }
        />
        {graphView}
        {canWrite && create && (
          <Sheet
            wide
            title={
              create.title
                ? "Edit a copy of " + create.title
                : kind === "Studio"
                  ? "New workflow"
                  : kind === "Bots"
                    ? "New bot"
                    : "Add document"
            }
            close={() => creating(false)}
          >
            {createForm}
          </Sheet>
        )}
      </>
    );
  }
  if (page === "Knowledge")
    return (
      <section className="stack">
        <div className="page-head">
          <h1>Shared knowledge</h1>
          <p>Select a document or search accessible passages in Chat.</p>
        </div>
        <div className="card">{manager}</div>
      </section>
    );
  const sidebar = page === "Chat" || page === "Coder";
  const empty = !turns.length && !active && !panel;
  const focusComposer = () =>
    requestAnimationFrame(() =>
      document.querySelector(".composer textarea")?.focus(),
    );
  return (
    <section
      className={
        "conversation area-" +
        page +
        (panel ? " panel-open" : "") +
        (sidebar ? " has-threads" : "")
      }
    >
      {page === "Coder" && (
        <nav className="tabs coding" aria-label="Coder views">
          {["Chat", "Code"].map((v) => (
            <button
              key={v}
              aria-pressed={view === v}
              onClick={() => changeView(v)}
            >
              {v}
            </button>
          ))}
        </nav>
      )}
      <div className={"desk " + (view === "Code" ? "coding-active" : "")}>
        {sidebar && (
          <ThreadList
            label={page === "Coder" ? "Coder sessions" : "Conversations"}
            threads={threads}
            current={turns.length ? thread : null}
            busy={!!active || talking}
            create={() => {
              reset();
              focusComposer();
            }}
            select={openThread}
            save={organize}
          />
        )}
        <div className={"thread" + (empty ? " is-empty" : "")}>
          <div className="row tools">
            {(page === "Studio" || page === "Bots") && (
              <button
                className="crumb"
                disabled={!!active || talking}
                onClick={() => {
                  goHome(true);
                  open("");
                  load();
                }}
              >
                <ArrowLeft /> {page}
              </button>
            )}
            <button
              disabled={!!active || talking}
              className="right"
              aria-label="History"
              onClick={() => open(panel === "history" ? "" : "history")}
            >
              <History />
            </button>
            <button
              className="tools-new"
              disabled={!!active || talking}
              onClick={reset}
            >
              <Plus />
              New
            </button>
            {turns.length > 0 && (
              <button
                disabled={!!active || talking}
                aria-label="Delete thread"
                onClick={() =>
                  confirm("Delete this conversation?") &&
                  api(path + "/clear", { thread })
                    .then(() => {
                      reset();
                      recent();
                    })
                    .catch(fail)
                }
              >
                <Trash2 />
              </button>
            )}
          </div>
          {library && (page !== "Chat" || config) && (
            <div className="row picker">
              {page === "Chat" && (
                <span className="picker-label">Answer from</span>
              )}
              <select
                aria-label={kind}
                disabled={!!active || talking}
                value={selected}
                onChange={(e) => {
                  choose(e.target.value);
                  if (page !== "Chat") reset();
                  else settings(false);
                }}
              >
                <option value="">
                  {page === "Chat"
                    ? "No document"
                    : items.length
                      ? kind === "Studio"
                        ? "Select a workflow"
                        : "Select an assistant"
                      : kind === "Studio"
                        ? "No workflows yet"
                        : "No assistants yet"}
                </option>
                {page === "Chat" && (
                  <option value="auto">Search shared knowledge</option>
                )}
                {page === "Chat" && org.semantic && (
                  <option value="semantic">
                    Semantic search · indexed documents
                  </option>
                )}
                {items.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
              </select>
              {page !== "Chat" && canWrite && (
                <button
                  disabled={!!active || talking}
                  onClick={() => open(panel === "edit" ? "" : "edit")}
                >
                  Manage
                </button>
              )}
            </div>
          )}
          {["Coder", "Security"].includes(page) && (
            <div className="row wrap">
              {user.feeds
                .filter((k) =>
                  page === "Coder" ? k === "Repository" : k !== "Repository",
                )
                .map((k) => (
                  <button
                    disabled={!!active || talking}
                    key={k}
                    onClick={() => {
                      if (
                        !prompt ||
                        confirm("Replace your draft with imported text?")
                      )
                        api("feed/" + k)
                          .then((x) => edit(x.text))
                          .catch(fail);
                    }}
                  >
                    Import {k}
                  </button>
                ))}
            </div>
          )}
          {page === "Chat" && config && !!toolOptions.length && (
            <fieldset className="chat-tools" disabled={!!active || talking}>
              <legend>Tools</legend>
              {toolOptions.map((tool) => (
                <label
                  key={tool.name}
                  className="check"
                  title={tool.description}
                >
                  <input
                    type="checkbox"
                    checked={chatTools.includes(tool.name)}
                    onChange={(e) =>
                      setChatTools(
                        e.target.checked
                          ? [...chatTools, tool.name]
                          : chatTools.filter((name) => name !== tool.name),
                      )
                    }
                  />
                  {tool.name}
                  {tool.effect === "write" ? " · can change data" : ""}
                </label>
              ))}
              <small className="muted">
                Approved by your administrator. Tools that need a person to
                review each call are available in Agents.
              </small>
            </fieldset>
          )}
          {page === "Chat" && (org.stt || org.tts) && (
            <div className="row voice-options">
              <select
                hidden={!config}
                value={lang}
                disabled={talking || !!active}
                onChange={(e) => {
                  language(e.target.value);
                  localStorage.voiceLanguage = e.target.value;
                }}
                aria-label="Voice language"
              >
                <option value="default">Server voice</option>
                <option value="auto">Auto</option>
                <option value="km">ខ្មែរ</option>
                <option value="en">English</option>
              </select>
            </div>
          )}
          {panel && (
            <div className="card stack panel">
              <div className="row">
                <strong>
                  {panel === "history"
                    ? "Conversation history"
                    : kind === "Studio"
                      ? "Workflow studio"
                      : "Manage assistants"}
                </strong>
                <button
                  className="right"
                  aria-label="Close panel"
                  onClick={() => open("")}
                >
                  <X />
                </button>
              </div>
              {panel === "edit" ? (
                manager
              ) : threads.length ? (
                <Archive
                  threads={threads}
                  save={organize}
                  select={openThread}
                />
              ) : (
                "No conversations yet"
              )}
            </div>
          )}
          <div className="log">
            {!turns.length && !active && !panel && (
              <div className="welcome">
                <Icon className="module-icon" />
                <h1>
                  {page === "Chat"
                    ? (new Date().getHours() < 12
                        ? "Good morning"
                        : new Date().getHours() < 18
                          ? "Good afternoon"
                          : "Good evening") +
                      ", " +
                      user.email
                        .split("@")[0]
                        .replace(/[._-]+/g, " ")
                        .replace(/\b\w/g, (c) => c.toUpperCase())
                    : bot
                      ? bot.title
                      : tips[page]}
                </h1>
                <p>
                  {library && page !== "Chat" && !items.length
                    ? canWrite
                      ? "Select Manage to create the first one."
                      : "None have been shared with you yet."
                    : page === "Studio" && bot
                      ? (({ type, detail, excerpt }) =>
                          (type === "Canvas"
                            ? "Canvas workflow, " + excerpt
                            : "Workflow with " + detail) +
                          ". Type or attach the input and Virgo runs every step.")(
                          describe("Studio", bot, graphPrefix),
                        )
                      : page === "Bots" && bot
                        ? bot.body.replace(/\s+/g, " ").slice(0, 160) +
                          (bot.body.length > 160 ? "…" : "")
                        : page === "Security"
                          ? "Virgo can see your incident queue. Ask a question, or open an incident and choose Ask Virgo."
                          : page === "Coder"
                            ? "Attach a source file for a text review."
                            : "Conversations are saved to your account."}
                </p>
              </div>
            )}
            {turns.map((t, i) => (
              <article key={i} className="turn">
                <pre className="bubble">{t.prompt}</pre>
                <div className="turn-ai">
                  <span className="avatar" aria-hidden="true">
                    <Sparkles />
                  </span>
                  <div className="turn-body">
                    <Steps
                      items={(t.tools || []).map((x) => ({
                        label: x.tool,
                        state: x.ok ? "done" : "failed",
                      }))}
                    />
                    <Answer
                      preview={page === "Coder"}
                      turn={t}
                      edit={edit}
                      fail={fail}
                    />
                    {page === "Chat" && org.tts && t.answer.length <= 4096 && (
                      <Voice
                        language={lang}
                        key={thread + lang}
                        text={t.answer}
                        fail={fail}
                      />
                    )}
                  </div>
                </div>
              </article>
            ))}
            {active && (
              <article className="turn" aria-busy="true">
                <pre className="bubble">{prompt}</pre>
                <div className="turn-ai">
                  <span className="avatar" aria-hidden="true">
                    <Sparkles />
                  </span>
                  <div className="turn-body">
                    <Steps items={live} />
                    {pending ? (
                      <pre className="streaming">{pending}</pre>
                    ) : (
                      <Typing label={"Working · step " + step} />
                    )}
                  </div>
                </div>
              </article>
            )}
          </div>
          {page === "Studio" && !panel && trace.length > 0 && (
            <div className="vg-trace" aria-live="polite">
              {trace.map((t, i) => (
                <span key={i}>
                  {t.node} {t.detail}
                </span>
              ))}
              <strong>{result}</strong>
            </div>
          )}
          <form className="card composer" onSubmit={send}>
            <textarea
              disabled={!!active || talking}
              rows="1"
              aria-label="Message"
              ref={composerBox}
              placeholder={"Message Virgo " + page}
              value={prompt}
              maxLength="32000"
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  matchMedia("(pointer:fine)").matches
                ) {
                  e.preventDefault();
                  e.currentTarget.form.requestSubmit();
                }
              }}
            />
            <div className="row">
              <label className="attach" title="Attach a file">
                <Paperclip />
                <span className="sr-only">Attach</span>
                <input
                  type="file"
                  disabled={!!active || talking}
                  onChange={async (e) => {
                    const f = e.target.files[0];
                    if (!f) return;
                    try {
                      const text = await extract(f, 31999 - prompt.length);
                      edit(prompt + "\n" + text);
                    } catch (err) {
                      fail(err);
                    }
                    e.target.value = "";
                  }}
                />
              </label>
              {page === "Chat" && (
                <button
                  type="button"
                  className="composer-icon"
                  aria-label="Sources and tools"
                  title="Sources and tools"
                  aria-expanded={config}
                  onClick={() => settings(!config)}
                >
                  <SlidersHorizontal />
                </button>
              )}
              {page === "Chat" && !!chatTools.length && (
                <button
                  type="button"
                  className="composer-chip tools-on"
                  aria-label={"Tools on: " + chatTools.join(", ")}
                  onClick={() => settings(!config)}
                >
                  <Wrench /> {chatTools.length}
                </button>
              )}
              {page === "Chat" && selected && !config && (
                <button
                  type="button"
                  className="composer-chip context"
                  onClick={() => settings(true)}
                >
                  <FileText />
                  <span>
                    {items.find((i) => String(i.id) === selected)?.title ||
                      "Knowledge search"}
                  </span>
                </button>
              )}
              {page === "Security" && about && (
                <button
                  type="button"
                  className="composer-chip context"
                  title="Stop including this incident's evidence"
                  onClick={() => setAbout(null)}
                >
                  <ShieldAlert />
                  <span>
                    #{about.id} {about.title}
                  </span>
                  <X />
                </button>
              )}
              {page === "Chat" && org.stt && !active && !talking && (
                <Voice
                  language={lang}
                  key={thread + lang}
                  edit={edit}
                  fail={fail}
                />
              )}
              {page === "Chat" && org.stt && org.tts && (
                <Conversation
                  language={lang}
                  key={thread}
                  send={send}
                  setTalking={setTalking}
                  disabled={!!active || !!prompt || !!panel}
                  fail={fail}
                />
              )}
              {pickable && choices.length > 1 ? (
                <select
                  className="composer-model right"
                  aria-label="Model"
                  title="Model"
                  disabled={!!active || talking}
                  value={model}
                  onChange={(e) => pick(e.target.value)}
                >
                  {choices.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              ) : (
                <small className="composer-model right">{pickable && !choices.length ? "No approved model" : model}</small>
              )}
              {active && !talking ? (
                <button
                  key="stop"
                  type="button"
                  aria-label="Stop"
                  className="primary send"
                  onClick={() => active.abort()}
                >
                  <Square />
                </button>
              ) : (
                <button
                  key="send"
                  className="primary send"
                  aria-label="Send"
                  disabled={
                    talking ||
                    !prompt.trim() ||
                    (["Bots", "Studio"].includes(page) && !selected)
                  }
                >
                  <ArrowUp />
                </button>
              )}
            </div>
          </form>
          {empty && (
            <Suggestions
              page={page}
              use={(text) => {
                edit(text);
                focusComposer();
              }}
            />
          )}
          <small className="composer-hint">
            Enter to send · Shift + Enter for a new line · Virgo can make
            mistakes, so check important answers.
          </small>
        </div>
        {page === "Coder" && (
          <div className="workbench">
            <div className="row">
              <CodeXml />
              <h2>Workspace</h2>
            </div>{" "}
            <nav className="ws-tabs" aria-label="Workspace views">
              {[
                ["files", "Files"],
                ["tests", "Test runner"],
                ...(user.project ? [["repo", "Project files"]] : []),
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={wsTab === k}
                  onClick={() => setWsTab(k)}
                >
                  {label}
                </button>
              ))}
            </nav>
            {wsTab === "files" && (
              <CodeWorkspace
                api={api}
                fail={fail}
                active={active}
                edit={(text) => {
                  edit(text);
                  changeView("Chat");
                  focusComposer();
                }}
              />
            )}
            {wsTab === "tests" && (
              <Playground
                active={active}
                draft={draft}
                edit={(text) => {
                  edit(text);
                  changeView("Chat");
                }}
              />
            )}
            {wsTab === "repo" && user.project && (
              <Repository
                info={user.project}
                api={api}
                edit={(text) => {
                  edit(text);
                  changeView("Chat");
                }}
                draft={draft}
                fail={fail}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
function App() {
  const [state, set] = useState(),
    [page, route] = useState("Overview"),
    [incidentId, selectIncident] = useState(null),
    [collapsed, compact] = useState(
      () => matchMedia("(max-width: 1100px)").matches,
    ),
    [drawer, open] = useState(false),
    [error, warn] = useState(""),
    [dark, theme] = useState(localStorage.theme === "dark"),
    [account, setAccount] = useState(false);
  const drawerRef = useRef(null);
  const fail = (e) => warn(e.message);
  const reload = () => api("state").then(set);
  useEffect(() => {
    reload().catch(fail);
  }, []);
  // Links such as /#Security (from notifications) open that page when allowed.
  useEffect(() => {
    if (!state?.user) return;
    const follow = () => {
      const k = decodeURIComponent(location.hash.slice(1));
      if (k && (k === "Overview" || state.user.modules.includes(k))) go(k);
    };
    follow();
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, [state?.user?.id]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.theme = document.documentElement.dataset.theme;
  }, [dark]);
  // The phone drawer covers the page, so give it what the native <Sheet> dialog
  // gets for free: Escape closes it, focus moves inside and returns to the opener.
  useEffect(() => {
    if (!drawer || !matchMedia("(max-width: 760px)").matches) return;
    const opener = document.activeElement;
    const controls = () => [
      ...(drawerRef.current?.querySelectorAll("button:not([disabled])") || []),
    ];
    controls()[0]?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        open(false);
        return;
      }
      if (e.key !== "Tab") return;
      const list = controls();
      if (!list.length) return;
      const first = list[0],
        last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [drawer]);
  function go(k) {
    selectIncident(null);
    document.querySelector("main")?.scrollTo(0, 0);
    route(k);
    open(false);
    warn("");
  }
  if (!state) return <p>{error || "Opening Virgo…"}</p>;
  if (!state.user) return <Login {...state} reload={reload} />;
  if (state.user.mfaSetupRequired)
    return (
      <main className="login">
        <div className="card stack">
          <Brand />
          <h1>Set up two-step sign-in</h1>
          <TwoStep api={api} fail={fail} onChange={reload} forced />
          {error && <span role="alert">{error}</span>}
          <button
            className="link-button"
            onClick={() => api("logout", {}).then(() => location.reload())}
          >
            Sign out
          </button>
        </div>
      </main>
    );
  const props = { ...state, page, go, reload, fail };
  return (
    <div className={collapsed ? "shell collapsed" : "shell"}>
      {drawer && (
        <button
          aria-label="Close menu"
          className="veil"
          onClick={() => open(false)}
        />
      )}
      <aside ref={drawerRef} className={drawer ? "visible" : ""}>
        <Brand />
        <small>
          {state.org.name} · {state.user.team}
        </small>
        {Object.entries(icons).map(
          ([k, Icon]) =>
            (k === "Overview" || state.user.modules.includes(k)) && (
              <button
                key={k}
                title={k}
                aria-current={page === k ? "page" : undefined}
                onClick={() => go(k)}
              >
                <Icon />
                <span>{k}</span>
              </button>
            ),
        )}
        <button
          className="account"
          title="Account and two-step sign-in"
          onClick={() => (setAccount(true), open(false))}
        >
          <span className="avatar" aria-hidden="true">
            {state.user.email[0].toUpperCase()}
          </span>
          <span className="account-text">
            <strong>{state.user.email}</strong>
            <small>
              {state.user.role}
              {state.user.mfa && " · 2-step on"}
            </small>
          </span>
        </button>
        <button
          aria-label="Sign out"
          onClick={() =>
            api("logout", {})
              .then(() => location.reload())
              .catch(fail)
          }
        >
          <LogOut /> <span>Sign out</span>
        </button>
      </aside>
      {account && (
        <Sheet
          title="Account · two-step sign-in"
          close={() => setAccount(false)}
        >
          <TwoStep api={api} fail={fail} onChange={reload} />
          <Sessions api={api} />
        </Sheet>
      )}
      <main>
        <header className="row">
          <button
            className="mobile"
            aria-label="Open menu"
            onClick={() => open(true)}
          >
            <Menu />
          </button>
          <button
            className="collapse"
            aria-label="Toggle sidebar"
            onClick={() => compact(!collapsed)}
          >
            <PanelLeft />
          </button>
          <strong>{page}</strong>
          <button
            className="right"
            aria-label="Toggle theme"
            onClick={() => theme(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </header>
        {error && (
          <div role="alert">
            <button onClick={() => warn("")}>
              {error}
              <X />
            </button>
          </div>
        )}
        {page === "Overview" ? (
          <Overview {...props} api={api} icons={icons} />
        ) : page === "Admin" ? (
          <Admin {...props} />
        ) : page === "Operations" ? (
          <Operations api={api} org={state.org}
            openIncident={state.user.modules.includes("Security") ? (id) => {
              go("Security");
              selectIncident(id);
            } : null}
          />
        ) : page === "Approvals" ? (
          <Approvals user={state.user} api={api} />
        ) : page === "Agents" ? (
          <AgentWorkspace {...props} api={api} />
        ) : page === "Security" ? (
          <SecurityDashboard
            initialIncident={incidentId}
            {...props}
            api={api}
            assistant={<Workspace key={page} {...props} />}
          />
        ) : (
          <Workspace key={page} {...props} />
        )}
        <nav className="dock">
          {["Overview", "Chat", "Coder", "Bots", "Agents"]
            .filter((k) => k === "Overview" || state.user.modules.includes(k))
            .map((k) => {
              const Icon = icons[k];
              return (
                <button
                  key={k}
                  aria-current={page === k ? "page" : undefined}
                  onClick={() => go(k)}
                >
                  <Icon />
                  {k === "Overview" ? "Home" : k}
                </button>
              );
            })}
          <button onClick={() => open(true)}>
            <Menu />
            More
          </button>
        </nav>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
