import React, { useState, useEffect } from "react";
import { RefreshCw, FileText } from "lucide-react";

const tabs = {
  pipelines: "Pipelines",
  merges: "Merge requests",
  deployments: "Deployments",
  releases: "Releases",
};
export function GitlabCI({ api, connection, open }) {
  const [view, show] = useState("pipelines"),
    [data, set] = useState(null),
    [busy, lock] = useState(""),
    [error, warn] = useState(""),
    [query, filter] = useState(""),
    [expanded, expand] = useState(null),
    [notice, notify] = useState("");
  const endpoint = (action = "") =>
    "operations/gitlab" +
    action +
    "?connection=" +
    encodeURIComponent(connection);
  async function run(label, fn) {
    lock(label);
    warn("");
    notify("");
    try {
      await fn();
    } catch (e) {
      warn(e.message);
    } finally {
      lock("");
    }
  }
  async function refresh() {
    expand(null);
    set(await api(endpoint()));
  }
  useEffect(() => {
    run("Loading", refresh);
  }, []);
  async function inspect(number) {
    if (number === expanded?.number) {
      expand(null);
      return;
    }
    await run("Loading jobs", async () =>
      expand({ number, jobs: await api(endpoint("/jobs"), { number }) }),
    );
  }
  function retry(row) {
    if (
      !window.confirm(
        "Retry failed or canceled jobs in " +
          connection +
          " pipeline #" +
          row.id +
          " on " +
          row.ref +
          "? This may repeat deployment actions. Approve with Duo to continue.",
      )
    )
      return;
    run("Waiting for Duo approval", async () => {
      await api(endpoint("/retry"), { number: row.id, sha: row.sha });
      notify("Retry submitted for #" + row.id);
      await refresh();
    });
  }
  const rows = data?.[view]?.filter((r) =>
    [r.ref, r.title, r.target].some((v) =>
      v?.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  return (
    <section className="card stack gl">
      <div className="row wrap">
        <h2>GitLab CI/CD</h2>
        <button
          className="right"
          disabled={!!busy}
          onClick={() => run("Refreshing", refresh)}
        >
          <RefreshCw />
          Refresh
        </button>
      </div>
      <div className="row wrap">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={view === key}
            onClick={() => {
              show(key);
              filter("");
              warn("");
              notify("");
            }}
            disabled={!!busy}
          >
            {label}
          </button>
        ))}
      </div>
      {error && <span role="alert">{error}</span>}
      {(busy || notice) && <small role="status">{busy || notice}</small>}
      {data &&
        (!rows ? (
          <p>Unavailable. Check project features and token access.</p>
        ) : (
          <>
            <div className="ops-controls">
              <label>
                Filter recent {tabs[view].toLowerCase()}
                <input
                  type="search"
                  value={query}
                  onChange={(e) => filter(e.target.value)}
                  placeholder={
                    view === "deployments"
                      ? "Environment or ref"
                      : view === "merges"
                        ? "Title or branch"
                        : view === "releases"
                          ? "Name or tag"
                          : "Branch or tag"
                  }
                />
              </label>
              <small>
                {rows.length} of {data[view].length} shown · Latest 20
              </small>
            </div>
            {!rows.length && <p>No matching {tabs[view].toLowerCase()}.</p>}
            {rows.map((r, i) => (
              <div className="gl-record" key={view + i}>
                <div className="gl-line">
                  <div>
                    <strong>
                      {r.id && (view === "merges" ? "!" : "#")}
                      {r.id} {r.title || r.ref}
                    </strong>
                    <small>
                      {r.title && r.ref}
                      {r.target && " → " + r.target}
                      {r.sha?.slice(0, 8)}
                    </small>
                  </div>
                  <b className={r.status === "failed" ? "ops-warn" : ""}>
                    {r.status}
                  </b>
                  <small>
                    {r.date &&
                      new Date(r.date).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                  </small>
                  {view === "pipelines" && r.status === "failed" && (
                    <div className="row wrap">
                      <button
                        disabled={!!busy}
                        aria-expanded={expanded?.number === r.id}
                        onClick={() => inspect(r.id)}
                      >
                        Failed jobs
                      </button>
                      {data.retry && (
                        <button disabled={!!busy} onClick={() => retry(r)}>
                          Retry with Duo
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {view === "pipelines" && expanded?.number === r.id && (
                  <div className="gl-jobs">
                    {!expanded.jobs.length && (
                      <small>No failed jobs returned.</small>
                    )}
                    {expanded.jobs.map((j) => (
                      <div key={j.id} className="row wrap">
                        <div>
                          <strong>{j.title}</strong>
                          <small>
                            {j.stage} · {j.reason.replaceAll("_", " ")}
                          </small>
                        </div>
                        {data.logs && (
                          <button
                            className="right"
                            disabled={!!busy}
                            onClick={() =>
                              run("Reading trace", async () => {
                                const { text } = await api(endpoint("/trace"), {
                                  job: j.id,
                                });
                                open({
                                  text,
                                  provider: "GitLab",
                                  job: connection + " / " + j.title,
                                  number: j.id,
                                });
                              })
                            }
                          >
                            <FileText />
                            Review log
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </>
        ))}
    </section>
  );
}
