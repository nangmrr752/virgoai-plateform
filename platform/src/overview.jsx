import React, { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Plus,
  ChartNoAxesCombined,
  CheckCircle2,
  TriangleAlert,
  Download,
} from "lucide-react";
export function Overview({ user, org, go, fail, icons, api }) {
  const [days, period] = useState(7),
    [data, set] = useState(null),
    [filter, select] = useState("");
  useEffect(() => {
    let live = true;
    set(null);
    api("activity?days=" + days)
      .then((x) => live && set(x))
      .catch((e) => {
        if (live) {
          fail(e);
          set([]);
        }
      });
    return () => {
      live = false;
    };
  }, [days]);
  const modules = Object.keys(icons).filter((m) => user.modules.includes(m));
  const rows = (data || []).filter((r) => !filter || r.module === filter);
  const sum = (list, k = "total") => list.reduce((s, r) => s + r[k], 0);
  const total = sum(rows),
    failed = sum(rows, "failures");
  const today = new Date().toISOString().slice(0, 10);
  const points = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.parse(today) - (days - 1 - i) * 86400000)
      .toISOString()
      .slice(0, 10);
    const list = rows.filter((x) => x.day === date);
    return { date, value: sum(list), failed: sum(list, "failures") };
  });
  const max = Math.max(1, ...points.map((p) => p.value));
  const csv = [
    "Date UTC,Module,Events,Failures,Mean ms",
    ...rows.map((r) =>
      [r.day, r.module, r.total, r.failures, r.latency].join(","),
    ),
  ].join("\n");
  return (
    <section className="overview stack">
      <div className="banner">
        <small>
          {org.name}　 /　 {user.team}
        </small>
        <h1>What would you like to do?</h1>
        <button onClick={() => go("Chat")}>
          <Plus /> Start a conversation
        </button>
      </div>
      <div className="row wrap page-head">
        <h2>{user.role === "admin" ? "Workspace activity" : "My activity"}</h2>
        <select
          className="right compact"
          value={days}
          aria-label="Reporting period"
          onChange={(e) => period(+e.target.value)}
        >
          {[7, 30, 90].map((n) => (
            <option value={n} key={n}>
              Last {n} days
            </option>
          ))}
        </select>
      </div>
      <div className="kpis">
        {[
          [ChartNoAxesCombined, "Events", total],
          [
            CheckCircle2,
            "Success rate",
            total ? (((total - failed) * 100) / total).toFixed(1) + "%" : "—",
          ],
          [TriangleAlert, "Failures", failed],
        ].map(([Icon, name, value]) => (
          <div key={name} className="card">
            <Icon />
            <div>
              <small>{name}</small>
              <strong>{data ? value : "…"}</strong>
            </div>
          </div>
        ))}
      </div>
      <div className="summary">
        <div className="card chart">
          <div className="row wrap">
            <h2>Daily events</h2>
            <select
              className="right compact"
              value={filter}
              aria-label="Filter activity"
              onChange={(e) => select(e.target.value)}
            >
              <option value="">All modules</option>
              {modules.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <svg
            className="plot"
            viewBox="0 0 600 160"
            preserveAspectRatio="none"
            role="img"
            aria-label={total + " events in " + days + " days"}
          >
            {[12, 60, 108, 156].map((y) => (
              <path key={y} d={"M0 " + y + "h600"} stroke="var(--line)" />
            ))}
            {points.map(({ date, value, failed }, i) => {
              const w = 600 / days;
              return (
                <g key={date}>
                  <title>
                    {date} · {value} events · {failed} failures
                  </title>
                  <rect
                    x={w * (i + 0.5) - Math.min(w * 0.64, 28) / 2}
                    y={156 - (value / max) * 144}
                    width={Math.min(w * 0.64, 28)}
                    height={(value / max) * 144}
                    rx={Math.min(6, w / 5)}
                    fill="var(--bar)"
                  />
                  <rect
                    x={w * (i + 0.5) - Math.min(w * 0.64, 28) / 2}
                    y={156 - (failed / max) * 144}
                    width={Math.min(w * 0.64, 28)}
                    height={(failed / max) * 144}
                    fill="#d69147"
                  />
                </g>
              );
            })}
          </svg>
          <div className="row">
            <small>{points[0].date.slice(5)}</small>
            <small className="right">
              {total ? "UTC" : "No activity recorded"}
            </small>
            <small className="right">{today.slice(5)}</small>
          </div>
          <div className="row">
            <small className="legend">
              Events　 <span>Failures</span>
            </small>
            <a
              className="right row"
              download="virgo-activity.csv"
              href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv)}
            >
              <Download />
              CSV
            </a>
          </div>
        </div>
        <div className="card launches">
          <h2>Open a workspace</h2>
          <div>
            {modules.map((k) => {
              const Icon = icons[k];
              return (
                <button key={k} onClick={() => go(k)}>
                  <Icon />
                  {k}
                  <ArrowUpRight className="right" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <details className="card breakdown">
        <summary>Activity details</summary>
        {rows.map((r) => (
          <div key={r.day + r.module} className="row wrap">
            <strong>{r.module}</strong>
            <small>{r.day}</small>
            <small className="right">
              {r.total} events · {r.failures} failed{" "}
              {r.latency != null && " · " + r.latency + " ms"}
            </small>
          </div>
        ))}
      </details>
    </section>
  );
}
