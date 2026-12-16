import React, { useEffect, useState } from "react";
import { Activity, RefreshCw, ShieldAlert, CheckCircle2, Clock3, RadioTower, ChevronRight, BrainCircuit, BadgeCheck } from "lucide-react";
import "./security.css";

const severityRank = { critical: 5, high: 4, medium: 3, low: 2, info: 1 };

export function SecurityDashboard({ user, fail, api }) {
  const [dashboard, setDashboard] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [triageBusy, setTriageBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const isAdmin = user.role === "admin";

  async function reload() {
    try {
      const [stats, list] = await Promise.all([
        api("security/dashboard"),
        api("security/incidents" + (filter ? "?status=" + encodeURIComponent(filter) : "")),
      ]);
      setDashboard(stats);
      setIncidents(list);
      if (selected) {
        const fresh = list.find((incident) => Number(incident.id) === Number(selected.id));
        if (fresh) setSelected(fresh);
      }
    } catch (error) {
      fail(error);
    }
  }

  async function openIncident(incident) {
    setSelected(incident);
    setDetail(null);
    try {
      setDetail(await api("security/incidents/" + incident.id));
    } catch (error) {
      fail(error);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]);

  async function syncFeeds() {
    setBusy(true);
    setNotice("");
    try {
      const result = await api("security/ingest", {});
      setNotice(result.skipped ? "A feed sync is already running or no feeds are configured." : "Sync complete: " + result.newEvents + " new events from " + result.recordsRead + " records.");
      await reload();
      if (selected) {
        const fresh = incidents.find((item) => Number(item.id) === Number(selected.id));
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
      const result = await api("security/incidents/" + selected.id + "/triage", {});
      setNotice("AI triage generated. Review the recommendation before approving it.");
      setDetail((current) => current ? {
        ...current,
        incident: { ...current.incident, status: "awaiting_approval", summary: result.summary },
        triage: [
          {
            id: result.id,
            summary: result.summary,
            root_cause: result.root_cause,
            recommendation: result.recommendation,
            confidence: result.confidence,
            evidence: result.evidence,
            status: result.status,
          },
          ...(current.triage || []),
        ],
      } : current);
      await reload();
    } catch (error) {
      fail(error);
    } finally {
      setTriageBusy(false);
    }
  }

  async function decide(triageId, decision) {
    try {
      const result = await api("security/triage/" + triageId + "/decision", { decision });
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

  return (
    <section className="stack security-dashboard">
      <div className="row wrap security-heading page-head">
        <div>
          <h1>Security Operations</h1>
          <p>Correlated DevOps events, incident tracking and human-reviewed AI triage.</p>
        </div>
        <div className="row right">
          {isAdmin && (
            <button onClick={syncFeeds} disabled={busy}>
              <RefreshCw /> {busy ? "Syncing…" : "Sync feeds"}
            </button>
          )}
          <button onClick={reload}><RefreshCw /> Refresh</button>
        </div>
      </div>

      {notice && <div className="security-notice" role="status">{notice}</div>}

      <div className="security-kpis">
        <div className="card">
          <Activity />
          <small>Active incidents</small>
          <strong>{dashboard ? openCount : "…"}</strong>
        </div>
        <div className="card">
          <ShieldAlert />
          <small>High / critical</small>
          <strong>{dashboard ? criticalCount : "…"}</strong>
        </div>
        <div className="card">
          <RadioTower />
          <small>Configured feeds</small>
          <strong>{dashboard ? (dashboard.feeds || []).length : "…"}</strong>
        </div>
        <div className="card">
          <Clock3 />
          <small>Recent events</small>
          <strong>{dashboard ? (dashboard.latest || []).length : "…"}</strong>
        </div>
      </div>

      <div className="card security-feed-health stack">
        <div className="row">
          <h2>Feed health</h2>
          <small className="right">Administrator-configured read-only sources</small>
        </div>
        {(dashboard?.feeds || []).map((feed) => (
          <div className="row wrap security-feed-row" key={feed.source}>
            <strong>{feed.source}</strong>
            <span className={"security-status " + feed.status}>{feed.status}</span>
            <small className="right">
              {feed.last_success ? "Last success " + new Date(feed.last_success).toLocaleString() : "No successful sync yet"}
              {feed.new_events != null ? " · " + feed.new_events + " new" : ""}
            </small>
            {feed.error && <small className="security-error">{feed.error}</small>}
          </div>
        ))}
        {dashboard && !dashboard.feeds?.length && (
          <p className="muted">No feeds configured. Set KUBE_EVENTS_URL and/or ELASTIC_LOGS_URL to private HTTPS read-only endpoints.</p>
        )}
      </div>

      <div className="security-workbench">
        <div className="card stack security-incident-list">
          <div className="row wrap">
            <h2>Incidents</h2>
            <select className="right compact" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter incidents">
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="awaiting_approval">Awaiting approval</option>
              <option value="triaged">Triaged</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>
          {(incidents || []).map((incident) => (
            <button
              key={incident.id}
              className={"security-incident-row " + (Number(selected?.id) === Number(incident.id) ? "selected" : "")}
              onClick={() => openIncident(incident)}
            >
              <span className={"severity-dot " + incident.severity} />
              <span className="security-incident-copy">
                <strong>#{incident.id} · {incident.title}</strong>
                <small>{incident.source} · {incident.occurrence_count} events · {incident.status}</small>
                <small>{incident.summary || "Waiting for triage"}</small>
              </span>
              <ChevronRight />
            </button>
          ))}
          {!incidents.length && (
            <div className="security-empty">
              <CheckCircle2 />
              <strong>No incidents in this view</strong>
              <small>New high-severity events will be grouped into incidents during feed ingestion.</small>
            </div>
          )}
        </div>

        <div className="card stack security-incident-detail">
          {!selected && (
            <div className="security-empty">
              <ShieldAlert />
              <strong>Select an incident</strong>
              <small>Review its evidence, generate AI triage and record an approval decision.</small>
            </div>
          )}
          {selected && detail && (
            <>
              <div className="row wrap">
                <div>
                  <small>Incident #{detail.incident.id}</small>
                  <h2>{detail.incident.title}</h2>
                </div>
                <span className={"security-status " + detail.incident.severity}>{detail.incident.severity}</span>
              </div>
              <p>{detail.incident.summary || "No AI summary generated yet."}</p>
              <div className="security-meta">
                <span>{detail.incident.source}</span>
                <span>{detail.incident.occurrence_count} linked events</span>
                <span>{detail.incident.status}</span>
                <span>Last seen {new Date(detail.incident.last_seen).toLocaleString()}</span>
              </div>
              <div className="row wrap">
                <button className="primary" onClick={triage} disabled={triageBusy || ["resolved", "closed"].includes(detail.incident.status)}>
                  <BrainCircuit /> {triageBusy ? "Analyzing…" : "Generate AI triage"}
                </button>
                {isAdmin && (
                  <div className="row right">
                    <button onClick={() => setStatus("resolved")}>Resolve</button>
                    <button onClick={() => setStatus("open")}>Reopen</button>
                  </div>
                )}
              </div>

              <div className="stack">
                <h3>AI triage and approvals</h3>
                {(detail.triage || []).map((triage) => (
                  <div className="security-triage" key={triage.id}>
                    <div className="row wrap">
                      <strong>Triage #{triage.id}</strong>
                      <span className={"security-status " + triage.status}>{triage.status.replaceAll("_", " ")}</span>
                      <small className="right">Confidence {(Number(triage.confidence || 0) * 100).toFixed(0)}%</small>
                    </div>
                    <h4>Summary</h4>
                    <p>{triage.summary}</p>
                    <h4>Likely cause</h4>
                    <p>{triage.root_cause}</p>
                    <h4>Recommended next steps</h4>
                    <p>{triage.recommendation}</p>
                    <small>Evidence event IDs: {(triage.evidence || []).join(", ") || "No event IDs cited"}</small>
                    {isAdmin && triage.status === "pending_approval" && (
                      <div className="row wrap">
                        <button className="primary" onClick={() => decide(triage.id, "approved")}><BadgeCheck /> Approve recommendation</button>
                        <button onClick={() => decide(triage.id, "rejected")}>Reject</button>
                      </div>
                    )}
                    {triage.status === "approved" && <small className="security-approved">Approved by an administrator. This approval does not execute a remediation.</small>}
                  </div>
                ))}
                {!detail.triage?.length && <small className="muted">No AI triage has been generated for this incident.</small>}
              </div>

              <div className="stack">
                <h3>Evidence timeline</h3>
                {(detail.events || []).map((item) => (
                  <div className="security-event" key={item.id}>
                    <div className="row wrap">
                      <strong>Event #{item.id} · {item.category}</strong>
                      <span className={"security-status " + item.severity}>{item.severity}</span>
                      <small className="right">{item.occurred_at ? new Date(item.occurred_at).toLocaleString() : "Timestamp unavailable"}</small>
                    </div>
                    <p>{item.message}</p>
                    {!!Object.keys(item.resource || {}).length && <small>{JSON.stringify(item.resource)}</small>}
                  </div>
                ))}
              </div>
              <small className="security-safety-note">AI triage is advisory. Approval is recorded for governance only; no production remediation is executed by this workflow.</small>
            </>
          )}
          {selected && !detail && <p className="muted">Loading incident evidence…</p>}
        </div>
      </div>
    </section>
  );
}
