// Notification dispatcher: polls for new agent approvals, high and critical
// incidents and AI triage awaiting approval, claims each item once in
// notification_log (safe across replicas) and sends it to every enabled
// webhook, Teams and Telegram destination subscribed to that kind of event.
// Messages carry titles and links only: no tool arguments, logs or secrets.
import { deliver } from "./settings.mjs";

const WINDOW = "1 hour"; // older items are never announced, e.g. on first start

const sources = {
  // Personal: only emailed to the automation's owner, never to shared channels.
  studio: {
    flag: "studio",
    personal: true,
    event: "studio.awaiting_approval",
    sql: `select s.id, r.title, p.email, s.stage from studio_runs s
      join studio_automations a on a.id=s.automation join people p on p.id=a.person join resources r on r.id=a.workflow
      where s.status='pending' and s.updated>now()-interval '${WINDOW}' and p.role!='disabled'
      and not exists (select 1 from notification_log n where n.source='studio' and n.ref_id=s.id)
      order by s.id limit 20`,
    message: (x, origin) => ({
      to: [x.email],
      title: `Studio run #${x.id} is waiting for your approval`,
      text: `${x.title} ${Number(x.stage) > 0 ? "finished its first stage" : "is ready to start"} and needs you to approve or reject it.`,
      url: origin + "/#Studio",
      data: { run_id: Number(x.id) },
    }),
  },
  approval: {
    flag: "approvals",
    event: "approval.requested",
    sql: `select a.id, a.tool, a.reason, r.team, p.email, g.name agent
      from agent_approvals a join agent_runs r on r.id=a.run_id join agents g on g.id=r.agent_id
      left join people p on p.id=r.person
      where a.status='pending' and a.expires_at>now() and a.created_at>now()-interval '${WINDOW}'
      and not exists (select 1 from notification_log n where n.source='approval' and n.ref_id=a.id)
      order by a.id limit 20`,
    message: (x, origin) => ({
      title: `Approval needed: ${x.agent} wants to use ${x.tool}`,
      text: `${x.reason}. Requested by ${x.email || "a deleted account"} in ${x.team}. Expires in 24 hours.`,
      url: origin + "/#Agents",
      data: { approval_id: Number(x.id), agent: x.agent, tool: x.tool, team: x.team },
    }),
  },
  incident: {
    flag: "incidents",
    event: "incident.created",
    sql: `select id, title, severity, source, team from security_incidents
      where severity in ('critical','high') and status in ('open','triaged','awaiting_approval')
      and created_at>now()-interval '${WINDOW}'
      and not exists (select 1 from notification_log n where n.source='incident' and n.ref_id=security_incidents.id)
      order by id limit 20`,
    message: (x, origin) => ({
      title: `${x.severity.toUpperCase()} incident #${x.id}: ${x.title}`,
      text: `Source ${x.source} · workspace ${x.team}.`,
      url: origin + "/#Security",
      data: { incident_id: Number(x.id), severity: x.severity, source: x.source, team: x.team },
    }),
  },
  triage: {
    flag: "triage",
    event: "triage.awaiting_approval",
    sql: `select t.id, t.incident_id, t.confidence, i.title, i.severity, t.team from security_triage t
      join security_incidents i on i.id=t.incident_id
      where t.status='pending_approval' and t.created_at>now()-interval '${WINDOW}'
      and not exists (select 1 from notification_log n where n.source='triage' and n.ref_id=t.id)
      order by t.id limit 20`,
    message: (x, origin) => ({
      title: `AI triage awaiting approval for incident #${x.incident_id}`,
      text: `${x.title} · ${x.severity} · confidence ${Math.round(Number(x.confidence) * 100)}%. Approval is recorded only; nothing is executed.`,
      url: origin + "/#Security",
      data: { triage_id: Number(x.id), incident_id: Number(x.incident_id), team: x.team },
    }),
  },
};

export function installNotifications({ rows, readAll, origin = process.env.ORIGIN || "", log = console, interval = 15000 }) {
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const destinations = await readAll(["webhook", "teams", "telegram", "smtp"]);
      for (const [source, spec] of Object.entries(sources)) {
        const subscribed = destinations.filter(
          (d) =>
            d[spec.flag] !== false &&
            (spec.personal ? d.kind === "smtp" : d.kind !== "smtp" || String(d.to || "").trim()),
        );
        for (const item of await rows(spec.sql)) {
          const msg = { event: spec.event, ...spec.message(item, origin.replace(/\/$/, "")) };
          // Claim first: a replica that loses the race skips the item.
          const claimed = await rows(
            "insert into notification_log(source,ref_id,title) values($1,$2,$3) on conflict do nothing returning ref_id",
            source, item.id, msg.title.slice(0, 300),
          );
          if (!claimed.length) continue;
          const results = await Promise.all(
            subscribed.map(async (d) => {
              try {
                return { kind: d.kind, name: d.name, status: await deliver(d.kind, d, msg) };
              } catch (e) {
                return { kind: d.kind, name: d.name, error: e.cause?.code || e.name };
              }
            }),
          );
          await rows("update notification_log set results=$3 where source=$1 and ref_id=$2", source, item.id, JSON.stringify(results));
          const failed = results.filter((r) => r.error || r.status >= 300);
          if (failed.length) log.warn("Notification delivery failed:", source, item.id, failed.map((f) => f.kind + "/" + f.name + " " + (f.error || f.status)).join(", "));
        }
      }
    } catch (e) {
      log.warn("Notification dispatcher:", e.message);
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(tick, interval);
  timer.unref();
  return { tick, stop: () => clearInterval(timer) };
}
