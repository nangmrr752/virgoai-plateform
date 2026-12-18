import React, { useState } from "react";
import { Search, FileText } from "lucide-react";
import "./log-search.css";

const endpoint = (name, action = "") =>
  "operations/log-search" + action + "?connection=" + encodeURIComponent(name);
const isError = (r) =>
  /^(error|err|fatal|critical|panic|exception)$/.test(r.level);
const context = (r) =>
  [
    r.source,
    r.service,
    r.host,
    r.namespace,
    r.pod,
    r.pipeline && "pipeline " + r.pipeline,
    r.trace && "trace " + r.trace,
  ]
    .filter(Boolean)
    .join(" · ");
const line = (r) =>
  [new Date(r.time).toISOString(), r.level, context(r), r.message].join(" ");
function Evidence({ api, row, query, openIncident }) {
  const [incident, set] = useState(null),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  async function save() {
    if (
      !confirm(
        "Save this filtered message and its source metadata in a medium severity Security incident? Check the message for sensitive information before continuing.",
      )
    )
      return;
    warn("");
    lock(true);
    try {
      set(
        await api(endpoint(row.source, "/incident"), {
          ...query,
          end: row.end,
          key: row.key,
        }),
      );
    } catch (e) {
      warn(e.message);
    } finally {
      lock(false);
    }
  }
  return incident ? (
    <button onClick={() => openIncident(incident.id)}>
      Incident #{incident.id} · {incident.status}
    </button>
  ) : (
    <>
      <button disabled={busy} onClick={save}>
        {busy ? "Verifying…" : "Create incident"}
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
function Results({ data, review, api, openIncident }) {
  const [filter, setFilter] = useState(""),
    [errors, only] = useState(false),
    [match, group] = useState(null);
  const rows = data.rows.filter(
    (r) =>
      (!errors || isError(r)) &&
      context(r).toLowerCase().includes(filter.trim().toLowerCase()) &&
      (!match || r[match.field] === match.value),
  );
  const bins = Array(12).fill(0);
  const counts = new Map();
  for (const r of rows.filter(isError)) {
    const i = Math.max(
      0,
      Math.min(
        11,
        11 - Math.floor((r.end - r.time) / (data.query.minutes * 5000)),
      ),
    );
    bins[i]++;
    if (r.message !== "[redacted]")
      counts.set(r.message, (counts.get(r.message) || 0) + 1);
  }
  const repeats = [...counts]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1]);
  const max = Math.max(...bins, 1);
  const excerpt = rows
    .slice(0, 20)
    .reverse()
    .map(line)
    .join("\n")
    .slice(-16000);
  return (
    <section className="card stack">
      <div className="ops-controls">
        <label>
          Filter results
          <input
            type="search"
            placeholder="Service, host, pod, pipeline or trace"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <button aria-pressed={errors} onClick={() => only(!errors)}>
          Errors only
        </button>
        <button disabled={!rows.length} onClick={() => review(excerpt)}>
          <FileText />
          Review for AI
        </button>
      </div>
      <small>
        Review includes the 20 newest visible entries, limited to 16,000
        characters. Nothing is sent to AI until you choose Analyze.
      </small>
      {match && (
        <button onClick={() => group(null)}>
          Clear {match.field} filter · {match.value.slice(0, 100)}
        </button>
      )}
      <div className="log-summary">
        <div>
          <strong>
            {rows.length} entries · {bins.reduce((a, b) => a + b, 0)} errors
          </strong>
          <small>
            {data.query.minutes} minutes ending{" "}
            {new Date(data.finished).toLocaleTimeString()} · Up to 100 per
            source
          </small>
        </div>
        <div>
          <div
            className="log-bars"
            role="img"
            aria-label={
              "Error counts from oldest to newest: " + bins.join(", ")
            }
          >
            {bins.map((n, i) => (
              <span
                key={i}
                title={n + " errors"}
                style={{
                  height: Math.max(3, (n / max) * 36),
                  opacity: n ? 1 : 0.18,
                }}
              />
            ))}
          </div>
          <small>Errors in loaded results · oldest to newest</small>
        </div>
      </div>
      {repeats.length > 0 && (
        <details>
          <summary>
            {repeats.length} repeated error{" "}
            {repeats.length === 1 ? "message" : "messages"}
          </summary>
          {repeats.slice(0, 10).map(([message, count]) => (
            <button
              className="log-repeat"
              key={message}
              onClick={() => group({ field: "message", value: message })}
            >
              {count} × {message.slice(0, 220)}
            </button>
          ))}
        </details>
      )}
      {!rows.length && <p>No matching entries in the loaded results.</p>}
      {rows.map((r, i) => (
        <article className="log-hit" key={r.source + r.key + i}>
          <div>
            <b className={isError(r) ? "ops-warn" : ""}>{r.level}</b>{" "}
            <small>{new Date(r.time).toLocaleString()}</small>
          </div>
          <div>
            <strong>{r.service || r.source}</strong>
            <small>
              {context({
                ...r,
                service: "",
                source: r.service ? r.source : "",
              })}
            </small>
            <pre>{r.message}</pre>
            <div className="row wrap">
              {["trace", "pipeline", "pod"].map(
                (field) =>
                  r[field] &&
                  r[field] !== "[redacted]" && (
                    <button
                      key={field}
                      onClick={() => {
                        group({ field, value: r[field] });
                        setFilter("");
                        only(false);
                      }}
                    >
                      Same {field}
                    </button>
                  ),
              )}
              {openIncident && (
                <Evidence
                  api={api}
                  row={r}
                  query={data.query}
                  openIncident={openIncident}
                />
              )}
            </div>
          </div>
        </article>
      ))}
    </section>
  );
}
export function LogSearch({ api, list, review, openIncident }) {
  const sources = list
    .filter((x) => x.kind === "log_search")
    .map((x) => x.name);
  const [chosen, choose] = useState(sources.slice(0, 1)),
    [minutes, range] = useState(60),
    [term, edit] = useState(""),
    [busy, lock] = useState(false),
    [result, set] = useState(null);
  if (!sources.length)
    return (
      <div className="card stack">
        <h2>Centralized logs</h2>
        <p>
          Ask an administrator to enable Log Search in Admin → Infrastructure
          and grant Operations and LogSearch for this workspace.
        </p>
      </div>
    );
  async function search(e) {
    e.preventDefault();
    lock(true);
    set(null);
    const query = { minutes, term: term.trim() };
    const responses = await Promise.allSettled(
      chosen.map((name) => api(endpoint(name), query)),
    );
    const rows = [],
      errors = [];
    responses.forEach((x, i) => {
      if (x.status === "rejected")
        errors.push(chosen[i] + " · " + x.reason.message);
      else
        rows.push(
          ...x.value.items.map((r) => ({
            ...r,
            source: chosen[i],
            end: x.value.end,
          })),
        );
    });
    set({
      rows: rows.sort((a, b) => b.time - a.time),
      query,
      finished: Date.now(),
      errors,
      valid: errors.length < chosen.length,
    });
    lock(false);
  }
  return (
    <section className="log-search stack">
      <form className="card stack" onSubmit={search} onChange={() => set(null)}>
        <h2>Centralized logs</h2>
        <div className="row wrap">
          <small>Choose up to 3 sources</small>
          {sources.map((name) => (
            <button
              type="button"
              key={name}
              disabled={busy || (!chosen.includes(name) && chosen.length >= 3)}
              aria-pressed={chosen.includes(name)}
              onClick={() => {
                set(null);
                choose(
                  chosen.includes(name)
                    ? chosen.filter((n) => n !== name)
                    : [...chosen, name],
                );
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="ops-controls">
          <label>
            Message
            <input
              type="search"
              value={term}
              maxLength={100}
              disabled={busy}
              onChange={(e) => edit(e.target.value)}
              placeholder="Search phrase (optional)"
            />
          </label>
          <label>
            Time range
            <select
              disabled={busy}
              value={minutes}
              onChange={(e) => range(Number(e.target.value))}
            >
              {[15, 60, 360, 1440].map((n) => (
                <option value={n} key={n}>
                  {n < 60 ? "15 minutes" : n / 60 + "h"}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={busy || !chosen.length}>
            <Search />
            {busy ? "Searching…" : "Search logs"}
          </button>
        </div>
      </form>
      {result?.errors.map((e) => (
        <span key={e} role="alert">
          {e}
        </span>
      ))}
      {result?.valid && (
        <Results
          api={api}
          data={result}
          review={review}
          openIncident={openIncident}
        />
      )}
    </section>
  );
}
