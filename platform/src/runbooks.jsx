import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Search,
  Sparkles,
  ShieldCheck,
} from "lucide-react";
import "./runbooks.css";

export function RunbookLibrary({ api, back, user }) {
  const [q, edit] = useState(""),
    [books, set] = useState(null),
    [error, warn] = useState(""),
    [selected, choose] = useState(null),
    [rev, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(
      () =>
        api("runbooks?q=" + encodeURIComponent(q))
          .then((data) => {
            if (active) {
              set(data);
              choose(data[0]);
              warn("");
            }
          })
          .catch((e) => {
            if (active) warn(e.message);
          }),
      200,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, rev]);
  const [workflow, openWorkflow] = useState(null);
  const studio = user.modules.includes("Studio");
  if (workflow)
    return (
      <Execution
        api={api}
        user={user}
        book={workflow.id}
        back={() => openWorkflow(null)}
      />
    );
  async function retire() {
    if (
      !confirm(
        "Retire this version from workspace search, agents and Studio? Earlier versions will remain archived.",
      )
    )
      return;
    try {
      await api("runbooks/review/" + selected.id, { decision: "retired" });
      refresh((v) => v + 1);
    } catch (e) {
      warn(e.message);
    }
  }
  return (
    <section className="build rb">
      <div className="row wrap">
        <button onClick={back}>
          <ArrowLeft />
          Documents
        </button>
        <h1>Runbooks</h1>
        {studio && (
          <button className="right" onClick={() => openWorkflow({})}>
            Run history
          </button>
        )}
      </div>
      <p>
        Approved procedures for {user.team}. Chat, agents and Studio can find
        them through keyword search.
      </p>
      <label>
        Search approved runbooks
        <input
          type="search"
          value={q}
          maxLength={100}
          onChange={(e) => edit(e.target.value)}
          placeholder="Symptom, service or procedure"
        />
      </label>
      {error && <span role="alert">{error}</span>}
      {!books ? (
        <small>Loading…</small>
      ) : !books.length ? (
        <div className="card stack">
          <h2>{q ? "No matching runbooks" : "No published runbooks yet"}</h2>
          <p>
            {q
              ? "Try another phrase."
              : "Security responders can draft procedures from resolved incidents and submit them for administrator review."}
          </p>
        </div>
      ) : (
        <div className="rb-layout">
          <div className="stack">
            <small>
              {books.length} {books.length === 1 ? "result" : "results"} · Up to
              100
            </small>
            {books.map((b) => (
              <button
                className="rb-choice"
                key={b.id}
                aria-pressed={selected?.id === b.id}
                onClick={() => choose(b)}
              >
                <BookOpen size={18} />
                <span>
                  {b.title}
                  <small>Version {b.version}</small>
                </span>
              </button>
            ))}
          </div>
          {selected && (
            <article className="card stack">
              <div className="row wrap">
                <ShieldCheck size={19} />
                <small>
                  Approved · Version {selected.version} ·{" "}
                  {new Date(selected.decided_at).toLocaleDateString()}
                </small>
              </div>
              <h2>{selected.title}</h2>
              {studio && (
                <button
                  className="primary"
                  onClick={() => openWorkflow(selected)}
                >
                  Create workflow
                </button>
              )}
              <div className="rb-copy">{selected.body}</div>
              {user.role === "admin" && (
                <button className="right" onClick={retire}>
                  Retire version
                </button>
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}
function RunbookEditor({ detail, history, api, save, busy }) {
  const latest = history[0],
    i = detail.incident;
  const triage = detail.triage.find((t) => t.status === "approved");
  const [title, name] = useState(latest?.title || i.title.slice(0, 120));
  const [body, edit] = useState(
    latest?.body ||
      [
        "Symptoms",
        i.title,
        "",
        "Recovery",
        i.resolution || "",
        ...detail.journal
          .filter((x) => x.action === "Remediation completed")
          .map((x) => x.body),
        "",
        ...(triage
          ? ["Approved recommendation", triage.recommendation, ""]
          : []),
        "Verification and escalation",
        "",
      ]
        .join("\n")
        .slice(0, 12000),
  );
  const [working, lock] = useState(false),
    [error, warn] = useState(""),
    [previous, undo] = useState(null);
  async function draft() {
    if (
      !confirm(
        "Send the visible procedure text to your configured Chat model? Remove sensitive details first.",
      )
    )
      return;
    lock(true);
    warn("");
    try {
      const result = await api("runbooks/draft", { text: body });
      undo(body);
      edit(result.answer);
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  if (latest?.status === "pending")
    return (
      <p>
        Version {latest.version} is awaiting review by a different administrator
        in Approvals.
      </p>
    );
  return (
    <div className="stack rb-editor">
      <strong>{latest ? "Revise procedure" : "Draft a runbook"}</strong>
      <small>
        Remove identifiers and secrets. Approval shares the title and procedure
        with everyone in this workspace.
      </small>
      <label>
        Runbook title
        <input
          maxLength={120}
          value={title}
          disabled={working || busy}
          onChange={(e) => name(e.target.value)}
        />
      </label>
      <label>
        Procedure
        <textarea
          rows={10}
          maxLength={12000}
          disabled={working || busy}
          value={body}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <div className="row wrap">
        <button onClick={draft} disabled={working || busy || !body.trim()}>
          <Sparkles />
          {working ? "Drafting…" : "Draft with AI"}
        </button>
        {previous !== null && (
          <button
            disabled={working || busy}
            onClick={() => {
              edit(previous);
              undo(null);
            }}
          >
            Undo AI draft
          </button>
        )}
      </div>
      {error && <span role="alert">{error}</span>}
      <div className="row wrap">
        {["draft", "pending"].map((action) => (
          <button
            key={action}
            className={action === "pending" ? "primary" : ""}
            disabled={working || busy || !body.trim() || !title.trim()}
            onClick={() =>
              save({ title, body, action, version: latest?.version || 0 })
            }
          >
            {action === "draft" ? "Save draft" : "Submit for review"}
          </button>
        ))}
      </div>
    </div>
  );
}

function RunbookPanel({ api, detail, openIncident }) {
  const i = detail.incident,
    path = "runbooks/incident/" + i.id;
  const [data, set] = useState(null),
    [query, search] = useState(""),
    [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [notice, say] = useState("");
  async function load(q = "", changes) {
    lock(true);
    warn("");
    say("");
    try {
      if (changes) {
        const saved = await api(path, changes);
        say(
          "Version " +
            saved.version +
            (saved.status === "draft"
              ? " saved for Security."
              : " submitted for review."),
        );
      }
      set(await api(path + "?q=" + encodeURIComponent(q)));
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  return (
    <section className="stack rb-panel">
      {error && <span role="alert">{error}</span>}
      {notice && <small role="status">{notice}</small>}
      {data && ["closed", "resolved"].includes(i.status) && (
        <RunbookEditor
          key={data.history[0]?.id || 0}
          detail={detail}
          api={api}
          history={data.history}
          save={(changes) => load(query, changes)}
          busy={busy}
        />
      )}
      {!!data?.history.length && (
        <details>
          <summary>Version history ({data.history.length})</summary>
          {data.history.map((v) => (
            <details key={v.id}>
              <summary>
                v{v.version} · {v.status} ·{" "}
                {new Date(v.created_at).toLocaleDateString()}
              </summary>
              <strong>{v.title}</strong>
              <div className="rb-copy">{v.body}</div>
            </details>
          ))}
        </details>
      )}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          load(query);
        }}
      >
        <label>
          Find similar incidents and procedures
          <input
            type="search"
            maxLength={100}
            value={query}
            placeholder={i.title}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button disabled={busy}>
          <Search />
          Search history
        </button>
      </form>
      {data && (
        <>
          <strong>Recommended runbooks</strong>
          {!data.books.length && <small>No approved procedures matched.</small>}
          {data.books.map((b, n) => (
            <details key={n}>
              <summary>{b.title}</summary>
              <div className="rb-copy">{b.body}</div>
            </details>
          ))}
          <strong>Similar resolved incidents</strong>
          {!data.similar.length && <small>No matching incidents.</small>}
          {data.similar.map((x) => (
            <details key={x.id}>
              <summary>
                #{x.id} · {x.title}
              </summary>
              <p>{x.resolution || "No resolution notes."}</p>
              <button onClick={() => openIncident(x)}>Open incident</button>
            </details>
          ))}
        </>
      )}
    </section>
  );
}
export function IncidentRunbooks(props) {
  const [shown, toggle] = useState(false);
  const done = ["resolved", "closed"].includes(props.detail.incident.status);
  return (
    <>
      <button aria-expanded={shown} onClick={() => toggle(!shown)}>
        <BookOpen />
        {done ? "Runbook and history" : "Find similar incidents and runbooks"}
      </button>
      {shown && <RunbookPanel {...props} />}
    </>
  );
}

const checkLabels = {
  gitlab_ci: "GitLab · Latest pipeline",
  grafana: "Grafana · Dashboard visibility",
  prometheus: "Prometheus · Active alerts",
  kubernetes: "Kubernetes · Deployment readiness",
};
function Execution({ api, user, book, back }) {
  const [data, set] = useState(null),
    [id, select] = useState(null),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [source, pick] = useState(""),
    [environment, target] = useState(""),
    [verification, verify] = useState(""),
    [rollback, restore] = useState(""),
    [note, record] = useState(""),
    [preview, show] = useState(false);
  async function load(action) {
    if (
      action === "stop" &&
      !confirm(
        "Stop this run and require rollback review? This cannot be resumed.",
      )
    )
      return;
    wait(true);
    warn("");
    try {
      let selected = id;
      if (action === "submit") {
        selected = (
          await api("executions", {
            book,
            verification,
            environment,
            rollback,
            connector,
          })
        ).id;
        select(selected);
      } else if (action) {
        await api("executions/" + id, {
          action,
          note:
            action === "stop"
              ? "Administrator stopped execution"
              : action === "cancel"
                ? "Cancelled by operator"
                : note,
          position: run.position,
        });
        if (action !== "observe") record("");
      }
      const next = await api(
        "executions" + (book && !selected ? "?book=" + book : ""),
      );
      set(next);
      if (!environment) target(next.environments[0] || "");
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const run = data?.runs.find((r) => r.id === id),
    draft = !id && data?.preview,
    item = run || draft;
  const own = run?.operator === user.id;
  const ready = verification.trim() && rollback.trim() && environment;
  const steps =
    run?.steps ||
    (draft
      ? [
          ...draft.steps,
          "Verification\n" + (verification || "Define the success criteria."),
        ]
      : []);
  const options =
    data?.connectors.filter((c) => c.environment === environment) || [];
  const connector = draft ? options[source] : run?.connector;
  const needsReading =
    connector &&
    run?.status === "active" &&
    (run.position === 0 || run.position === steps.length - 1);
  const observations = run?.history.filter((h) => h.action === "observe") || [];
  const latest = observations.at(-1);
  const captured = needsReading && latest?.position === run.position;
  const actionButton = (action, label, disabled = false) => (
    <button
      disabled={busy || disabled}
      className={["pass", "submit"].includes(action) ? "primary" : ""}
      onClick={() => load(action)}
    >
      {label}
    </button>
  );
  return (
    <section className="build rb">
      <div className="row wrap">
        <button onClick={back}>
          <ArrowLeft /> Runbooks
        </button>
        <h1>
          {draft ? (preview ? "Dry run" : "Workflow draft") : "Run history"}
        </h1>
        {!draft && actionButton(null, "Refresh")}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <div className="rb-layout">
          {draft ? (
            <div className="card stack rb-fields">
              <strong>Execution plan</strong>
              <p>
                Another administrator must approve the plan before you start.
              </p>
              {preview ? (
                <strong>
                  {environment} · {steps.length} checkpoints
                </strong>
              ) : (
                <>
                  {data.environments.length ? (
                    <label>
                      Environment
                      <select
                        disabled={preview}
                        value={environment}
                        onChange={(e) => {
                          pick("");
                          target(e.target.value);
                        }}
                      >
                        {data.environments.map((e) => (
                          <option key={e}>{e}</option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p>Ask an administrator for a runbook environment grant.</p>
                  )}
                  {options.length > 0 && (
                    <label>
                      Read-only check
                      <select
                        value={source}
                        onChange={(e) => pick(e.target.value)}
                      >
                        <option value="">Manual only</option>
                        {options.map((c, i) => (
                          <option key={i} value={i}>
                            {c.name} · {checkLabels[c.kind]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Verification
                    <textarea
                      rows={3}
                      disabled={preview}
                      placeholder="How will you confirm recovery?"
                      maxLength={1000}
                      value={verification}
                      onChange={(e) => verify(e.target.value)}
                    />
                  </label>
                  <label>
                    Rollback instructions
                    <textarea
                      rows={4}
                      disabled={preview}
                      placeholder="How will you restore the previous state?"
                      maxLength={1000}
                      value={rollback}
                      onChange={(e) => restore(e.target.value)}
                    />
                  </label>
                </>
              )}
              {preview ? (
                <>
                  <button onClick={() => show(false)}>Edit plan</button>
                  {actionButton("submit", "Request approval", !ready)}
                </>
              ) : (
                <button
                  className="primary"
                  disabled={!ready}
                  onClick={() => show(true)}
                >
                  Preview dry run
                </button>
              )}
            </div>
          ) : (
            <div className="stack">
              {!data.runs.length && <p>No runs yet.</p>}
              {data.runs.map((r) => (
                <button
                  key={r.id}
                  className="rb-choice"
                  aria-pressed={r.id === id}
                  onClick={() => {
                    select(r.id);
                    record("");
                    warn("");
                  }}
                  disabled={busy}
                >
                  <span>
                    #{r.id} · {r.title}
                    <small>
                      {r.environment} · {r.status.replace("_", " ")}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
          {item ? (
            <article className="card stack">
              <small>
                {run?.environment || environment} · Version {item.version} ·{" "}
                {steps.length} checkpoints
              </small>
              <h2>{item.title}</h2>
              {connector && (
                <div className="rb-panel stack rb-evidence">
                  <small>{checkLabels[connector.kind]}</small>
                  <strong>{connector.name}</strong>
                  {!run || run.status === "pending" ? (
                    <p>
                      Collect readings at the first and final steps. Review each
                      result within five minutes.
                    </p>
                  ) : (
                    <>
                      {latest && (
                        <div>
                          <strong>{latest.note}</strong>
                          <small>
                            {" "}
                            · Step {latest.position + 1} ·{" "}
                            {new Date(latest.at).toLocaleTimeString()}
                          </small>
                        </div>
                      )}
                      {own && needsReading && (
                        <>
                          <small>
                            Review the reading before you continue. A response
                            alone does not confirm recovery.
                          </small>
                          {actionButton(
                            "observe",
                            captured
                              ? "Refresh reading"
                              : run.position === 0
                                ? "Run initial check"
                                : "Run final check",
                            !run.current_version,
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {run?.status === "active" && user.role === "admin" && (
                <div className="row wrap">
                  {actionButton("stop", "Stop run")}
                </div>
              )}
              {preview && draft && (
                <p>
                  Dry run only. No request has been sent and no commands will
                  run.
                </p>
              )}
              {run && (
                <>
                  <small>
                    {run.email} · {new Date(run.created_at).toLocaleString()}
                  </small>
                  {run.status === "pending" && (
                    <p>
                      Waiting for another administrator to review this plan in
                      Approvals.
                    </p>
                  )}
                  {!run.current_version && (
                    <p>
                      This version is no longer published. Further steps are
                      blocked.
                    </p>
                  )}
                  <progress
                    value={run.position}
                    max={steps.length}
                    aria-label="Steps completed"
                  />
                </>
              )}
              {steps.map((s, i) => (
                <div
                  className="rb-step"
                  key={i}
                  aria-current={
                    run?.position === i && run.status === "active"
                      ? "step"
                      : undefined
                  }
                >
                  <b>{i < run?.position ? "✓" : i + 1}</b>
                  <div className="rb-copy">{s}</div>
                </div>
              ))}
              <div className="rb-panel">
                <strong>Rollback</strong>
                <div className="rb-copy">
                  {run?.rollback ||
                    rollback ||
                    "Add recovery instructions before review."}
                </div>
              </div>
              {own &&
                run.status === "pending" &&
                actionButton("cancel", "Cancel request")}
              {own && ["active", "failed"].includes(run.status) && (
                <>
                  <label>
                    {run.status === "failed"
                      ? "Rollback evidence"
                      : "Step " + (run.position + 1) + " result"}
                    <textarea
                      rows={3}
                      value={note}
                      maxLength={1000}
                      onChange={(e) => record(e.target.value)}
                    />
                  </label>
                  <div className="row wrap">
                    {run.status === "failed" ? (
                      actionButton(
                        "rollback",
                        "Record completed rollback",
                        !note.trim(),
                      )
                    ) : (
                      <>
                        {actionButton("fail", "Record failure", !note.trim())}
                        {actionButton(
                          "pass",
                          run.position === steps.length - 1
                            ? "Verify and finish"
                            : "Complete step",
                          !note.trim() ||
                            (needsReading && !captured) ||
                            !run.current_version ||
                            !data.environments.includes(run.environment),
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
              {run?.history.map((h, i) => (
                <small key={i}>
                  {new Date(h.at).toLocaleString()} · User #{h.actor} ·{" "}
                  {h.action}{" "}
                  {h.note && " · Step " + (h.position + 1) + " · " + h.note}
                </small>
              ))}
            </article>
          ) : (
            <p>Select a run to review its checkpoints and results.</p>
          )}
        </div>
      )}
    </section>
  );
}
