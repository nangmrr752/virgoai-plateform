import React, { useEffect, useState } from "react";
import {
  Activity,
  Boxes,
  Server,
  RefreshCw,
  FileText,
  Timer,
  Workflow,
  Database,
  Sparkles,
} from "lucide-react";
import "./operations.css";

const units = (value, unit) => (value == null ? "—" : value + " " + unit);
function Metric({ icon: Icon, label, value, alert }) {
  return (
    <div className="card ops-metric">
      <small>
        <Icon size={17} />
        {label}
      </small>
      <strong className={alert ? "ops-warn" : ""}>{value}</strong>
    </div>
  );
}

function Workloads({ cluster, logs, open }) {
  const [kind, change] = useState("Pods"),
    [query, search] = useState(""),
    [issues, only] = useState(false);
  if (!cluster)
    return (
      <section className="card stack">
        <h2>Kubernetes</h2>
        <strong>No cluster connected to this workspace</strong>
        <p>
          Configure OPS_KUBE_URL, OPS_NAMESPACE, OPS_TEAM and a read-only
          OPS_KUBE_TOKEN on the server. You can still analyze a pasted log
          excerpt.
        </p>
      </section>
    );
  if (cluster.error)
    return (
      <p className="card" role="alert">
        {cluster.error}
      </p>
    );
  const { pods, deployments, namespace } = cluster;
  const showPods = kind === "Pods";
  const rows = showPods ? pods : deployments;
  const healthy = (r) =>
    showPods
      ? r.phase === "Succeeded" || (r.ready && r.phase === "Running")
      : r.available >= r.desired && r.updated >= r.desired;
  const shown = rows?.filter(
    (r) =>
      r.name.includes(query.trim().toLowerCase()) && (!issues || !healthy(r)),
  );
  return (
    <section className="card stack">
      <div className="row wrap">
        <Boxes />
        <h2>Kubernetes</h2>
        <small className="right">Namespace · {namespace}</small>
      </div>
      <div className="ops-summary">
        <span>
          {pods
            ? pods.filter((p) => p.ready).length +
              " / " +
              pods.length +
              " pods ready"
            : "Pods unavailable"}
        </span>
        <span>
          {pods
            ? pods.reduce((n, r) => n + r.restarts, 0) + " container restarts"
            : "Restarts unavailable"}
        </span>
        <span>
          {cluster.metrics ? "Metrics connected" : "CPU and memory unavailable"}
        </span>
      </div>
      {cluster.partial && (
        <small role="status">
          Partial snapshot. Up to 200 items per resource type are shown.
        </small>
      )}
      <div className="ops-controls">
        <div className="row">
          {["Pods", "Deployments"].map((k) => (
            <button key={k} aria-pressed={kind === k} onClick={() => change(k)}>
              {k}
            </button>
          ))}
        </div>
        <input
          aria-label="Find workload"
          type="search"
          value={query}
          placeholder="Filter by name"
          onChange={(e) => search(e.target.value)}
        />
        <button aria-pressed={issues} onClick={() => only(!issues)}>
          Needs attention
        </button>
      </div>
      {!rows ? (
        <p role="alert">
          {kind} unavailable. Check connectivity and namespace permissions.
        </p>
      ) : !shown.length ? (
        <p>
          {rows.length
            ? "No workloads match this filter."
            : "No " + kind.toLowerCase() + " found."}
        </p>
      ) : (
        <div>
          {shown.map((r) => (
            <article className="ops-workload" key={r.name}>
              <div>
                <strong>{r.name}</strong>
                <div className={healthy(r) ? "ops-good" : "ops-warn"}>
                  {showPods
                    ? r.phase === "Running" && !r.ready
                      ? "Not ready"
                      : r.phase
                    : r.paused
                      ? "Paused"
                      : healthy(r)
                        ? "Available"
                        : "Progressing or unavailable"}
                </div>
              </div>
              {showPods ? (
                <>
                  <div>
                    <small>Ready</small>
                    {r.readyCount} / {r.containers.length}
                  </div>
                  <div>
                    <small>Restarts</small>
                    {r.restarts}
                  </div>
                  <div>
                    <small>CPU</small>
                    {units(r.cpu, "m")}
                  </div>
                  <div>
                    <small>Memory</small>
                    {units(r.memory, "MiB")}
                  </div>
                  {logs && r.containers.length > 0 && (
                    <button
                      aria-label={"Logs for " + r.name}
                      onClick={() => open(r)}
                    >
                      <FileText /> Logs
                    </button>
                  )}
                </>
              ) : (
                <>
                  {["desired", "ready", "updated", "available"].map((key) => (
                    <div key={key}>
                      <small>{key}</small>
                      {r[key]}
                    </div>
                  ))}
                </>
              )}
            </article>
          ))}
        </div>
      )}
      {showPods && !logs && (
        <small>
          Viewing container logs requires the Read pod logs permission.
        </small>
      )}
    </section>
  );
}

