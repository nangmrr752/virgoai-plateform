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
