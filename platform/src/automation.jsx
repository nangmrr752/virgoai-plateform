import React, { useState, useEffect, useRef } from "react";
import {
  Play,
  Pause,
  KeyRound,
  RefreshCw,
  ChevronDown,
  Check,
  X,
  Ban,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import "./automation.css";
const base = "studio-automation";
const states = [
  "pending",
  "queued",
  "running",
  "completed",
  "failed",
  "rejected",
  "cancelled",
];
export default function Automation({ api, items, fail }) {
  const [{ configs }, update] = useState({ configs: [] });
  const [history, record] = useState({ runs: [], next: null, totals: null });
  const [token, key] = useState(null),
    [workflow, select] = useState(""),
    [followup, next] = useState(""),
    [detail, view] = useState(null),
    [busy, setBusy] = useState(false),
    [working, mark] = useState(null),
    [filter, setFilter] = useState({ status: "", workflow: "" }),
    [pages, setPages] = useState([null]),
    [loaded, setLoaded] = useState(false),
    [notice, say] = useState("");
  const cursor = pages.at(-1);
  // Refs let the polling timer read the current filter, page and open review.
  const live = useRef({});
  live.current = { filter, cursor, detail };
  const loadHistory = () => {
    const { filter, cursor } = live.current;
    const q = new URLSearchParams({ limit: "20" });
    if (filter.status) q.set("status", filter.status);
    if (filter.workflow) q.set("workflow", filter.workflow);
    if (cursor) q.set("before", cursor);
    return api(base + "/runs?" + q).then((h) => {
      record(h);
      setLoaded(true);
      const open = live.current.detail;
      const fresh = open && h.runs.find((r) => r.id === open.id);
      if (fresh && fresh.updated !== open.updated)
        api(base + "/runs/" + open.id)
          .then(view)
          .catch(fail);
    });
  };
  const reload = () =>
    Promise.all([api(base).then(update), loadHistory()]).catch(fail);
  useEffect(() => {
    reload();
    const timer = setInterval(() => {
      if (!document.hidden) reload();
    }, 5000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    loadHistory().catch(fail);
  }, [filter, cursor]);
  const refine = (change) => {
    setFilter((f) => ({ ...f, ...change }));
    setPages([null]);
    view(null);
  };
  const cancel = async (run) => {
    if (
      busy ||
      !confirm(
        "Cancel this run? Its stages will not start, and you cannot undo this.",
      )
    )
      return;
    setBusy(true);
    mark(run.id);
    say("");
    try {
      await api(base + "/" + run.id, { action: "cancel" });
      say("Run cancelled.");
    } catch (e) {
      fail(e);
    } finally {
      mark(null);
      setBusy(false);
      await reload();
    }
  };
  const existing = configs.find((c) => String(c.workflow) === workflow);
  const action = async (id, action, data) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api(id ? base + "/" + id : base, data || { action });
      key(result.token || null);
      if (id && (action === "approve" || action === "reject")) view(null);
      await reload();
      if (!id) {
        select("");
        next("");
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="va">
      <div className="row wrap">
        <p className="va-intro">
          Run saved workflows on a schedule and review each run.
        </p>
        <button className="right" onClick={reload} aria-label="Refresh runs">
          <RefreshCw />
        </button>
      </div>
      <div className="va-totals">
        {[
          ["Active", configs.filter((c) => c.enabled).length],
          ["In review", history.totals?.pending ?? "–"],
          ["Failed", history.totals?.failed ?? "–"],
        ].map(([name, num]) => (
          <div key={name}>
            <small>{name}</small>
            <strong>{num}</strong>
          </div>
        ))}
      </div>
      {items.length ? (
        <details className="va-box">
          <summary>Configure automation</summary>
          <form
            className="va-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget;
              if (
                existing &&
                !confirm(
                  "Replace this schedule and revoke its current webhook?",
                )
              )
                return;
              action(null, null, {
                workflow,
                followup,
                prompt: f.elements.prompt.value,
                hours: Number(f.elements.hours.value),
                approval: f.elements.approval.checked,
              });
            }}
          >
            <label>
              Workflow
              <select
                required
                value={workflow}
                onChange={(e) => {
                  select(e.target.value);
                  next("");
                }}
              >
                <option value="">Choose workflow</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Then run
              <select value={followup} onChange={(e) => next(e.target.value)}>
                <option value="">No follow-up</option>
                {items
                  .filter((i) => String(i.id) !== workflow)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Default input
              <textarea
                name="prompt"
                required
                maxLength={32000}
                placeholder="What should the workflow do?"
              />
            </label>
            <label>
              Repeat
              <select name="hours">
                {[
                  [0, "Manual or webhook only"],
                  [1, "Hourly"],
                  [6, "Every six hours"],
                  [24, "Daily"],
                  [168, "Weekly"],
                ].map(([h, label]) => (
                  <option key={h} value={h}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="row">
              <input type="checkbox" name="approval" defaultChecked />{" "}
              {followup
                ? "Review output before follow-up"
                : "Approve before running"}
            </label>
            <button className="primary" disabled={busy}>
              {existing ? "Replace automation" : "Create automation"}
            </button>
          </form>
        </details>
      ) : (
        <p>Save a workflow before configuring an automation.</p>
      )}
      {token && (
        <div className="va-box">
          Copy this token now. It is shown once.<pre>{token}</pre>
          <button onClick={() => key(null)}>Dismiss</button>
        </div>
      )}
      {configs.map((c) => (
        <div className="va-box" key={c.id}>
          <strong>{c.title}</strong>
          <small>
            {c.enabled ? "Enabled" : "Paused"} ·{" "}
            {c.hours ? "Next " + new Date(c.due).toLocaleString() : "Manual"}{" "}
            {c.hooked ? " · Webhook" : ""}
          </small>
          {c.followup && (
            <small>
              Then → {items.find((i) => i.id === c.followup)?.title}
            </small>
          )}
          {c.stale && (
            <p>
              Workflow changed. Replace the automation to use the new revision.
            </p>
          )}
          <div className="row wrap">
            <button
              disabled={!c.enabled || busy || c.stale}
              onClick={() => action(c.id, "run")}
            >
              <Play />
              Run
            </button>
            <button
              disabled={busy}
              onClick={() => action(c.id, c.enabled ? "pause" : "resume")}
            >
              {c.enabled ? <Pause /> : <Play />}
              {c.enabled ? "Pause" : "Resume"}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (
                  !c.hooked ||
                  confirm("Invalidate the previous webhook token?")
                )
                  action(c.id, "rotate");
              }}
            >
              <KeyRound />
              {c.hooked ? "Rotate token" : "Enable webhook"}
            </button>
            {c.hooked && (
              <button onClick={() => action(c.id, "revoke")}>Revoke</button>
            )}
          </div>
          {c.hooked && (
            <small>
              POST {location.origin}/api/studio-hook · Bearer token · JSON{" "}
              {'{"input":"…"}'}
            </small>
          )}
        </div>
      ))}
      <div className="row wrap va-head">
        <h3>Run history</h3>
        <small className="right" aria-live="polite">
          {notice}
        </small>
      </div>
      <div className="va-filters">
        <label>
          Status
          <select
            value={filter.status}
            onChange={(e) => refine({ status: e.target.value })}
          >
            <option value="">All statuses</option>
            {states.map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Workflow
          <select
            value={filter.workflow}
            onChange={(e) => refine({ workflow: e.target.value })}
          >
            <option value="">All workflows</option>
            {configs.map((c) => (
              <option key={c.id} value={c.workflow}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!loaded && <p className="va-loading">Loading runs…</p>}
      {loaded && !history.runs.length && (
        <p>
          {filter.status || filter.workflow
            ? "No runs match these filters."
            : "No runs yet."}
        </p>
      )}
      {history.runs.map((r) => (
        <div
          className="va-box"
          key={r.id}
          data-open={detail?.id === r.id || undefined}
        >
          <button
            className="va-run"
            aria-expanded={detail?.id === r.id}
            onClick={() =>
              detail?.id === r.id
                ? view(null)
                : api(base + "/runs/" + r.id)
                    .then(view)
                    .catch(fail)
            }
          >
            <span>{r.title}</span>
            <small className="va-state" data-state={r.status}>
              {r.status}
            </small>
            <ChevronDown />
          </button>
          <small>
            #{r.id} · {r.trigger_type} · stage {r.stage + 1} ·{" "}
            {new Date(r.created).toLocaleString()}
          </small>
          {r.status === "running" && (
            <small>
              A worker is running this stage. It will finish and cannot be
              cancelled.
            </small>
          )}
          {r.error && <p>{r.error}</p>}
          {detail?.id === r.id && (
            <>
              <strong>Input</strong>
              <pre>{detail.input}</pre>
              {detail.output && (
                <>
                  <strong>Output</strong>
                  <pre>{detail.output}</pre>
                </>
              )}
            </>
          )}
          {(r.status === "pending" || r.status === "queued") && (
            <div className="row wrap">
              {r.status === "pending" && detail?.id === r.id && detail.independent && <small>Waiting for another reviewer.</small>}
              {r.status === "pending" &&
                detail?.id === r.id &&
                detail.status === "pending" && !detail.independent && (
                  <>
                    <button
                      disabled={busy}
                      className="primary"
                      onClick={() => action(r.id, "approve")}
                    >
                      <Check />
                      Approve
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => action(r.id, "reject")}
                    >
                      <X />
                      Reject
                    </button>
                  </>
                )}
              <button
                className="va-cancel"
                disabled={busy}
                aria-busy={working === r.id || undefined}
                onClick={() => cancel(r)}
              >
                <Ban />
                Cancel run
              </button>
            </div>
          )}
        </div>
      ))}
      {(pages.length > 1 || history.next) && (
        <nav className="row va-pages" aria-label="Run history pages">
          <button
            disabled={pages.length < 2}
            onClick={() => (setPages((p) => p.slice(0, -1)), view(null))}
          >
            <ChevronLeft />
            Newer
          </button>
          <small>Page {pages.length}</small>
          <button
            disabled={!history.next}
            onClick={() => (setPages((p) => [...p, history.next]), view(null))}
          >
            Older
            <ChevronRight />
          </button>
        </nav>
      )}
    </section>
  );
}
