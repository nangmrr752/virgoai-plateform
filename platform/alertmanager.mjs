import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import express from "express";
import { sanitize } from "./operations.mjs";
import { incidentSeverity } from "./monitoring.mjs";

// Alertmanager push ingestion: firing alerts become Security incidents without
// anyone opening the Operations dashboard. One webhook token per workspace,
// stored only as a SHA-256 hash (same pattern as Studio webhook hooks).
// Alertmanager sends it as `Authorization: Bearer <token>` via the receiver's
// http_config. The token identifies the workspace; alerts can never cross it.

const hash = (value) => createHash("sha256").update(value).digest("hex");
const TOKEN = /^Bearer (virgo_am_[0-9a-f]{64})$/;
const MAX_ALERTS = 100;
const RANK = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
const OPEN = ["open", "triaged", "awaiting_approval"];

function cleanMap(value, maxEntries) {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > maxEntries) return null;
  const out = {};
  for (const [key, item] of entries) {
    if (typeof item !== "string" || key.length > 80 || item.length > 500)
      return null;
    out[key] = sanitize(item).slice(0, 200);
  }
  return out;
}

function stamp(value) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    return undefined;
  const date = new Date(value);
  // Alertmanager sends a zero time for endsAt while an alert is firing.
  return date.getTime() > 0 ? date : null;
}

// Validate and normalize an Alertmanager webhook payload (version 4).
// Returns null for anything malformed; never throws on attacker input.
export function alertmanagerAlerts(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.version !== undefined && body.version !== "4") return null;
  if (!Array.isArray(body.alerts) || !body.alerts.length) return null;
  if (body.alerts.length > MAX_ALERTS) return null;
  const receiver =
    typeof body.receiver === "string" ? sanitize(body.receiver).slice(0, 80) : "";
  const alerts = [];
  for (const alert of body.alerts) {
    if (!alert || typeof alert !== "object" || Array.isArray(alert))
      return null;
    const status = alert.status ?? body.status;
    if (!["firing", "resolved"].includes(status)) return null;
    if (
      typeof alert.fingerprint !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(alert.fingerprint)
    )
      return null;
    const labels = cleanMap(alert.labels, 30);
    const annotations = cleanMap(alert.annotations, 10);
    const startsAt = stamp(alert.startsAt);
    const endsAt = stamp(alert.endsAt);
    if (!labels || !annotations || startsAt === undefined || endsAt === undefined)
      return null;
    let generator = "";
    if (typeof alert.generatorURL === "string" && alert.generatorURL.length <= 500) {
      try {
        const url = new URL(alert.generatorURL);
        if (["http:", "https:"].includes(url.protocol) && !url.username)
          generator = url.href;
      } catch {}
    }
    const name = labels.alertname || "Firing alert";
    alerts.push({
      status,
      fingerprint: alert.fingerprint,
      labels,
      annotations,
      startsAt,
      endsAt,
      generator,
      receiver,
      name,
      severity: incidentSeverity(labels.severity || ""),
      title: sanitize("Alertmanager · " + (annotations.summary || name)).slice(0, 220),
      summary: sanitize(
        annotations.description ||
          annotations.summary ||
          [name, labels.instance, labels.severity].filter(Boolean).join(" · "),
      ).slice(0, 2000),
    });
  }
  return alerts;
}

