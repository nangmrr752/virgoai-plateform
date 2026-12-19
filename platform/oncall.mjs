// On-call escalation: an open incident nobody has acknowledged or taken
// ownership of re-notifies the workspace channels (the same Telegram /
// webhook / email destinations as incident notifications) every ack
// timeout, up to a cap. State is DB-driven (next_escalation_at), so it
// survives restarts; due incidents are claimed with one conditional
// update, so replicas never double-send the same level.

const OPEN = ["open", "triaged", "awaiting_approval"];
const BATCH = 20;

// Settings live in workspace_notifications.config; validate/normalize here
// so the notification save path and the scheduler agree on bounds.
export function escalationSettings(config = {}) {
  const timeout = Number(config.escalation_timeout_minutes);
  const max = Number(config.escalation_max);
  return {
    enabled: config.escalation_enabled === true,
    timeoutMinutes:
      Number.isInteger(timeout) && timeout >= 1 && timeout <= 1440 ? timeout : 15,
    max: Number.isInteger(max) && max >= 1 && max <= 20 ? max : 5,
  };
}

export function validateEscalation(input = {}) {
  const out = { escalation_enabled: input.escalation_enabled === true };
  for (const [field, lo, hi, label] of [
    ["escalation_timeout_minutes", 1, 1440, "Ack timeout must be 1–1440 minutes"],
    ["escalation_max", 1, 20, "Max escalations must be 1–20"],
  ]) {
    if (input[field] === undefined || input[field] === "") continue;
    const value = Number(input[field]);
    if (!Number.isInteger(value) || value < lo || value > hi)
      throw Object.assign(Error(label), { status: 400, public: true });
    out[field] = value;
  }
  out.escalation_timeout_minutes ??= 15;
  out.escalation_max ??= 5;
  return out;
}

export function createEscalator({ rows, notifier }) {
  let running = false;

  async function tick() {
    if (running) return { armed: 0, escalated: 0 };
    running = true;
    try {
      // Arm incidents that have no schedule yet: due one timeout after
      // creation (or after the last escalation, if ownership was dropped).
      const armed = await rows(
        `update security_incidents i
         set next_escalation_at = greatest(i.created_at, coalesce(i.last_escalated_at, i.created_at))
               + make_interval(mins => coalesce((w.config->>'escalation_timeout_minutes')::int, 15))
         from workspace_notifications w
         where w.team = i.team
           and w.config->>'escalation_enabled' = 'true'
           and i.status = any($1) and i.acknowledged_at is null
           and i.assigned_to is null and i.next_escalation_at is null
           and i.escalation_count < coalesce((w.config->>'escalation_max')::int, 5)
         returning i.id`,
        OPEN,
      );
      // Claim due incidents atomically: bump the level and push the next
      // deadline out (or clear it at the cap) in the same update that
      // selects them, so a second replica sees nothing due.
      const due = await rows(
        `update security_incidents i
         set escalation_count = i.escalation_count + 1,
             last_escalated_at = now(),
             next_escalation_at = case
               when i.escalation_count + 1 >= coalesce((w.config->>'escalation_max')::int, 5)
               then null
               else now() + make_interval(mins => coalesce((w.config->>'escalation_timeout_minutes')::int, 15))
             end,
             updated_at = now()
         from workspace_notifications w
         where w.team = i.team
           and w.config->>'escalation_enabled' = 'true'
           and i.id in (
             select id from security_incidents
             where next_escalation_at <= now() and status = any($1)
               and acknowledged_at is null and assigned_to is null
             order by next_escalation_at limit $2
             for update skip locked)
           and i.status = any($1) and i.acknowledged_at is null
           and i.assigned_to is null
           and i.escalation_count < coalesce((w.config->>'escalation_max')::int, 5)
         returning i.id, i.team, i.title, i.severity, i.summary, i.source,
                   i.created_at, i.escalation_count`,
        OPEN,
        BATCH,
      );
      for (const incident of due) {
        // Sender failure is audited inside escalate(); never crash the loop.
        await notifier
          .escalate(incident.team, incident, incident.escalation_count)
          .catch(() => {});
      }
      return { armed: armed.length, escalated: due.length };
    } finally {
      running = false;
    }
  }

  function start(intervalMs = 30_000) {
    const timer = setInterval(() => tick().catch(() => {}), intervalMs);
    timer.unref();
    const initial = setTimeout(() => tick().catch(() => {}), Math.min(10_000, intervalMs));
    initial.unref();
    return timer;
  }

  return { tick, start };
}
