import {
  Response as IncidentResponse,
  deadline,
} from "./incident-response.jsx";
import React, { useEffect, useState } from "react";
import {
  Activity,
  RefreshCw,
  DownloadCloud,
  ShieldAlert,
  CheckCircle2,
  Clock3,
  RadioTower,
  BrainCircuit,
  BadgeCheck,
  Search,
  Sparkles,
  MessageSquare,
  ArrowLeft,
  X,
} from "lucide-react";
import "./security.css";
import "./security-console.css";

const severityRank = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };

const statuses = [
  ["", "All"],
  ["open", "Open"],
  ["awaiting_approval", "Awaiting"],
  ["triaged", "Triaged"],
  ["resolved", "Resolved"],
  ["closed", "Closed"],
];
const label = (value) => String(value || "").replaceAll("_", " ");
function ago(value) {
  if (!value) return "";
  const minutes = Math.round((Date.now() - new Date(value)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.round(minutes / 60) + "h ago";
  return Math.round(minutes / 1440) + "d ago";
}

export function SecurityDashboard({
  user,
  fail,
  api,
  assistant,
  initialIncident,
}) {
  const [mine, showMine] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("triage");
  // Phones show one pane at a time: the assistant or the incident list.
  const [pane, setPane] = useState("assistant");
  const [dashboard, setDashboard] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [triageBusy, setTriageBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const isAdmin = user.role === "admin";

  // Load an incident into the assistant's composer, with its evidence
  // attached to the next questions.
  function askAbout(incident) {
    dispatchEvent(
      new CustomEvent("virgo:ask", {
        detail: {
          incident: { id: incident.id, title: incident.title },
          text:
            "Investigate incident #" +
            incident.id +
            ": what happened, how serious is it, and what should we do first?",
        },
      }),
    );
    setPane("assistant");
    if (matchMedia("(max-width: 1280px)").matches) closeIncident();
  }
  function closeIncident() {
    currentId.current = null;
    setSelected(null);
    setDetail(null);
  }

  async function reload() {
    try {
      const [stats, list] = await Promise.all([
        api("security/dashboard"),
        api(
          "security/incidents" +
            (filter ? "?status=" + encodeURIComponent(filter) : ""),
        ),
      ]);
      setDashboard(stats);
      setIncidents(list);
      if (selected && selected.id === currentId.current) {
        const fresh = list.find(
          (incident) => Number(incident.id) === Number(selected.id),
        );
        if (fresh) setSelected(fresh);
      }
    } catch (error) {
      fail(error);
    }
  }

  const currentId = React.useRef(null);
  async function refreshDetail(id) {
    const updated = await api("security/incidents/" + id);
    if (String(currentId.current) === String(id)) setDetail(updated);
    await reload();
  }
  async function openIncident(incident) {
    currentId.current = incident.id;
    setSelected(incident);
    setDetail(null);
    try {
      const next = await api("security/incidents/" + incident.id);
      if (currentId.current !== incident.id) return;
      setDetail(next);
      setSelected(next.incident);
      // On phones the detail replaces the list: start it at the top.
      if (matchMedia("(max-width: 860px)").matches)
        (document.querySelector("main") || document.scrollingElement).scrollTo(
          0,
          0,
        );
    } catch (error) {
      fail(error);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]);

  useEffect(() => {
    if (initialIncident) {
      setPane("queue");
      setTab("evidence");
      openIncident({ id: initialIncident });
    }
  }, [initialIncident]);

  async function syncFeeds() {
    setBusy(true);
    setNotice("");
    try {
      const result = await api("security/ingest", {});
      setNotice(
        result.skipped
          ? "A feed sync is already running or no feeds are configured."
          : "Sync complete: " +
              result.newEvents +
              " new events from " +
              result.recordsRead +
              " records.",
      );
      await reload();
      if (selected) {
        const fresh = incidents.find(
          (item) => Number(item.id) === Number(selected.id),
        );
        if (fresh) await openIncident(fresh);
      }
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  async function triage() {
    if (!selected) return;
    setTriageBusy(true);
    setNotice("");
    try {
      await api(
        "security/incidents/" + selected.id + "/triage",
        localStorage["model:Security"]
          ? { model: localStorage["model:Security"] }
          : {},
      );
      setNotice(
        "AI triage generated. Review the recommendation before approving it.",
      );
      await refreshDetail(selected.id);
    } catch (error) {
      fail(error);
    } finally {
      setTriageBusy(false);
    }
  }

  async function decide(triageId, decision) {
    try {
      const result = await api("security/triage/" + triageId + "/decision", {
        decision,
      });
      setNotice(
        decision === "approved"
          ? "Recommendation approved. No remediation was executed."
          : "Recommendation rejected. No remediation was executed.",
      );
      if (detail) await openIncident(detail.incident);
      await reload();
    } catch (error) {
      fail(error);
    }
  }

  async function setStatus(status) {
    if (!selected) return;
    try {
      await api("security/incidents/" + selected.id + "/status", { status });
      setNotice("Incident status updated to " + status + ".");
      await reload();
      const updated = { ...selected, status };
      await openIncident(updated);
    } catch (error) {
      fail(error);
    }
  }

  const openCount = (dashboard?.statuses || [])
    .filter((item) => !["resolved", "closed"].includes(item.status))
    .reduce((sum, item) => sum + item.total, 0);
  const criticalCount = (dashboard?.severity || [])
    .filter((item) => ["critical", "high"].includes(item.severity))
    .reduce((sum, item) => sum + item.total, 0);

  const shown = incidents.filter(
    (incident) =>
      (!mine || incident.assigned_to === user.id) &&
      (
        incident.title +
        " " +
        incident.source +
        " #" +
        incident.id +
        " " +
        (incident.owner || "")
      )
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const feeds = dashboard?.feeds || [];

  return (
    <section
      className={
        "security-console sc-chat" +
        (selected ? " has-detail" : "") +
        " show-" +
        pane
      }
    >
      <div className="page-head sc-head">
        <div className="sc-title">
          <h1>Security Operations</h1>
          <div className="sc-stats" aria-label="Summary">
            <span>
              <Activity /> <strong>{dashboard ? openCount : "…"}</strong> active
            </span>
            <span className={criticalCount ? "hot" : ""}>
              <ShieldAlert /> <strong>{dashboard ? criticalCount : "…"}</strong>{" "}
              high or critical
            </span>
            <span>
              <Clock3 />{" "}
              <strong>
                {dashboard ? (dashboard.latest || []).length : "…"}
              </strong>{" "}
              recent events
            </span>
          </div>
        </div>
        <div className="sc-feeds" aria-label="Feed health">
          <RadioTower />
          {feeds.map((feed) => (
            <span
              key={feed.source}
              className={"sc-feed " + feed.status}
              title={
                (feed.last_success
                  ? "Last success " +
                    new Date(feed.last_success).toLocaleString()
                  : "No successful sync yet") +
                (feed.new_events != null
                  ? " · " + feed.new_events + " new"
                  : "") +
                (feed.error ? " · " + feed.error : "")
              }
            >
              <i /> {feed.source}
            </span>
          ))}
          {dashboard && !feeds.length && (
            <span
              className="sc-feed none"
              title="Set KUBE_EVENTS_URL and/or ELASTIC_LOGS_URL to private HTTPS read-only endpoints."
            >
              <i /> No feeds configured
            </span>
          )}
        </div>
        <div className="row sc-actions">
          {isAdmin && (
            <button
              onClick={syncFeeds}
              disabled={busy || (dashboard && !feeds.length)}
              title={
                dashboard && !feeds.length
                  ? "No feeds are configured to sync"
                  : "Pull new events from the configured feeds"
              }
              aria-busy={busy || undefined}
              aria-label="Sync feeds"
            >
              <DownloadCloud />{" "}
              <span className="sc-label">
                {busy ? "Syncing…" : "Sync feeds"}
              </span>
            </button>
          )}
          <button
            onClick={() =>
              selected ? refreshDetail(selected.id).catch(fail) : reload()
            }
            aria-label="Refresh"
            title="Refresh"
          >
            <RefreshCw />
          </button>
        </div>
      </div>

      {notice && (
        <div className="security-notice" role="status">
          {notice}
          <button aria-label="Dismiss" onClick={() => setNotice("")}>
            <X />
          </button>
        </div>
      )}

      <div className="sc-switch" role="tablist" aria-label="Security view">
        {[
          ["assistant", "Assistant"],
          ["queue", "Incidents"],
        ].map(([value, name]) => (
          <button
            key={value}
            role="tab"
            aria-selected={pane === value}
            onClick={() => setPane(value)}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="sc-body">
        <div className="sc-pane sc-queue">
          <label className="sc-search">
            <Search />
            <input
              type="search"
              placeholder="Search incidents"
              aria-label="Search incidents"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div
            className="sc-chips"
            role="group"
            aria-label="Filter incidents by status"
          >
            <button aria-pressed={mine} onClick={() => showMine(!mine)}>
              Mine
            </button>
            {statuses.map(([value, name]) => (
              <button
                key={value || "all"}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="sc-list">
            {[
              ...statuses.slice(1),
              ...[...new Set(shown.map((i) => i.status))]
                .filter((v) => !statuses.some(([k]) => k === v))
                .map((v) => [v, label(v)]),
            ]
              .map(([value, name]) => [
                value,
                name,
                shown.filter((i) => i.status === value),
              ])
              .filter(([, , rows]) => rows.length)
              .map(([value, name, rows]) => (
                <details className="sc-group" key={value} open>
                  <summary>
                    <span className={"sc-dot " + value} aria-hidden="true" />
                    {name}
                    <small>{rows.length}</small>
                  </summary>
                  {rows.map((incident) => (
                    <button
                      key={incident.id}
                      data-severity={incident.severity}
                      className={
                        "sc-incident sc-row" +
                        (Number(selected?.id) === Number(incident.id)
                          ? " selected"
                          : "")
                      }
                      aria-current={
                        Number(selected?.id) === Number(incident.id) ||
                        undefined
                      }
                      title={incident.title}
                      onClick={() => {
                        setTab("response");
                        openIncident(incident);
                      }}
                    >
                      <span
                        className={"sc-bars " + incident.severity}
                        role="img"
                        aria-label={incident.severity + " severity"}
                      >
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                      <code className="sc-id">#{incident.id}</code>
                      <span className="sc-row-title">{incident.title}</span>
                      <span className="sc-tag">{incident.source}</span>
                      <small className="sc-time">
                        {ago(incident.last_seen)}
                      </small>
                      {(incident.priority ||
                        incident.owner ||
                        incident.due_at) && (
                        <small className="response-owner">
                          {[
                            incident.priority && "P" + incident.priority,
                            incident.owner,
                            incident.due_at && deadline(incident),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      )}
                    </button>
                  ))}
                </details>
              ))}
            {!shown.length && (
              <div className="security-empty">
                <CheckCircle2 />
                <strong>
                  {incidents.length
                    ? "No matching incidents"
                    : "No incidents in this view"}
                </strong>
                <small>
                  {incidents.length
                    ? "Try another search or status."
                    : feeds.length
                      ? "New high-severity events will be grouped into incidents during feed ingestion."
                      : "Configure a read-only feed (KUBE_EVENTS_URL or ELASTIC_LOGS_URL) to start ingesting events."}
                </small>
              </div>
            )}
          </div>
        </div>

        {assistant && (
          <div
            className="sc-pane sc-assistant"
            role="region"
            aria-label="Ask Virgo Security"
          >
            {assistant}
          </div>
        )}

        <div className="sc-pane sc-detail" hidden={!selected}>
          {selected && !detail && (
            <p className="muted sc-loading">Loading incident evidence…</p>
          )}
          {selected && detail && (
            <>
              <div className="sc-detail-head">
                <div className="row sc-detail-bar">
                  <button
                    className="sc-back"
                    onClick={closeIncident}
                    aria-label="Close incident"
                    title="Close incident"
                  >
                    <ArrowLeft />
                    <span>Incidents</span>
                  </button>
                  <button
                    className="right sc-close"
                    onClick={closeIncident}
                    aria-label="Close incident"
                    title="Close"
                  >
                    <X />
                  </button>
                </div>
                <small className="sc-eyebrow">
                  <code>#{detail.incident.id}</code> ·{" "}
                  {ago(detail.incident.last_seen)}
                </small>
                <h2>{detail.incident.title}</h2>
                {tab !== "response" && (
                  <dl className="sc-props">
                    <dt>Status</dt>
                    <dd>
                      <span
                        className={"sc-dot " + detail.incident.status}
                        aria-hidden="true"
                      />{" "}
                      {label(detail.incident.status)}
                    </dd>
                    <dt>Severity</dt>
                    <dd>
                      <span
                        className={"sc-bars " + detail.incident.severity}
                        aria-hidden="true"
                      >
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>{" "}
                      <span className="sc-sev-text">
                        {detail.incident.severity}
                      </span>
                    </dd>
                    <dt>Source</dt>
                    <dd>{detail.incident.source}</dd>
                    <dt>Occurrences</dt>
                    <dd>{detail.incident.occurrence_count}</dd>
                    <dt>Last seen</dt>
                    <dd>
                      {new Date(detail.incident.last_seen).toLocaleString()}
                    </dd>
                  </dl>
                )}
                {tab !== "response" && (
                  <div className="row wrap sc-detail-actions">
                    <button
                      className="primary"
                      onClick={triage}
                      disabled={
                        triageBusy ||
                        ["resolved", "closed"].includes(detail.incident.status)
                      }
                      aria-busy={triageBusy || undefined}
                    >
                      <BrainCircuit />{" "}
                      {triageBusy ? "Analyzing…" : "Generate AI triage"}
                    </button>
                    {assistant && (
                      <button onClick={() => askAbout(detail.incident)}>
                        <MessageSquare /> Ask Virgo
                      </button>
                    )}
                  </div>
                )}
                {isAdmin &&
                  ["resolved", "closed"].includes(detail.incident.status) && (
                    <button onClick={() => setStatus("open")}>
                      Reopen incident
                    </button>
                  )}
                <nav className="tabs" aria-label="Incident views">
                  <button
                    aria-pressed={tab === "response"}
                    onClick={() => setTab("response")}
                  >
                    Response
                  </button>
                  <button
                    aria-pressed={tab === "triage"}
                    onClick={() => setTab("triage")}
                  >
                    Triage ({detail.triage?.length || 0})
                  </button>
                  <button
                    aria-pressed={tab === "evidence"}
                    onClick={() => setTab("evidence")}
                  >
                    Evidence ({detail.events?.length || 0})
                  </button>
                </nav>
              </div>

              {tab === "response" && (
                <IncidentResponse
                  key={detail.incident.id}
                  user={user}
                  detail={detail}
                  api={api}
                  refresh={refreshDetail}
                  openIncident={openIncident}
                />
              )}
              {tab === "triage" && (
                <div className="stack sc-tab">
                  <p className="sc-summary">
                    {detail.incident.summary || "No AI summary generated yet."}
                  </p>
                  {(detail.triage || []).map((triage) => {
                    const confidence = Math.round(
                      Number(triage.confidence || 0) * 100,
                    );
                    return (
                      <article className="security-triage" key={triage.id}>
                        <div className="row wrap">
                          <strong>
                            <Sparkles /> Triage #{triage.id}
                          </strong>
                          <span className={"security-status " + triage.status}>
                            {label(triage.status)}
                          </span>
                          <span
                            className="sc-confidence right"
                            title={"Confidence " + confidence + "%"}
                          >
                            <meter
                              min="0"
                              max="100"
                              value={confidence}
                              aria-label="Confidence"
                            />{" "}
                            {confidence}%
                          </span>
                        </div>
                        <h4>Summary</h4>
                        <p>{triage.summary}</p>
                        <h4>Likely cause</h4>
                        <p>{triage.root_cause}</p>
                        <h4>Recommended next steps</h4>
                        <p>{triage.recommendation}</p>
                        <small>
                          Evidence event IDs:{" "}
                          {(triage.evidence || []).join(", ") ||
                            "No event IDs cited"}
                        </small>
                        {triage.independent &&
                          triage.status === "pending_approval" && (
                            <small>Waiting for another administrator.</small>
                          )}
                        {isAdmin &&
                          !triage.independent &&
                          triage.status === "pending_approval" && (
                            <div className="row wrap">
                              <button
                                className="primary"
                                onClick={() => decide(triage.id, "approved")}
                              >
                                <BadgeCheck /> Approve recommendation
                              </button>
                              <button
                                onClick={() => decide(triage.id, "rejected")}
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        {triage.status === "approved" && (
                          <small className="security-approved">
                            Approved by an administrator. This approval does not
                            execute a remediation.
                          </small>
                        )}
                      </article>
                    );
                  })}
                  {!detail.triage?.length && (
                    <small className="muted">
                      No AI triage has been generated for this incident.
                    </small>
                  )}
                </div>
              )}

              {tab === "evidence" && (
                <ol className="sc-timeline sc-tab">
                  {(detail.events || []).map((item) => (
                    <li key={item.id} data-severity={item.severity}>
                      <div className="row wrap">
                        <strong>
                          Event #{item.id} · {item.category}
                        </strong>
                        <span className={"sev " + item.severity}>
                          {item.severity}
                        </span>
                        <small className="right">
                          {item.occurred_at
                            ? new Date(item.occurred_at).toLocaleString()
                            : "Timestamp unavailable"}
                        </small>
                      </div>
                      <p>{item.message}</p>
                      {!!Object.keys(item.resource || {}).length && (
                        <code>{JSON.stringify(item.resource)}</code>
                      )}
                    </li>
                  ))}
                  {!detail.events?.length && (
                    <small className="muted">No linked events.</small>
                  )}
                </ol>
              )}
              <small className="security-safety-note">
                AI triage is advisory. Approval is recorded for governance only;
                no production remediation is executed by this workflow.
              </small>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
