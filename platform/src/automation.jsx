import React, { useState, useEffect } from "react";
import {
  Play,
  Pause,
  KeyRound,
  RefreshCw,
  ChevronDown,
  Check,
  X,
} from "lucide-react";
import "./automation.css";
const base = "studio-automation";
export default function Automation({ api, items, fail }) {
  const [{ configs, runs }, update] = useState({ configs: [], runs: [] });
  const [token, key] = useState(null),
    [workflow, select] = useState(""),
    [followup, next] = useState(""),
    [detail, view] = useState(null),
    [busy, setBusy] = useState(false);
  const reload = () => api(base).then(update).catch(fail);
  useEffect(() => {
    reload();
    const timer = setInterval(() => {
      if (!document.hidden) reload();
    }, 5000);
    return () => clearInterval(timer);
  }, []);
  const existing = configs.find((c) => String(c.workflow) === workflow);
  const action = async (id, action, data) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api(id ? base + "/" + id : base, data || { action });
      key(result.token || null);
      view(null);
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
        <h2>Automations</h2>
        <button className="right" onClick={reload} aria-label="Refresh runs">
          <RefreshCw />
        </button>
      </div>
      <div className="va-totals">
        {[
          ["Active", configs.filter((c) => c.enabled).length],
          ["In review", runs.filter((r) => r.status === "pending").length],
          ["Failed", runs.filter((r) => r.status === "failed").length],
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
      <h3>Recent runs</h3>
      <small>Up to 40 runs · pending first · refreshes every 5 seconds</small>
      {!runs.length && <p>No runs yet.</p>}
      {runs.map((r) => (
        <div className="va-box" key={r.id}>
          <button
            className="va-run"
            onClick={() =>
              detail?.id === r.id
                ? view(null)
                : api(base + "/runs/" + r.id)
                    .then(view)
                    .catch(fail)
            }
          >
            <span>{r.title}</span>
            <small data-state={r.status}>{r.status}</small>
            <ChevronDown />
          </button>
          <small>
            {r.trigger_type} · {new Date(r.created).toLocaleString()}
          </small>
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
              {r.status === "pending" && detail.status === "pending" && (
                <div className="row wrap">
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
                </div>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
