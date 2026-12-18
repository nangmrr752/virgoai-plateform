import { createHash } from "node:crypto";
const fs = '{fstype!~"tmpfs|overlay|squashfs|ramfs"}';
const container = '{container!="",container!="POD",namespace!=""}';
const queries = [
  [
    "CPU busy",
    "%",
    '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))',
  ],
  [
    "Memory used",
    "%",
    "100 * (1 - sum(node_memory_MemAvailable_bytes) / sum(node_memory_MemTotal_bytes))",
  ],
  [
    "Fullest filesystem",
    "%",
    "100 * max(1 - node_filesystem_avail_bytes" +
      fs +
      " / (node_filesystem_size_bytes" +
      fs +
      " > 0))",
  ],
  [
    "Network I/O",
    "MiB/s",
    '(sum(rate(node_network_receive_bytes_total{device!="lo"}[5m])) + sum(rate(node_network_transmit_bytes_total{device!="lo"}[5m]))) / 1048576',
  ],
  [
    "Kubernetes CPU",
    "cores",
    "sum(rate(container_cpu_usage_seconds_total" + container + "[5m]))",
  ],
  [
    "Kubernetes memory",
    "GiB",
    "sum(container_memory_working_set_bytes" + container + ") / 1073741824",
  ],
];

export function monitoring(kind, s, request = fetch) {
  const origin = new URL(s.endpoint);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    !s.token
  )
    throw Error("Invalid monitoring origin");
  async function get(path, params = {}) {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(params);
    const r = await request(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: "Bearer " + s.token,
        accept: "application/json",
      },
    });
    if (!r.ok || !r.headers.get("content-type")?.includes("application/json")) {
      await r.body?.cancel();
      throw Error("Monitoring unavailable");
    }
    let body = "";
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      body += chunk;
      if (body.length > 2000000) throw Error("Monitoring response too large");
    }
    return JSON.parse(body);
  }
  if (kind === "grafana") {
    async function dashboards() {
      const data = await get("/api/search", { type: "dash-db", limit: 100 });
      if (!Array.isArray(data)) throw Error("Invalid dashboards");
      return data
        .slice(0, 100)
        .filter(
          (d) =>
            typeof d.uid === "string" &&
            /^[a-zA-Z0-9_-]{1,80}$/.test(d.uid) &&
            typeof d.title === "string",
        )
        .map((d) => ({
          title: d.title.slice(0, 160),
          href: new URL("/d/" + d.uid + "/dashboard", origin).href,
        }));
    }
    return { dashboards, test: dashboards };
  }
  if (kind !== "prometheus") throw Error("Unknown monitoring service");
  async function prom(path, params) {
    const result = await get("/api/v1/" + path, params);
    if (result.status !== "success" || !result.data)
      throw Error("Query failed");
    return result.data;
  }
  const clean = (x) => (typeof x === "string" ? x.slice(0, 120) : "");
  async function alerts() {
    const { alerts } = await prom("alerts");
    if (!Array.isArray(alerts)) throw Error("Invalid alerts");
    const active = alerts
      .filter((a) => ["firing", "pending"].includes(a.state))
      .sort((a, b) => a.state.localeCompare(b.state));
    return {
      total: active.length,
      firing: active.filter((a) => a.state === "firing").length,
      items: active.slice(0, 50).map((a) => ({
        key: episode(s, a),
        incidentSeverity: incidentSeverity(clean(a.labels?.severity)),
        name: clean(a.labels?.alertname),
        instance: clean(a.labels?.instance),
        severity: clean(a.labels?.severity),
        state: a.state,
        since: clean(a.activeAt),
      })),
    };
  }
  return {
    alerts,
    test: () => prom("query", { query: "vector(1)" }),
    async snapshot(hours) {
      if (![1, 6, 24].includes(hours)) throw Error("Invalid window");
      const end = Math.floor(Date.now() / 1000),
        step = hours * 60,
        start = end - step * 60;
      const metrics = queries.map(async ([label, unit, query]) => {
        try {
          const data = await prom("query_range", {
            query,
            start,
            end,
            step,
            timeout: "8s",
          });
          if (
            data.resultType !== "matrix" ||
            !Array.isArray(data.result) ||
            data.result.length > 1
          )
            throw Error("Unexpected series");
          const values = Array(61).fill(null);
          for (const [time, value] of data.result[0]?.values ?? []) {
            const i = (time - start) / step;
            if (
              Number.isInteger(i) &&
              i >= 0 &&
              i <= 60 &&
              typeof value === "string" &&
              value.trim() &&
              Number.isFinite(Number(value))
            )
              values[i] = Number(value);
          }
          return { label, unit, values };
        } catch {
          return { label, unit, values: null };
        }
      });
      const [series, active] = await Promise.all([
        Promise.all(metrics),
        alerts().catch(() => null),
      ]);
      if (!active && series.every((x) => !x.values)) throw Error("No access");
      return { start, end, series, alerts: active };
    },
  };
}

// A Prometheus alert episode is identified by its source, full label set and activeAt.
// Use a digest to correlate it without copying arbitrary labels into evidence.
function episode(s, a) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        new URL(s.endpoint).origin,
        Object.entries(a.labels || {}).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
        a.activeAt,
      ]),
    )
    .digest("hex");
}
export function incidentSeverity(value) {
  const level = value.trim().toLowerCase();
  return ["critical", "high", "medium", "low", "info"].includes(level)
    ? level
    : level === "warning"
      ? "medium"
      : "low";
}
export async function recordAlert(pool, user, source, alert, clean) {
  const title = "Prometheus · " + clean(alert.name || "Firing alert");
  const severity = incidentSeverity(alert.severity);
  const message = clean(
    [alert.name, alert.instance, alert.severity, "Firing since " + alert.since]
      .filter(Boolean)
      .join(" · "),
  );
  return recordEvidence(pool, user, {
    source: "Prometheus",
    category: "Monitoring",
    key: "prometheus:" + alert.key,
    since: alert.since,
    severity,
    title,
    message,
    resource: { connection: source, instance: clean(alert.instance) },
  });
}
export async function recordEvidence(
  pool,
  user,
  { source, category, key, since, severity, title, message, resource },
) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const evidence = await client.query(
      `insert into security_events(team,source,fingerprint,occurred_at,severity,category,summary,message,resource)
 values($1,$8,$2,$3,$4,$9,$5,$6,$7)
 on conflict(team,source,fingerprint) do nothing returning id`,
      [
        user.team,
        key,
        since,
        severity,
        title,
        message,
        resource,
        source,
        category,
      ],
    );
    let incident;
    if (evidence.rowCount) {
      const result = await client.query(
        `insert into security_incidents(team,group_key,source,title,severity,summary,first_seen,occurrence_count,created_by)
 values($1,$2,$8,$3,$4,$5,$6,1,$7) returning id,status`,
        [user.team, key, title, severity, message, since, user.id, source],
      );
      incident = result.rows[0];
      const ids = [incident.id, evidence.rows[0].id];
      await client.query(
        "update security_events set incident_id=$1 where id=$2",
        ids,
      );
      await client.query(
        "insert into security_incident_events(incident_id,event_id) values($1,$2)",
        ids,
      );
    } else {
      const result = await client.query(
        "select i.id,i.status from security_events e join security_incidents i on i.id=e.incident_id and i.team=e.team where e.team=$1 and e.source=$3 and e.fingerprint=$2",
        [user.team, key, source],
      );
      incident = result.rows[0];
      if (!incident) throw Error("Missing linked incident");
    }
    await client.query("commit");
    return { ...incident, created: !!evidence.rowCount };
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
