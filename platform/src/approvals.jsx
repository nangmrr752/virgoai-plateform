import React, { useEffect, useState } from "react";
import { ClipboardCheck, RefreshCw } from "lucide-react";

function requests(
  agents,
  { studio, security, remediation, runbooks, executions },
) {
  return [
    ...agents.map((a) => ({
      source: "Agents",
      id: a.id,
      title: a.tool,
      time: a.created_at,
      context: a.agent + " · Requested by " + a.requested_by,
      detail: a.reason + "\n\n" + JSON.stringify(a.arguments, null, 2),
      effect:
        "Approval lets the agent call this tool. Rejection returns a denial to the agent.",
      expires: a.expires_at,
      path: "agents/approvals/" + a.id,
      payload: (ok) => ({ decision: ok ? "approve" : "deny" }),
    })),
    ...studio.map((s) => ({
      source: "Studio",
      id: s.id,
      title: s.title,
      time: s.updated,
      context: s.owner + " · Stage " + (s.stage + 1) + " · " + s.trigger_type,
      detail: s.input,
      paused: !s.enabled,
      effect: s.enabled
        ? "Approval queues this stage for execution."
        : "This workflow is paused. Resume it in Studio to approve.",
      path: "studio-automation/" + s.id,
      payload: (ok) => ({ action: ok ? "approve" : "reject" }),
    })),
    ...executions.map((r) => ({
      source: "Execution",
      id: r.id,
      title: r.environment + " · " + r.title,
      time: r.created_at,
      context: r.email + " · Version " + r.version,
      detail: [
        ...(r.connector
          ? [
              "Required before first and final completion · " +
                r.connector.kind +
                " / " +
                r.connector.name +
                " (read only)",
            ]
          : []),
        ...r.steps.map((step, i) => i + 1 + ". " + step),
        "Rollback\n" + r.rollback,
      ].join("\n\n"),
      effect:
        "Allows the requester to record manual steps. No commands run automatically.",
      path: "executions/" + r.id,
      payload: (ok) => ({ action: ok ? "approve" : "reject" }),
    })),
    ...runbooks.map((b) => ({
      source: "Runbook",
      id: b.id,
      title: b.title,
      time: b.created_at,
      context: "Incident #" + b.incident_id + " · Version " + b.version,
      detail: b.body,
      effect:
        "Approval shares the title and procedure with this workspace, including Chat, agents and Studio knowledge search. Check for sensitive details before publishing.",
      path: "runbooks/review/" + b.id,
      payload: (ok) => ({ decision: ok ? "approved" : "rejected" }),
    })),
    ...remediation.map((t) => ({
      source: "Remediation",
      id: t.id,
      title: t.title,
      time: t.created_at,
      context: "Incident #" + t.incident_id + " · Requested by " + t.email,
      detail: t.plan,
      effect:
        "Authorize manual work. The responder records the outcome in Security. No commands will run.",
      path: "security/incidents/" + t.incident_id + "/decision",
      payload: (ok) => ({ task: t.id, decision: ok ? "approved" : "rejected" }),
    })),
    ...security.map((t) => ({
      source: "Security",
      id: t.id,
      title: t.title,
      time: t.created_at,
      context: "Incident #" + t.incident_id + " · " + t.severity + " severity",
      detail: t.summary + "\n\nRecommendation\n" + t.recommendation,
      effect: "This records a triage decision. No remediation will run.",
      path: "security/triage/" + t.id + "/decision",
      payload: (ok) => ({ decision: ok ? "approved" : "rejected" }),
    })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

export function Approvals({ api, user }) {
  const [items, setItems] = useState([]),
    [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [message, say] = useState("");
  const [past, showPast] = useState(false);
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const [agents, others, recent] = await Promise.all([
        api("agents/approvals"),
        api("approvals"),
        api("approvals/history"),
      ]);
      setItems(requests(agents, others));
      setHistory(recent);
    } catch (e) {
      setItems([]);
      setHistory([]);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  async function decide(e, item) {
    e.preventDefault();
    if (!e.nativeEvent.submitter) return;
    const ok = e.nativeEvent.submitter?.value === "approve";
    const note = e.currentTarget.elements.note.value;
    if (
      busy ||
      !confirm(
        (ok ? "Approve " : "Reject ") +
          item.source +
          " request #" +
          item.id +
          "?",
      )
    )
      return;
    setBusy(true);
    say("");
    setError("");
    try {
      await api(item.path, { ...item.payload(ok), note });
      say(
        item.source +
          " request #" +
          item.id +
          (ok ? " approved." : " rejected."),
      );
      await refresh();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <section className="review-center stack">
      <div className="row wrap">
        <h1>Approval center</h1>
        <button
          className="right"
          disabled={busy}
          onClick={() => {
            say("");
            refresh();
          }}
        >
          <RefreshCw /> Refresh
        </button>
      </div>
      <p>
        {user.role === "admin"
          ? "Review your requests, team MCP calls, security triage, remediation plans and runbooks."
          : user.role === "reviewer" || user.grants?.includes("MCPReview")
            ? "Review your requests and non-admin MCP calls in your workspace."
            : "Review requests you are authorized to decide."}
      </p>
      <div className="row wrap">
        <button aria-pressed={!past} onClick={() => showPast(false)}>
          Pending ({items.length})
        </button>
        <button aria-pressed={past} onClick={() => showPast(true)}>
          My decisions
        </button>
      </div>
      {error && <span role="alert">{error}</span>}
      {message && <span role="status">{message}</span>}
      {busy && <small role="status">Updating approvals…</small>}
      {past ? (
        <>
          <small>
            Your 50 most recent decisions since review history was enabled.
          </small>
          {history.map((h) => (
            <article className="card stack" key={h.source + h.request_id}>
              <strong>
                {h.source} #{h.request_id} ·{" "}
                {h.approved ? "Approved" : "Rejected"}
              </strong>
              <small>
                {h.source === "Security" ? "Incident" : "Run"} #{h.run_id} ·{" "}
                {new Date(h.decided_at).toLocaleString()}
              </small>
              {h.note && <p>{h.note}</p>}
            </article>
          ))}
          {!busy && !error && !history.length && <p>No decisions yet.</p>}
        </>
      ) : (
        <>
          {!busy && !error && !items.length && (
            <div className="card row">
              <ClipboardCheck />
              No requests are waiting for your review.
            </div>
          )}
          {items.map((item) => (
            <details className="card" key={item.source + item.id}>
              <summary>
                <strong>
                  {item.source} #{item.id} · {item.title}
                </strong>
                <div>{item.context}</div>
                <small>
                  {new Date(item.time).toLocaleString()}
                  {item.expires &&
                    " · Expires " + new Date(item.expires).toLocaleString()}
                </small>
              </summary>
              <form className="stack" onSubmit={(e) => decide(e, item)}>
                <pre>{item.detail}</pre>
                <p>{item.effect}</p>
                <label>
                  Private decision note (optional)
                  <textarea
                    rows={2}
                    name="note"
                    maxLength={500}
                    placeholder="Leave out secrets and personal data"
                  />
                </label>
                <div className="row wrap">
                  <button
                    type="submit"
                    value="approve"
                    className="primary"
                    disabled={busy || item.paused}
                  >
                    Approve
                  </button>
                  <button type="submit" value="reject" disabled={busy}>
                    Reject
                  </button>
                </div>
              </form>
            </details>
          ))}
        </>
      )}
    </section>
  );
}