export function installAlertmanagerWebhook(app, { pool, one, check, notify }) {
  const path = "/api/webhooks/alertmanager";

  // Shared fixed-window limit (login_attempts), so replicas agree.
  async function limited(key, max) {
    const { count } = await one(
      `insert into login_attempts values ($1, now(), 1)
       on conflict (key) do update set
         (window_start, count) = (select
           case when expired then now() else login_attempts.window_start end,
           case when expired then 1 else login_attempts.count + 1 end
           from (select login_attempts.window_start <= now() - interval '60 seconds' as expired) w)
       returning count`,
      key,
    );
    return count > max;
  }

  async function audit(team, action) {
    await one(
      "insert into audit_log(person,team,module,action) values(null,$1,'Operations',$2) returning id",
      team,
      action.slice(0, 240),
    ).catch(() => {});
  }

  app.post(path, express.json({ limit: "256kb" }), async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    check(!(await limited("alertmanager:" + ip, 120)), "Too many webhook deliveries. Wait one minute.", 429);
    const token = req.get("authorization")?.match(TOKEN)?.[1];
    const hook = token
      ? await one(
          "select team,token_hash from alertmanager_webhooks where token_hash=$1",
          hash(token),
        )
      : null;
    const valid =
      hook &&
      timingSafeEqual(Buffer.from(hash(token)), Buffer.from(hook.token_hash));
    if (!valid) {
      // Audit rejections at most once per address per minute; never log tokens.
      if (!(await limited("alertmanager-rejected:" + ip, 1)))
        await audit("unknown", "Alertmanager webhook rejected (invalid token)");
      check(false, "Invalid webhook token", 401);
    }
    const alerts = alertmanagerAlerts(req.body);
    check(alerts, "Invalid Alertmanager payload", 400);
    const { counts, events } = await deliver(pool, hook.team, alerts);
    // Fire-and-forget: notification failure never fails the delivery.
    Promise.resolve(notify?.(hook.team, events)).catch(() => {});
    await one(
      "update alertmanager_webhooks set last_used_at=now() where team=$1 returning team",
      hook.team,
    );
    await audit(
      hook.team,
      `Alertmanager webhook · created ${counts.created} · updated ${counts.updated} · resolved ${counts.resolved} · ignored ${counts.ignored}`,
    );
    res.json({ ok: true, ...counts });
  });

}

export function installAlertmanagerAdmin(app, { one, check, allow, event, origin }) {
  const path = "/api/webhooks/alertmanager";
  // Management: Operations users see status; only workspace admins change it.
  const base = "/api/operations/alertmanager";
  app.get(base, allow("Operations"), async (req, res) => {
    const hook = await one(
      "select created_at,updated_at,last_used_at from alertmanager_webhooks where team=$1",
      req.user.team,
    );
    res.json({
      configured: !!hook,
      admin: req.user.role === "admin",
      endpoint: origin + path,
      created_at: hook?.created_at || null,
      updated_at: hook?.updated_at || null,
      last_used_at: hook?.last_used_at || null,
    });
  });
  app.post(base, allow("Operations"), async (req, res) => {
    check(req.user.role === "admin", "Administrator access required", 403);
    const action = req.body?.action;
    check(
      ["generate", "rotate", "revoke"].includes(action),
      "Invalid action",
      400,
    );
    const existing = await one(
      "select team from alertmanager_webhooks where team=$1",
      req.user.team,
    );
    if (action === "revoke") {
      check(existing, "No Alertmanager webhook is configured", 409);
      await one(
        "delete from alertmanager_webhooks where team=$1 returning team",
        req.user.team,
      );
      await event(req, "Operations", "Revoked Alertmanager webhook token");
      return res.json({ ok: true, configured: false });
    }
    check(
      action === "generate" ? !existing : existing,
      action === "generate"
        ? "A token already exists. Rotate it instead."
        : "No token exists yet. Generate one first.",
      409,
    );
    const token = "virgo_am_" + randomBytes(32).toString("hex");
    await one(
      `insert into alertmanager_webhooks(team,token_hash,created_by) values($1,$2,$3)
       on conflict(team) do update set token_hash=excluded.token_hash,created_by=excluded.created_by,updated_at=now()
       returning team`,
      req.user.team,
      hash(token),
      req.user.id,
    );
    await event(
      req,
      "Operations",
      (action === "generate" ? "Generated" : "Rotated") +
        " Alertmanager webhook token",
    );
    // Shown once; only the hash is stored.
    res.json({ ok: true, configured: true, token });
  });
}

