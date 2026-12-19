import {IncidentRunbooks} from "./runbooks.jsx";
import React, { useEffect, useState } from "react";
import { Download, Clock3 } from "lucide-react";
import "./incident-response.css";

const date = (value) => (value ? new Date(value).toLocaleString() : "—");
const local = (value) =>
  value
    ? new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
const finished = (i) => ["resolved", "closed"].includes(i.status);
export function deadline(i, now = Date.now()) {
  if (!i.due_at) return "No target";
  const due = Date.parse(i.due_at);
  if (finished(i))
    return !i.resolved_at
      ? "Unknown"
      : Date.parse(i.resolved_at) <= due
        ? "Met"
        : "Missed";
  return due < now ? "Overdue" : "Due " + date(i.due_at);
}
function timeline(d) {
  const items = [
    {
      created_at: d.incident.created_at,
      action: "Incident opened",
      body: d.incident.source,
    },
    ...d.journal,
  ];
  for (const t of d.triage) {
    if (t.created_at)
      items.push({
        created_at: t.created_at,
        action: "AI triage #" + t.id,
        body: t.summary,
      });
    if (t.decided_at)
      items.push({
        created_at: t.decided_at,
        action: "Triage #" + t.id + " " + t.status,
        body: t.recommendation,
      });
  }
  return items.sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
}
function report(d) {
  const i = d.incident;
  const lines = [
    "Incident #" + i.id + " · " + i.title,
    "Generated " + new Date().toISOString(),
    "Status · " +
      i.status +
      " · Severity " +
      i.severity +
      " · " +
      (i.priority ? "P" + i.priority : "No priority"),
    "Owner · " +
      (d.owners.find((o) => o.id === i.assigned_to)?.email ||
        "Unassigned or unavailable"),
    "Created · " + i.created_at,
    "Resolution target · " + (i.due_at || "None") + " · " + deadline(i),
    "Resolved · " + (i.resolved_at || "—"),
    "Resolution notes · " + (i.resolution || "None recorded"),
    "",
    "AI root cause assessments (advisory, up to 10 latest)",
    ...d.triage.map(
      (t) =>
        "#" +
        t.id +
        " · " +
        t.status +
        " · " +
        t.model +
        "\n" +
        t.root_cause +
        "\nRecommendation · " +
        t.recommendation,
    ),
    "",
    "Evidence (up to 100 latest)",
    ...d.events.map(
      (e) =>
        "#" +
        e.id +
        " · " +
        e.source +
        " · " +
        (e.occurred_at || e.first_seen) +
        "\n" +
        e.message +
        "\n" +
        JSON.stringify(e.resource),
    ),
    "",
    "Remediation tasks",
    ...d.tasks.map((t) => "#" + t.id + " · " + t.status + " · " + t.plan),
    "",
    "Timeline (UTC)",
    ...timeline(d)
      .reverse()
      .map((x) =>
        [x.created_at, x.email, x.action, x.body].filter(Boolean).join(" · "),
      ),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
  );
  a.download = "incident-" + i.id + ".txt";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function Deployments({ api, add, busy }) {
  const [choices, set] = useState([]),
    [connection, pick] = useState(""),
    [list, load] = useState([]),
    [error, warn] = useState("");
  useEffect(() => {
    api("operations/connections")
      .then((rows) => set(rows.filter((r) => r.kind === "gitlab_ci")))
      .catch((e) => warn(e.message));
  }, []);
  useEffect(() => {
    if (!connection) return;
    let ignore = false;
    api("operations/gitlab?connection=" + encodeURIComponent(connection))
      .then((data) => {
        if (!ignore) {
          load(data.deployments || []);
          if (!data.deployments?.length) warn("No deployments available.");
        }
      })
      .catch((e) => {
        if (!ignore) warn(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [connection]);
  return (
    <>
      <label>
        GitLab project
        <select
          required
          value={connection}
          onChange={(e) => {
            pick(e.target.value);
            load([]);
            warn("");
          }}
        >
          <option value="">Choose a project</option>
          {choices.map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </select>
      </label>
      {!choices.length && <small>No GitLab project configured.</small>}
      {error && <small role="alert">{error}</small>}
      {list.length > 0 && (
        <label>
          Deployment
          <select name="deployment" required>
            {list.map((d) => (
              <option value={d.id} key={d.id}>
                #{d.id} · {d.title} · {d.ref} · {d.status}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        disabled={busy || !list.length}
        type="button"
        onClick={(e) =>
          add({
            action: "deployment",
            connection,
            deployment: Number(e.currentTarget.form.elements.deployment.value),
          })
        }
      >
        Attach deployment
      </button>
    </>
  );
}
export function Response({ detail: d, user, api, refresh, openIncident }) {
  const i = d.incident;
  const admin = user.role === "admin",
    done = finished(i);
  const [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [action, choose] = useState("note"),
    [message, say] = useState("");
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  async function save(data, path = "response", form) {
    lock(true);
    warn("");
    say("");
    try {
      await api("security/incidents/" + i.id + "/" + path, data);
      form?.reset();
      if (path === "status" || form) choose("note");
      await refresh(i.id);
      say("Incident updated.");
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  const active = d.tasks.filter((t) =>
    ["pending", "approved"].includes(t.status),
  );
  return (
    <div className="sc-tab response stack">
      <div className="row wrap">
        <strong>
          {i.status.replaceAll("_", " ")} · {i.severity} ·{" "}
          {i.priority ? "P" + i.priority : "No priority"}
        </strong>
        <span
          className={
            ["Overdue", "Missed"].includes(deadline(i, now)) ? "ops-warn" : ""
          }
        >
          <Clock3 size={15} /> {deadline(i, now)}
        </span>
      </div>
      {error && <span role="alert">{error}</span>}
      {message && <small role="status">{message}</small>}
      {admin && !done ? (
        <form
          className="stack"
          key={i.updated_at}
          onSubmit={(e) => {
            e.preventDefault();
            const f = e.currentTarget.elements;
            save({
              action: "assign",
              owner: Number(f.owner.value) || null,
              priority: Number(f.priority.value) || null,
              due: f.due.value ? new Date(f.due.value).toISOString() : null,
            });
          }}
        >
          <label>
            Owner
            <select name="owner" defaultValue={i.assigned_to || ""}>
              <option value="">Unassigned</option>
              {d.owners.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.email}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={i.priority || ""}>
              <option value="">No priority</option>
              {[1, 2, 3, 4].map((n) => (
                <option value={n} key={n}>
                  P{n}
                  {n === 1 ? " · Highest" : n === 4 ? " · Lowest" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Resolution deadline (local time)
            <input
              type="datetime-local"
              name="due"
              defaultValue={local(i.due_at)}
            />
          </label>
          <button disabled={busy}>Save assignment</button>
        </form>
      ) : (
        <div>
          <strong>Owner</strong>
          <p>
            {d.owners.find((o) => o.id === i.assigned_to)?.email ||
              "Unassigned or unavailable"}
          </p>
          <small>Deadline · {date(i.due_at)}</small>
        </div>
      )}
      {!done && (
        <div className="row wrap">
          {i.acknowledged_at ? (
            <small>
              Acknowledged{" "}
              {d.owners.find((o) => o.id === i.acknowledged_by)?.email || ""}{" "}
              · {date(i.acknowledged_at)}
              {i.escalation_count > 0 &&
                ` · after ${i.escalation_count} escalation${i.escalation_count === 1 ? "" : "s"}`}
            </small>
          ) : (
            <>
              <small>
                Not acknowledged
                {i.escalation_count > 0 &&
                  ` · escalated ${i.escalation_count} time${i.escalation_count === 1 ? "" : "s"}`}
                {i.next_escalation_at &&
                  ` · next escalation ${date(i.next_escalation_at)}`}
              </small>
              <button disabled={busy} onClick={() => save({ action: "acknowledge" })}>
                Acknowledge
              </button>
            </>
          )}
        </div>
      )}
      {done && (
        <div>
          <strong>Resolution</strong>
          <p>{i.resolution || "No notes recorded."}</p>
        </div>
      )}
      <IncidentRunbooks api={api} detail={d} openIncident={openIncident}/>
      {active.map((t) => (
        <section className="stack response-task" key={t.id}>
          <strong>
            Task #{t.id} · {t.status}
          </strong>
          <p>{t.plan}</p>
          {t.status === "pending" && (
            <small>
              A different administrator must review this plan in Approvals. No
              actions run automatically.
            </small>
          )}
          {(admin || i.assigned_to === user.id) && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                save({
                  action: e.nativeEvent.submitter.value,
                  task: t.id,
                  body: e.currentTarget.elements.body.value,
                });
              }}
            >
              <label>
                Outcome or cancellation reason
                <textarea name="body" required maxLength={2000} />
              </label>
              <div className="row wrap">
                {t.status === "approved" && (
                  <button disabled={busy} value="complete">
                    Record completion
                  </button>
                )}
                <button disabled={busy} value="cancel">
                  Cancel task
                </button>
              </div>
            </form>
          )}
        </section>
      ))}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          if (action === "deployment") return;
          const body = form.elements.body.value;
          if (action === "resolve") {
            save({ status: "resolved", resolution: body }, "status");
            return;
          }
          save(
            action === "link"
              ? { action, related: body.trim() }
              : { action, body },
            "response",
            form,
          );
        }}
      >
        <label>
          Update
          <select
            value={action}
            onChange={(e) => choose(e.target.value)}
            disabled={busy}
          >
            <option value="note">Investigation note</option>
            {!done && (
              <>
                <option value="link">Link related incident</option>
                {user.modules.includes("Operations") && (
                  <option value="deployment">Attach GitLab deployment</option>
                )}
                <option value="propose">Propose manual remediation</option>
                {admin && <option value="resolve">Resolve with notes</option>}
              </>
            )}
          </select>
        </label>
        {action === "deployment" ? (
          <Deployments api={api} busy={busy} add={save} />
        ) : (
          <>
            {action === "propose" && (
              <small>
                Include verification and rollback steps. A different
                administrator must approve this manual plan.
              </small>
            )}
            {action === "link" ? (
              <label>
                Related incident ID
                <input
                  name="body"
                  required
                  inputMode="numeric"
                  pattern="[0-9]+"
                />
              </label>
            ) : (
              <label>
                {action === "resolve"
                  ? "Resolution notes"
                  : action === "propose"
                    ? "Remediation plan"
                    : "Note"}
                <textarea
                  key={action}
                  name="body"
                  required
                  rows={3}
                  maxLength={2000}
                  placeholder="Omit passwords, tokens and sensitive data"
                />
              </label>
            )}
            <button className="primary" disabled={busy}>
              {
                {
                  note: "Add note",
                  link: "Link incident",
                  propose: "Request approval",
                  resolve: "Resolve incident",
                }[action]
              }
            </button>
          </>
        )}
      </form>
      <button disabled={busy} onClick={() => report(d)}>
        <Download size={16} />
        Download report
      </button>
      <small>
        Includes evidence and investigation notes. Review before sharing.
      </small>
      <h3>Investigation timeline</h3>
      {timeline(d).map((x, n) => (
        <div className="response-entry" key={n}>
          <strong>{x.action}</strong>
          <small>
            {date(x.created_at)} · {x.email || "Security"}
          </small>
          <p>{x.body}</p>
          {x.action === "Linked incident" && (
            <button
              onClick={() =>
                openIncident({ id: x.body.slice(1).split(" ")[0] })
              }
            >
              Open related incident
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
