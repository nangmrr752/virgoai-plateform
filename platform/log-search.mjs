import { createHash } from "node:crypto";
import { recordEvidence } from "./monitoring.mjs";

const fields = [
  "@timestamp",
  "message",
  "log.level",
  "level",
  "service.name",
  "service",
  "host.name",
  "host",
  "kubernetes.pod.name",
  "kubernetes.namespace",
  "trace.id",
  "ci.pipeline.id",
  "pipeline_id",
  "trace_id",
  "app",
  "pod",
  "namespace",
  "hostname",
];
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
function normalize(raw, clean) {
  const pick = (...names) => {
    for (const name of names) {
      const value = raw[name] ?? name.split(".").reduce((v, k) => v?.[k], raw);
      if (typeof value === "string" || typeof value === "number")
        return clean(String(value)).slice(0, 160);
    }
    return "";
  };
  const message =
    typeof raw.message === "string"
      ? clean(raw.message.replace(/\x1b\[[0-9;]*m/g, "")).slice(0, 2000)
      : "";
  const level =
    pick("log.level", "level", "severity") ||
    message.match(
      /\b(error|fatal|panic|warn(?:ing)?|info|debug|exception)\b/i,
    )?.[1] ||
    "unknown";
  return {
    message,
    level: level.toLowerCase(),
    service: pick("service.name", "service", "service_name", "app", "job"),
    host: pick("host.name", "host", "hostname", "instance"),
    pod: pick("kubernetes.pod.name", "pod"),
    namespace: pick("kubernetes.namespace", "namespace"),
    trace: pick("trace.id", "trace_id"),
    pipeline: pick("ci.pipeline.id", "pipeline_id"),
  };
}
export function logReader(s, clean, request = fetch) {
  const origin = new URL(s.endpoint);
  const loki = s.provider === "Loki";
  const selector = /^([a-zA-Z_][a-zA-Z0-9_]*)=([\w./:-]{1,180})$/.exec(s.scope);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    !s.token ||
    !["Bearer", "ApiKey", "Basic"].includes(s.auth) ||
    !["Elasticsearch", "OpenSearch", "Loki"].includes(s.provider) ||
    (loki ? !selector : !/^[a-z0-9][a-z0-9._-]{0,150}\*?$/.test(s.scope))
  )
    throw Error("Invalid log source");
  async function search({ minutes, term = "", end = Date.now() }) {
    if (
      ![15, 60, 360, 1440].includes(minutes) ||
      typeof term !== "string" ||
      term.length > 100 ||
      !Number.isSafeInteger(end)
    )
      throw Error("Invalid search");
    const start = end - minutes * 60000;
    const url = new URL(
      loki ? "/loki/api/v1/query_range" : "/" + s.scope + "/_search",
      origin,
    );
    const opts = {
      method: loki ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: s.auth + " " + s.token,
        accept: "application/json",
      },
    };
    if (loki) {
      const query =
        "{" +
        selector[1] +
        "=" +
        JSON.stringify(selector[2]) +
        "}" +
        (term ? " |= " + JSON.stringify(term) : "");
      url.search = new URLSearchParams({
        query,
        limit: 100,
        direction: "backward",
        start: start + "000000",
        end: end + "000000",
      });
    } else {
      const filter = [
        {
          range: {
            "@timestamp": { gte: start, lte: end, format: "epoch_millis" },
          },
        },
      ];
      if (term) filter.push({ match_phrase: { message: term } });
      opts.headers["content-type"] = "application/json";
      opts.body = JSON.stringify({
        size: 100,
        timeout: "8s",
        track_total_hits: false,
        _source: fields,
        sort: [{ "@timestamp": "desc" }],
        query: { bool: { filter } },
      });
    }
    const res = await request(url, opts);
    if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
      await res.body?.cancel();
      throw Error("Unavailable");
    }
    let body = "";
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      body += chunk;
      if (body.length > 3000000) throw Error("Response too large");
    }
    const data = JSON.parse(body),
      out = [];
    function add(time, identity, raw) {
      if (
        !Number.isFinite(time) ||
        time < start ||
        time > end ||
        out.length >= 100
      )
        return;
      const row = normalize(raw, clean);
      if (!row.message) return;
      out.push({
        ...row,
        time,
        key: digest([origin.origin, s.provider, s.scope, identity, time, row]),
      });
    }
    if (loki) {
      if (data.status !== "success" || data.data?.resultType !== "streams")
        throw Error("Invalid streams");
      for (const { stream, values } of data.data.result) {
        for (const [ns, line] of values) {
          if (typeof line !== "string") continue;
          let parsed;
          if (line.startsWith("{")) {
            try {
              parsed = JSON.parse(line);
            } catch {}
          }
          add(
            Number(String(ns).slice(0, -6)),
            [ns, Object.entries(stream).sort()],
            {
              ...stream,
              ...parsed,
              message:
                typeof parsed?.message === "string" ? parsed.message : line,
            },
          );
        }
      }
    } else {
      if (
        data.timed_out ||
        data._shards?.failed ||
        !Array.isArray(data.hits?.hits)
      )
        throw Error("Incomplete search");
      for (const hit of data.hits.hits) {
        const raw = hit._source;
        if (!raw) continue;
        const time = raw["@timestamp"];
        add(
          typeof time === "number" ? time : Date.parse(time),
          [hit._index, hit._id],
          raw,
        );
      }
    }
    return out.sort((a, b) => b.time - a.time);
  }
  return { search, test: () => search({ minutes: 15 }) };
}

