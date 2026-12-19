import React, { useState, useEffect } from "react";
import { RefreshCw, ExternalLink, Sparkles, Activity, Copy, BellRing } from "lucide-react";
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
function AlertmanagerCard({ api }) {
  const [status, setStatus] = useState(null),
    [token, setToken] = useState(""),
    [busy, lock] = useState(false),
    [copied, setCopied] = useState(""),
    [error, warn] = useState("");
  async function load() {
    try {
      setStatus(await api("operations/alertmanager"));
    } catch (e) {
      warn(e.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function act(action) {
    const prompts = {
      rotate:
        "Rotate the Alertmanager webhook token? The current token stops working immediately; update alertmanager.yml with the new one.",
      revoke:
        "Revoke the Alertmanager webhook token? Alertmanager deliveries will be rejected until a new token is generated.",
    };
    if (prompts[action] && !confirm(prompts[action])) return;
    lock(true);
    warn("");
    try {
      const result = await api("operations/alertmanager", { action });
      setToken(result.token || "");
      await load();
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  function copy(label, text) {
    navigator.clipboard?.writeText(text);
    setCopied(label);
  }
  if (!status && !error) return null;
  const snippet = status
    ? [
        "receivers:",
        "  - name: virgo",
        "    webhook_configs:",
        "      - url: " + status.endpoint,
        "        send_resolved: true",
        "        http_config:",
        "          authorization:",
        "            type: Bearer",
        "            credentials: <paste token here>",
      ].join("\n")
    : "";
  return (
    <section className="card stack monitor-webhook">
      <div className="row wrap">
        <h2>
          <BellRing /> Alertmanager webhook
        </h2>
        {status && (
          <small className="right">
            {status.configured
              ? "Configured" +
                (status.last_used_at
                  ? " · last delivery " +
                    new Date(status.last_used_at).toLocaleString()
                  : " · no deliveries yet")
              : "Not configured"}
          </small>
        )}
      </div>
      <p>
        Firing alerts create Security incidents automatically — no need to open
        this dashboard. Repeat deliveries update the open incident instead of
        duplicating it, and a resolved alert auto-resolves its incident while
        it is still unassigned.
      </p>
      {error && <span role="alert">{error}</span>}
      {token && (
        <div className="monitor-token">
          <strong>Copy this token now. It is shown once.</strong>
          <pre>{token}</pre>
          <div className="row wrap">
            <button onClick={() => copy("token", token)}>
              <Copy /> {copied === "token" ? "Copied" : "Copy token"}
            </button>
            <button onClick={() => setToken("")}>Dismiss</button>
          </div>
        </div>
      )}
      {status?.admin && (
        <div className="row wrap">
          {!status.configured ? (
            <button
              className="primary"
              disabled={busy}
              onClick={() => act("generate")}
            >
              Generate token
            </button>
          ) : (
            <>
              <button disabled={busy} onClick={() => act("rotate")}>
                Rotate token
              </button>
              <button disabled={busy} onClick={() => act("revoke")}>
                Revoke token
              </button>
            </>
          )}
        </div>
      )}
      {status && !status.admin && (
        <small>
          A workspace administrator manages the webhook token.
        </small>
      )}
      {status && (
        <details>
          <summary>alertmanager.yml receiver</summary>
          <pre>{snippet}</pre>
          <button onClick={() => copy("snippet", snippet)}>
            <Copy /> {copied === "snippet" ? "Copied" : "Copy snippet"}
          </button>
        </details>
      )}
    </section>
  );
}

function NotificationsCard({ api }) {
  const [status, setStatus] = useState(null),
    [form, setForm] = useState({}),
    [busy, lock] = useState(false),
    [note, setNote] = useState(""),
    [error, warn] = useState("");
  async function load() {
    try {
      const next = await api("operations/notifications");
      setStatus(next);
      setForm({
        telegram_chat_id: next.telegram.chat_id,
        email_to: next.email.to,
        notify_created: next.notify_created,
        notify_resolved: next.notify_resolved,
        escalation_enabled: next.escalation?.enabled || false,
        escalation_timeout_minutes: next.escalation?.timeoutMinutes || 15,
        escalation_max: next.escalation?.max || 5,
      });
    } catch (e) {
      warn(e.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const set = (name) => (e) =>
    setForm({ ...form, [name]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  async function save() {
    lock(true);
    warn("");
    setNote("");
    try {
      const result = await api("operations/notifications", form);
      setNote(
        result.channels.length
          ? "Saved. Active channels: " + result.channels.join(", ") + "."
          : "Saved. No channels configured yet.",
      );
      await load();
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  async function remove(channel) {
    const clears = {
      telegram: { clear_telegram_bot_token: true, telegram_chat_id: "" },
      webhook: { clear_webhook_url: true, clear_webhook_signing_secret: true },
      email: { email_to: "" },
    }[channel];
    lock(true);
    warn("");
    try {
      await api("operations/notifications", { ...form, ...clears });
      setNote("Removed " + channel + " notifications.");
      await load();
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  async function test(channel) {
    lock(true);
    warn("");
    setNote("");
    try {
      const result = await api("operations/notifications/test", { channel });
      setNote("Test sent via " + channel + " (" + result.result + ").");
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  if (!status && !error) return null;
  const channel = (name, label, configured) => (
    <div className="row wrap">
      <strong>{label}</strong>
      <small>{configured ? "Configured" : "Not configured"}</small>
      {status?.admin && (
        <>
          <button disabled={busy || !configured} onClick={() => test(name)}>
            Send test
          </button>
          <button disabled={busy || !configured} onClick={() => remove(name)}>
            Remove
          </button>
        </>
      )}
    </div>
  );
  return (
    <section className="card stack monitor-webhook">
      <h2>
        <BellRing /> Incident notifications
      </h2>
      <p>
        When Alertmanager creates an incident in this workspace, notify your
        team right away — Telegram, a webhook (Slack, Discord, Teams or your
        own receiver), or email. Repeat deliveries do not re-notify.
      </p>
      {error && <span role="alert">{error}</span>}
      {note && <small>{note}</small>}
      {status && !status.encryption && (
        <small>
          Set SETTINGS_KEY on the server before saving bot tokens or webhook
          URLs; they are stored encrypted and never shown again.
        </small>
      )}
      {status && (
        <>
          {channel("telegram", "Telegram", status.telegram.configured)}
          {channel("webhook", "Webhook", status.webhook.configured)}
          {channel("email", "Email", status.email.configured)}
          {!status.email.smtp && (
            <small>
              Email needs the deployment SMTP setting (Admin → Notifications);
              recipients below are used once it is configured.
            </small>
          )}
        </>
      )}
      {status?.admin ? (
        <>
          <div className="monitor-notify-grid">
            <label>
              Telegram bot token
              <input
                type="password"
                autoComplete="off"
                placeholder={status.telegram.configured ? "Saved — leave blank to keep" : "From @BotFather"}
                value={form.telegram_bot_token || ""}
                onChange={set("telegram_bot_token")}
              />
            </label>
            <label>
              Telegram chat ID
              <input
                placeholder="-1001234567890 or @channel"
                value={form.telegram_chat_id || ""}
                onChange={set("telegram_chat_id")}
              />
            </label>
            <label>
              Webhook URL
              <input
                type="password"
                autoComplete="off"
                placeholder={status.webhook.configured ? "Saved — leave blank to keep" : "https://hooks.slack.com/…"}
                value={form.webhook_url || ""}
                onChange={set("webhook_url")}
              />
            </label>
            <label>
              Webhook signing secret (optional)
              <input
                type="password"
                autoComplete="off"
                placeholder={status.webhook.signing ? "Saved — leave blank to keep" : "HMAC-SHA256 header"}
                value={form.webhook_signing_secret || ""}
                onChange={set("webhook_signing_secret")}
              />
            </label>
            <label>
              Email recipients
              <input
                placeholder="oncall@example.org, secops@example.org"
                value={form.email_to || ""}
                onChange={set("email_to")}
              />
            </label>
          </div>
          <div className="row wrap">
            <label>
              <input type="checkbox" checked={form.notify_created !== false} onChange={set("notify_created")} />{" "}
              Notify on new incident
            </label>
            <label>
              <input type="checkbox" checked={form.notify_resolved !== false} onChange={set("notify_resolved")} />{" "}
              Notify on auto-resolve
            </label>
            <button className="primary" disabled={busy} onClick={save}>
              Save notifications
            </button>
          </div>
          <h3>On-call escalation</h3>
          <p>
            If an incident stays unacknowledged and unassigned, re-notify the
            channels above every ack timeout, up to the cap. Acknowledging or
            assigning the incident in Security stops escalation.
          </p>
          <div className="row wrap">
            <label>
              <input type="checkbox" checked={!!form.escalation_enabled} onChange={set("escalation_enabled")} />{" "}
              Escalate unacknowledged incidents
            </label>
            <label>
              Ack timeout (minutes)
              <input type="number" min="1" max="1440" value={form.escalation_timeout_minutes ?? 15} onChange={set("escalation_timeout_minutes")} />
            </label>
            <label>
              Max escalations
              <input type="number" min="1" max="20" value={form.escalation_max ?? 5} onChange={set("escalation_max")} />
            </label>
          </div>
          <small>
            Bot tokens and webhook URLs are encrypted at rest and never
            displayed again; leave them blank to keep the saved value.
          </small>
        </>
      ) : (
        status && (
          <small>
            A workspace administrator manages notification channels.
            {status.escalation?.enabled &&
              ` On-call escalation is on: every ${status.escalation.timeoutMinutes} min, up to ${status.escalation.max} times.`}
          </small>
        )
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
      <section className="stack monitor">
        <section className="card stack">
          <h2>
            <Activity /> Connect monitoring
          </h2>
          <p>
            In Admin → Infrastructure, add a Prometheus or Grafana connection
            for this workspace. Use a dedicated read-only service token.
          </p>
        </section>
        <AlertmanagerCard api={api} />
        <NotificationsCard api={api} />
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
      <AlertmanagerCard api={api} />
      <NotificationsCard api={api} />
    </section>
  );
}