// Apply one delivery in a single transaction. Firing alerts dedupe by
// fingerprint: repeat deliveries update the open incident's last-seen time
// (occurrence_count counts distinct episodes, i.e. fingerprint + startsAt).
// A resolved alert auto-resolves its incident only while it is still open and
// unassigned; once a person owns or triages it, resolution is recorded as
// evidence and the incident stays open for them to close.
async function deliver(pool, team, alerts) {
  const counts = { created: 0, updated: 0, resolved: 0, ignored: 0 };
  const events = [];
  const client = await pool.connect();
  try {
    await client.query("begin");
    const run = async (sql, ...params) =>
      (await client.query(sql, params)).rows[0];
    for (const alert of alerts) {
      const group = "alertmanager:" + alert.fingerprint;
      const episode =
        group + ":" + (alert.startsAt ? alert.startsAt.toISOString() : "");
      const resource = {
        fingerprint: alert.fingerprint,
        receiver: alert.receiver,
        labels: alert.labels,
        annotations: alert.annotations,
        generatorURL: alert.generator,
        startsAt: alert.startsAt,
        endsAt: alert.endsAt,
      };
      if (alert.status === "resolved") {
        const incident = await run(
          "select * from security_incidents where team=$1 and group_key=$2 and status=any($3) order by id desc limit 1 for update",
          team,
          group,
          OPEN,
        );
        if (!incident) {
          counts.ignored++;
          continue;
        }
        await run(
          `insert into security_events(team,incident_id,source,fingerprint,occurred_at,severity,category,summary,message,resource)
           values($1,$2,'Alertmanager',$3,$4,$5,'Monitoring',$6,$7,$8)
           on conflict(team,source,fingerprint) do update set last_seen=now() returning id`,
          team,
          incident.id,
          episode + ":resolved",
          alert.endsAt,
          alert.severity,
          alert.title,
          "Alertmanager reported this alert resolved.",
          resource,
        );
        if (incident.status === "open" && !incident.assigned_to) {
          await run(
            `update security_incidents set status='resolved',resolved_at=coalesce($1,now()),
             resolution='Auto-resolved by Alertmanager (alert resolved)',next_escalation_at=null,updated_at=now() where id=$2`,
            alert.endsAt,
            incident.id,
          );
          counts.resolved++;
          events.push({ kind: "resolved", incident, alert });
        } else counts.updated++;
        continue;
      }
      const evidence = await run(
        `insert into security_events(team,source,fingerprint,occurred_at,severity,category,summary,message,resource)
         values($1,'Alertmanager',$2,$3,$4,'Monitoring',$5,$6,$7)
         on conflict(team,source,fingerprint) do nothing returning id`,
        team,
        episode,
        alert.startsAt,
        alert.severity,
        alert.title,
        alert.summary,
        resource,
      );
      if (!evidence) {
        // Same episode delivered again (repeat interval or retry): refresh
        // last-seen only, so retries stay idempotent.
        const linked = await run(
          `select i.id,i.status from security_events e
           join security_incidents i on i.id=e.incident_id and i.team=e.team
           where e.team=$1 and e.source='Alertmanager' and e.fingerprint=$2`,
          team,
          episode,
        );
        await run(
          "update security_events set last_seen=now() where team=$1 and source='Alertmanager' and fingerprint=$2",
          team,
          episode,
        );
        if (linked && OPEN.includes(linked.status)) {
          await run(
            "update security_incidents set last_seen=now(),updated_at=now() where id=$1",
            linked.id,
          );
          counts.updated++;
        } else counts.ignored++;
        continue;
      }
      let incident = await run(
        `insert into security_incidents(team,group_key,source,title,severity,summary,first_seen,last_seen,occurrence_count)
         values($1,$2,'Alertmanager',$3,$4,$5,coalesce($6,now()),now(),1)
         on conflict (team,group_key) where status in ('open','triaged','awaiting_approval')
         do nothing returning id`,
        team,
        group,
        alert.title,
        alert.severity,
        alert.summary,
        alert.startsAt,
      );
      if (incident) {
        counts.created++;
        events.push({
          kind: "created",
          incident: { id: incident.id, title: alert.title, severity: alert.severity, summary: alert.summary },
          alert,
        });
      }
      else {
        // A new episode of an alert whose incident is still open.
        incident = await run(
          "select id,severity from security_incidents where team=$1 and group_key=$2 and status=any($3) order by id desc limit 1 for update",
          team,
          group,
          OPEN,
        );
        await run(
          `update security_incidents set occurrence_count=occurrence_count+1,last_seen=now(),updated_at=now(),
           severity=case when $1 then $2 else severity end,title=$3,summary=$4 where id=$5`,
          RANK[alert.severity] > RANK[incident.severity],
          alert.severity,
          alert.title,
          alert.summary,
          incident.id,
        );
        counts.updated++;
      }
      await run("update security_events set incident_id=$1 where id=$2", incident.id, evidence.id);
      await run(
        "insert into security_incident_events(incident_id,event_id) values($1,$2) on conflict do nothing",
        incident.id,
        evidence.id,
      );
    }
    await client.query("commit");
    return { counts, events };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