export const canSearch = (user) =>
  user.role === "admin" || user.grants.includes("LogSearch");
export function installSearch({
  app,
  base,
  resolve,
  check,
  allow,
  event,
  pool,
  sanitize,
}) {
  const route = base + "/log-search";
  app.use(route, (req, res, next) => {
    check(canSearch(req.user), "Log search permission required", 403);
    next();
  });
  async function read(req, end) {
    const { term = "", minutes } = req.body || {};
    check(
      [15, 60, 360, 1440].includes(minutes) &&
        typeof term === "string" &&
        term.length <= 100 &&
        !/[\x00-\x1f]/.test(term),
      "Invalid search",
      400,
    );
    check(sanitize(term) === term, "Remove credentials from your search", 400);
    const reader = await resolve(req, "log_search");
    check(reader, "Log source unavailable in this workspace", 404);
    try {
      return await reader.search({ minutes, term, end });
    } catch {
      check(
        false,
        "Cannot read logs. Check access, scope and response size.",
        502,
      );
    }
  }
  app.post(route, async (req, res) => {
    const end = Date.now();
    const items = await read(req, end);
    await event(
      req,
      "Operations",
      "Searched logs · " +
        req.query.connection +
        " · " +
        items.length +
        " results",
    );
    res.json({ items, end });
  });
  app.post(route + "/incident", allow("Security"), async (req, res) => {
    const { key, end } = req.body || {};
    check(
      Number.isSafeInteger(end) &&
        end <= Date.now() &&
        Date.now() - end < 900000 &&
        typeof key === "string" &&
        /^[a-f0-9]{64}$/.test(key),
      "Search expired. Search again.",
      409,
    );
    const items = await read(req, end);
    const row = items.find((x) => x.key === key);
    check(row, "Evidence changed. Search again.", 409);
    const name = req.query.connection;
    const result = await recordEvidence(pool, req.user, {
      source: "Log search",
      category: "Log",
      key: "log:" + key,
      title: "Log · " + (row.service || row.host || name),
      severity: "medium",
      since: new Date(row.time),
      message: row.message,
      resource: {
        connection: name,
        service: row.service,
        host: row.host,
        pod: row.pod,
        namespace: row.namespace,
        pipeline: row.pipeline,
        trace: row.trace,
        level: row.level,
      },
    });
    await event(
      req,
      "Security",
      (result.created ? "Created" : "Located") +
        " incident #" +
        result.id +
        " from log search · " +
        name,
    );
    res.json(result);
  });
}