function LogReview({ api, pod, model }) {
  const [container, select] = useState(pod?.containers[0]),
    [previous, toggle] = useState(false);
  const [text, edit] = useState(""),
    [analysis, set] = useState(null),
    [busy, lock] = useState(""),
    [error, warn] = useState(""),
    [loaded, mark] = useState(false);
  function clear() {
    edit("");
    set(null);
    warn("");
    mark(false);
  }
  async function run(action) {
    lock(action);
    warn("");
    set(null);
    try {
      if (action === "logs") {
        clear();
        const result = await api("operations/logs", {
          pod: pod.name,
          container,
          previous,
        });
        edit(result.text);
        mark(true);
      } else set(await api("operations/analyze", { text }));
    } catch (e) {
      warn(e.message);
    } finally {
      lock("");
    }
  }
  const lines = text.split("\n").filter((l) => l.trim());
  const errors = lines.filter((l) =>
    /\b(error|failed|fatal|panic|exception|oomkilled|timeout)\b/i.test(l),
  ).length;
  return (
    <section className="card stack">
      <div className="row wrap">
        <FileText />
        <h2>Log analysis</h2>
      </div>
      {pod && (
        <>
          <strong>{pod.name}</strong>
          <div className="ops-controls">
            <label>
              Container
              <select
                disabled={!!busy}
                value={container}
                onChange={(e) => {
                  clear();
                  select(e.target.value);
                }}
              >
                {pod.containers.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              Instance
              <select
                disabled={!!busy}
                value={previous ? "previous" : "current"}
                onChange={(e) => {
                  clear();
                  toggle(e.target.value === "previous");
                }}
              >
                <option value="current">Current</option>
                <option value="previous">Previous</option>
              </select>
            </label>
            <button disabled={!!busy} onClick={() => run("logs")}>
              {busy === "logs" ? "Reading…" : "Read last 100 lines"}
            </button>
          </div>
          <small>
            Limited to the last 16,000 characters. Review redaction before
            sharing.
          </small>
        </>
      )}
      {loaded && !text && (
        <p role="status">The selected container returned no log lines.</p>
      )}
      <label>
        Log excerpt
        <textarea
          rows={9}
          spellCheck={false}
          disabled={!!busy}
          value={text}
          maxLength={16000}
          placeholder="Paste a sanitized excerpt here"
          onChange={(e) => {
            set(null);
            edit(e.target.value);
            mark(false);
            warn("");
          }}
        />
      </label>
      <small>
        {lines.length} non-empty {lines.length === 1 ? "line" : "lines"} · {errors} {errors === 1 ? "line" : "lines"} with error keywords ·{" "}
        {text.length.toLocaleString()} / 16,000 characters
      </small>
      <p>
        Remove sensitive information first. Analyze sends the excerpt to {model}{" "}
        after automatic credential filtering. The model can suggest checks and
        cannot execute actions.
      </p>
      <div className="row wrap">
        <button
          disabled={!!busy || !text.trim()}
          className="primary"
          onClick={() => run("analyze")}
        >
          <Sparkles />
          {busy === "analyze" ? "Analyzing…" : "Analyze with AI"}
        </button>
        <button disabled={!!busy} onClick={clear}>
          Clear
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {analysis && (
        <div role="status">
          <h3>Analysis · {analysis.model}</h3>
          <pre>{analysis.answer}</pre>
        </div>
      )}
    </section>
  );
}

export function Operations({ api, org }) {
  const [data, set] = useState(null),
    [error, warn] = useState(""),
    [busy, lock] = useState(false),
    [pod, select] = useState(null),
    [logs, show] = useState(false);
  async function refresh() {
    lock(true);
    warn("");
    try {
      set(await api("operations"));
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  function open(workload) {
    select(workload);
    show(true);
    document.querySelector("main")?.scrollTo(0, 0);
  }
  const stats = data?.stats;
  return (
    <section className="ops stack">
      <div className="row wrap">
        <h1>IT operations</h1>
        <button className="right" disabled={busy} onClick={refresh}>
          <RefreshCw />
          {busy ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {error && <span role="alert">{error}</span>}
      {data && (
        <>
          <small>
            {data.team} · Read-only · Updated{" "}
            {new Date(data.updated).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
          </small>
          <div className="row wrap">
            <button aria-pressed={!logs} onClick={() => show(false)}>
              Health
            </button>
            <button aria-pressed={logs} onClick={() => show(true)}>
              Log analysis
            </button>
          </div>
          <div hidden={logs}>
            <div className="stack">
              <div className="ops-metrics">
                <Metric
                  icon={Activity}
                  label="AI runs · 24h"
                  value={stats.runs}
                />
                <Metric
                  icon={Timer}
                  label="Run p95 · 24h"
                  value={units(stats.p95, "ms")}
                />
                <Metric
                  icon={Boxes}
                  label="Active agent runs"
                  value={stats.agents}
                />
                <Metric
                  icon={Workflow}
                  label="Failed workflows · 24h"
                  value={stats.failures}
                  alert={stats.failures > 0}
                />
              </div>
              <div className="card ops-summary">
                <span>
                  <Server />
                  API uptime · {Math.floor(data.api.uptime / 3600)}h{" "}
                  {Math.floor((data.api.uptime % 3600) / 60)}m
                </span>
                <span>Process memory · {data.api.rss} MiB</span>
                <span>
                  <Database />
                  Database query · {data.api.queryMs} ms
                </span>
              </div>
              <Workloads cluster={data.cluster} logs={data.logs} open={open} />
            </div>
          </div>
          <div hidden={!logs}>
            <LogReview
              key={pod?.name || "paste"}
              pod={pod}
              api={api}
              model={org.models.Chat}
            />
          </div>
        </>
      )}
    </section>
  );
}
