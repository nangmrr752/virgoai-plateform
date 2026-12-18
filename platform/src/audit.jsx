import React, { useState, useEffect } from "react";

const pageSize = 25;

export function AuditHistory({ api }) {
  const [filters, apply] = useState({ days: "30", q: "" });
  const [cursors, navigate] = useState([]);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState("");
  const query = new URLSearchParams(filters);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(filters);
    params.set("limit", pageSize + 1);
    if (cursors.length) params.set("before", cursors.at(-1));
    setError("");
    setEvents(null);
    api("admin/audit?" + params)
      .then((rows) => {
        if (active) setEvents(rows);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [api, filters, cursors]);

  return (
    <section className="card stack">
      <h2>Audit history</h2>
      <form
        className="audit-search"
        onSubmit={(e) => {
          e.preventDefault();
          apply(Object.fromEntries(new FormData(e.currentTarget)));
          navigate([]);
        }}
      >
        <label>
          Search events
          <input
            type="search"
            name="q"
            maxLength={100}
            placeholder="Email, team, module or action"
          />
        </label>
        <label>
          Time range
          <select name="days" defaultValue="30">
            {[7, 30, 90].map((days) => (
              <option key={days} value={days}>
                Last {days} days
              </option>
            ))}
          </select>
        </label>
        <button className="primary">Apply filters</button>
      </form>
      {error ? (
        <span role="alert">{error}</span>
      ) : !events ? (
        <span role="status">Loading events…</span>
      ) : (
        <>
          <div className="row wrap">
            <strong>
              Last {filters.days} days
              {filters.q.trim() && " · “" + filters.q.trim() + "”"}
            </strong>
            {!!events.length && (
              <a className="right" href={"/api/admin/audit.csv?" + query}>
                Export filtered CSV
              </a>
            )}
          </div>
          <small>
            Exports include up to 5,000 newest matching events across all pages.
          </small>
          {!events.length && (
            <p role="status">
              No matching events. Try a wider time range or clear your search.
            </p>
          )}
          {events.slice(0, pageSize).map((entry) => (
            <div key={entry.id} className="audit-event">
              <div>
                <strong>{entry.module}</strong> · {entry.action}
              </div>
              <small>
                {entry.email} · {entry.team}
              </small>
              <small>{new Date(entry.created).toLocaleString()}</small>
            </div>
          ))}
        </>
      )}
      {(cursors.length > 0 || events?.length > pageSize) && (
        <div className="row wrap">
          <button
            disabled={!cursors.length}
            onClick={() => navigate(cursors.slice(0, -1))}
          >
            Newer
          </button>
          <span role="status">Page {cursors.length + 1}</span>
          <button
            disabled={!(events?.length > pageSize)}
            onClick={() => navigate([...cursors, events[pageSize - 1].id])}
          >
            Older
          </button>
        </div>
      )}
    </section>
  );
}
