import React, { useState, useEffect } from "react";
import { RefreshCw, ExternalLink, Sparkles, Activity } from "lucide-react";
import "./monitoring.css";

const fmt = (n) =>
  n == null ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const stamp = (t) =>
  new Date(t * 1000).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });
function summarize(metric) {
  const samples = metric.values?.filter((v) => v !== null) || [];
  return {
    current: metric.values?.at(-1),
    peak: samples.length ? Math.max(...samples) : null,
    avg: samples.length
      ? samples.reduce((a, b) => a + b, 0) / samples.length
      : null,
    count: samples.length,
  };
}
function Trend({ metric }) {
  const { current, peak, avg, count } = summarize(metric);
  const max = Math.max(peak || 0, metric.unit === "%" ? 100 : 0.01);
  const high = metric.unit === "%" && current >= 85;
  const path = metric.values
    ?.map((v, i, all) =>
      v == null
        ? ""
        : (all[i - 1] == null ? "M" : "L") +
          i * 4 +
          "," +
          (54 - (v / max) * 50) +
          "h0.1",
    )
    .join(" ");
  return (
    <div className={"card monitor-chart" + (high ? " high" : "")}>
      <small>{metric.label}</small>
      <div>
        <strong>{fmt(current)}</strong> {metric.unit}
      </div>
      {count ? (
        <>
          <svg
            role="img"
            aria-label={metric.label + " trend, " + count + " samples"}
            viewBox="0 0 241 58"
            preserveAspectRatio="none"
          >
            <path
              d="M0 4H241 M0 29H241 M0 54H241"
              stroke="var(--line)"
              strokeDasharray="3 3"
            />
            <path
              d={path}
              stroke="currentColor"
              fill="none"
              strokeLinecap="round"
              strokeWidth="2.4"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <small>
            Avg&nbsp;{fmt(avg)}{" "}
            <span className="monitor-peak">Peak&nbsp;{fmt(peak)}</span>
            {count < 61 ? " · " + count + "/61" : ""}
          </small>
        </>
      ) : (
        <p>{metric.values ? "No samples" : "Query unavailable"}</p>
      )}
    </div>
  );
}
function summary(data, source) {
  const alerts = data.alerts;
  return [
    source +
      " · " +
      new Date(data.start * 1000).toISOString() +
      " – " +
      new Date(data.end * 1000).toISOString(),
    ...data.series.map((m) => {
      const { current, peak, avg, count } = summarize(m);
      return (
        m.label +
        " (" +
        m.unit +
        "): current " +
        fmt(current) +
        ", average " +
        fmt(avg) +
        ", peak " +
        fmt(peak) +
        ", samples " +
        count +
        "/61"
      );
    }),
    alerts
      ? alerts.firing +
        " firing, " +
        (alerts.total - alerts.firing) +
        " pending. Up to 20 alerts included."
      : "Alert data unavailable",
    ...(alerts?.items || [])
      .slice(0, 20)
      .map((a) => [a.state, a.name, a.severity, a.instance, a.since].join(" ")),
  ]
    .join("\n")
    .slice(0, 16000);
}
function Investigation({ api, model, initial }) {
  const [text, edit] = useState(initial),
    [result, set] = useState(null),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  async function analyze() {
    lock(true);
    warn("");
    set(null);
    try {
      set(await api("operations/analyze", { text, context: "monitoring" }));
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="card stack">
      <h2>Investigate with AI</h2>
      <label>
        Review the snapshot before sharing
        <textarea
          rows={8}
          maxLength={16000}
          value={text}
          disabled={busy}
          onChange={(e) => {
            edit(e.target.value);
            set(null);
          }}
        />
      </label>
      <small>
        Remove sensitive details. Only this excerpt goes to {model}. The model
        cannot run actions.
      </small>
      <button
        disabled={busy || !text.trim()}
        className="primary"
        onClick={analyze}
      >
        <Sparkles />
        {busy ? "Analyzing…" : "Analyze snapshot"}
      </button>
      {error && <span role="alert">{error}</span>}
      {result && <pre>{result.answer}</pre>}
    </div>
  );
}
function AlertIncident({ api, source, alert, openIncident }) {
  const [incident, link] = useState(alert.incident),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  if (incident)
    return (
      <button onClick={() => openIncident(incident.id)}>
        Incident #{incident.id} · {incident.status.replaceAll("_", " ")}
      </button>
    );
  if (alert.state !== "firing" || !Number.isFinite(Date.parse(alert.since)))
    return null;
  async function create() {
    const notify = ["critical", "high"].includes(alert.incidentSeverity)
      ? " Configured incident notifications may be sent."
      : "";
    if (
      !confirm(
        "Create a " +
          alert.incidentSeverity +
          " severity incident for " +
          alert.name +
          " in Security? This records the connection, instance, severity and start time." +
          notify,
      )
    )
      return;
    lock(true);
    warn("");
    try {
      link(
        await api(
          "operations/prometheus/incident?connection=" +
            encodeURIComponent(source),
          { key: alert.key },
        ),
      );
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <button onClick={create} disabled={busy}>
        {busy ? "Verifying…" : "Create incident"}
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
function Snapshot({ api, source, hours, model, openIncident }) {
  const [data, set] = useState(null),
    [error, warn] = useState(""),
    [review, show] = useState(false);
  useEffect(() => {
    api(
      "operations/prometheus?connection=" +
        encodeURIComponent(source) +
        "&hours=" +
        hours,
    )
      .then(set)
      .catch((e) => warn(e.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Reading metrics…</p>;
  const { alerts, series } = data;
  const pressure = series.filter(
    (m) => m.unit === "%" && summarize(m).avg >= 85,
  );
  return (
    <>
      <div className="monitor-summary">
        <small>
          {stamp(data.start)} – {stamp(data.end)}
        </small>
        <strong className={alerts?.firing ? "ops-warn" : ""}>
          {alerts
            ? alerts.firing +
              " firing · " +
              (alerts.total - alerts.firing) +
              " pending"
            : "Alerts unavailable"}
        </strong>
      </div>
      <div className="monitor-charts">
        {series.map((m) => (
          <Trend key={m.label} metric={m} />
        ))}
      </div>
      {pressure.length > 0 && (
        <div className="card stack">
          <strong>Capacity review</strong>
          {pressure.map((m) => (
            <p key={m.label}>
              {m.label} averaged {fmt(summarize(m).avg)}% across available
              samples.{" "}
              {m.label === "CPU busy"
                ? "Check per-node saturation and workload requests before adding cores."
                : m.label === "Memory used"
                  ? "Review working sets and eviction events before increasing memory."
                  : "Identify the affected mount and check growth and retention before expanding storage."}
            </p>
          ))}
        </div>
      )}
      <section className="card stack">
        <div className="row wrap">
          <h2>Active alerts</h2>
          <button
            className="right"
            aria-expanded={review}
            onClick={() => show(!review)}
          >
            <Sparkles />
            {review ? "Close review" : "Investigate with AI"}
          </button>
        </div>
        {review && (
          <Investigation
            api={api}
            model={model}
            initial={summary(data, source)}
          />
        )}
        {!alerts ? (
          <p>Check access to Prometheus alerts.</p>
        ) : !alerts.total ? (
          <p>No pending or firing alerts.</p>
        ) : (
          <>
            {alerts.total > 50 && (
              <small>Showing 50 of {alerts.total} alerts</small>
            )}
            {alerts.items.map((a, i) => (
              <div key={i} className="monitor-alert">
                <b className={a.state === "firing" ? "ops-warn" : ""}>
                  {a.state}
                </b>
                <div>
                  <strong>{a.name}</strong>
                  <small>{a.instance}</small>
                </div>
                <small>
                  {a.severity}{" "}
                  {a.since && " · since " + new Date(a.since).toLocaleString()}
                </small>
                {openIncident && (
                  <AlertIncident
                    api={api}
                    source={source}
                    alert={a}
                    openIncident={openIncident}
                  />
                )}
              </div>
            ))}
          </>
        )}
      </section>
    </>
  );
}
function Dashboards({ source, api }) {
  const [list, set] = useState(null),
    [error, warn] = useState(""),
    [query, filter] = useState("");
  useEffect(() => {
    api("operations/grafana?connection=" + encodeURIComponent(source))
      .then(set)
      .catch((e) => warn(e.message));
  }, []);
  const visible = list?.filter((d) =>
    d.title.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="card stack">
      <h2>Grafana dashboards</h2>
      {error ? (
        <span role="alert">{error}</span>
      ) : !list ? (
        <small>Loading dashboards…</small>
      ) : (
        <>
          <input
            aria-label="Find dashboard"
            placeholder="Find a dashboard"
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
          <small>
            Showing {visible.length} of {list.length} loaded · Up to 100
            dashboards · Opens in Grafana
          </small>
          {visible.map((d) => (
            <a
              className="row"
              key={d.href}
              href={d.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {d.title}
              <ExternalLink size={16} />
            </a>
          ))}
        </>
      )}
    </section>
  );
}
export function Monitoring({ api, list, model, openIncident }) {
  const names = (kind) =>
    list.filter((c) => c.kind === kind).map((c) => c.name);
  const sources = names("prometheus"),
    dashboards = names("grafana");
  const [source, choose] = useState(sources[0]),
    [dashboard, pick] = useState(dashboards[0]),
    [hours, range] = useState(1),
    [version, refresh] = useState(0);
  if (!source && !dashboard)
    return (
      <section className="card stack">
        <h2>
          <Activity /> Connect monitoring
        </h2>
        <p>
          In Admin → Infrastructure, add a Prometheus or Grafana connection for
          this workspace. Use a dedicated read-only service token.
        </p>
      </section>
    );
  return (
    <section className="stack monitor">
      <div className="ops-controls">
        {source && (
          <>
            <label>
              Prometheus
              <select value={source} onChange={(e) => choose(e.target.value)}>
                {sources.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <div className="row">
              {[1, 6, 24].map((n) => (
                <button
                  key={n}
                  aria-pressed={n === hours}
                  onClick={() => range(n)}
                >
                  {n}h
                </button>
              ))}
            </div>
          </>
        )}
        <button onClick={() => refresh((v) => v + 1)}>
          <RefreshCw />
          Refresh
        </button>
      </div>
      {source && (
        <Snapshot
          openIncident={openIncident}
          key={JSON.stringify([source, hours, version])}
          source={source}
          api={api}
          hours={hours}
          model={model}
        />
      )}
      {dashboard && (
        <>
          <label>
            Grafana
            <select value={dashboard} onChange={(e) => pick(e.target.value)}>
              {dashboards.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <Dashboards
            key={dashboard + ":" + version}
            source={dashboard}
            api={api}
          />
        </>
      )}
    </section>
  );
}
