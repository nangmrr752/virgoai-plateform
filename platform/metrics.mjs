import { createServer } from "node:http";
import client from "@prometheus-io/client";
const metric = (Type, name, ...labelNames) =>
  new Type({
    name: "virgo_" + name,
    help: name.replaceAll("_", " "),
    labelNames,
  });
const count = (...args) => metric(client.Counter, ...args);
const time = (...args) => metric(client.Histogram, ...args);
const gauge = (...args) => metric(client.Gauge, ...args);
const http = count("http_requests_total", "route", "status"),
  duration = time("http_request_duration_seconds", "route");
const errors = count("model_errors_total", "module"),
  models = time("model_request_duration_seconds", "module");
const calls = count("mcp_calls_total", "server", "ok"),
  tools = time("mcp_call_duration_seconds", "server");
const runs = gauge("agent_runs", "status"),
  active = gauge("inference_active"),
  oldest = gauge("agent_queue_oldest_seconds"),
  pending = gauge("agent_approvals_pending"),
  backup = gauge("backup_last_success_timestamp"),
  waiting = gauge("db_pool_waiting"),
  total = gauge("db_pool_total"),
  ready = gauge("ready");
export const rejected = count("inference_rejected_total"),
  throttled = count("login_throttled_total");
export function httpMetrics(req, res, next) {
  const end = duration.startTimer();
  res.once("finish", () => {
    const route =
      typeof req.route?.path === "string" ? req.route.path : "other";
    http.inc({ route, status: String(res.statusCode) });
    end({ route });
  });
  next();
}
export function modelTimer(module) {
  const stop = models.startTimer({ module });
  return (failed) => {
    stop();
    if (failed) errors.inc({ module });
  };
}
export function toolMetric(id, ok, ms) {
  const server = String(id);
  calls.inc({ server, ok: String(ok) });
  tools.observe({ server }, ms / 1000);
}
export function serveMetrics(pool, isReady) {
  const port = Number(process.env.METRICS_PORT ?? 9464);
  if (!port) return;
  return createServer(async (req, res) => {
    if (req.method !== "GET" || req.url !== "/metrics")
      return res.writeHead(404).end();
    waiting.set(pool.waitingCount);
    total.set(pool.totalCount);
    try {
      const {
        rows: [data],
      } = await pool.query(`select
 (select count(*) from inference_leases where expires_at>now()) active,
 (select count(*) from agent_approvals where status='pending') pending,
 (select extract(epoch from now()-min(created_at)) from agent_runs where status='queued') oldest,
 (select extract(epoch from succeeded_at) from backup_runs) backup,
 (select json_object_agg(status,n) from (select status,count(*) n from agent_runs group by status) r) runs`);
      active.set(+data.active);
      pending.set(+data.pending);
      oldest.set(+data.oldest);
      backup.set(+data.backup);
      runs.reset();
      for (const [status, n] of Object.entries(data.runs || {}))
        runs.set({ status }, n);
      ready.set(Number(isReady()));
      res.setHeader("Content-Type", client.register.contentType);
      res.end(await client.register.metrics());
    } catch {
      res.writeHead(503).end();
    }
  }).listen(port);
}
