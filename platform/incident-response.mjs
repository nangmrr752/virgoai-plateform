import { sanitize } from "./operations.mjs";
import { gitlabCI } from "./gitlab-ci.mjs";

const eligible = `team=$1 and role!='disabled' and
 (role in ('admin','analyst') or access_grants(team,id) ? 'Security')`;

export async function responseDetails(rows, incident, user) {
  const [owners, journal, tasks] = await Promise.all([
    rows(
      "select id,email from people where " + eligible + " order by email",
      user.team,
    ),
    rows(
      `select j.id,j.action,j.body,j.created_at,p.email from incident_journal j
 join people p on p.id=j.author where j.incident_id=$1 order by j.id desc`,
      incident.id,
    ),
    rows(
      `select id,author,plan,status,created_at from incident_tasks where incident_id=$1 order by id desc`,
      incident.id,
    ),
  ]);
  return { owners, journal, tasks };
}

export function installResponse({
  app,
  pool,
  one,
  check,
  field,
  event,
  confirm,
  settings,
  incidentForUser,
}) {
  const path = "/api/security/incidents/:id/";
  function text(value, max = 2000) {
    const valueText = field(value, max);
    check(
      sanitize(valueText) === valueText,
      "Remove credentials and control characters before saving.",
      400,
    );
    return valueText;
  }
  async function change(req, action, apply) {
    const { user } = req;
    check(/^[1-9][0-9]{0,17}$/.test(req.params.id), "Invalid incident ID", 400);
    const client = await pool.connect();
    let result;
    try {
      await client.query("begin");
      const run = async (sql, ...params) =>
        (await client.query(sql, params)).rows[0];
      const i = await run(
        "select * from security_incidents where id=$1 and team=$2 for update",
        req.params.id,
        user.team,
      );
      check(i, "Incident not found in this workspace", 404);
      const actor = await run(
        "select role from people where " + eligible + " and id=$2",
        user.team,
        user.id,
      );
      check(actor, "Security access required", 403);
      const admin = actor.role === "admin";
      const done = ["closed", "resolved"].includes(i.status);
      const { body, ...extra } = await apply({ run, i, admin, done });
      const row = await run(
        "insert into incident_journal(incident_id,author,action,body) values($1,$2,$3,$4) returning id",
        i.id,
        user.id,
        action,
        body,
      );
      await client.query("commit");
      result = { ok: true, entry: row.id, ...extra };
    } catch (e) {
      await client.query("rollback");
      throw e;
    } finally {
      client.release();
    }
    await event(req, "Security", action + " · incident #" + req.params.id);
    return result;
  }

  app.post(path + "response", async (req, res) => {
    const {
      action,
      body,
      owner,
      priority,
      due,
      related,
      connection,
      deployment,
    } = req.body;
    const labels = {
      acknowledge: "Acknowledged",
      assign: "Response updated",
      note: "Investigation note",
      link: "Linked incident",
      deployment: "GitLab deployment",
      propose: "Remediation proposed",
      complete: "Remediation completed",
      cancel: "Remediation cancelled",
    };
    check(
      typeof action === "string" && Object.hasOwn(labels, action),
      "Invalid response action",
      400,
    );
    let reference;
    if (action === "deployment") {
      check(
        req.user.modules.includes("Operations"),
        "Operations access required",
        403,
      );
      await incidentForUser(req.params.id, req.user);
      field(connection, 60);
      check(
        Number.isSafeInteger(deployment) && deployment > 0,
        "Choose a deployment",
        400,
      );
      const config = await settings.read("gitlab_ci", connection);
      check(
        config?.enabled && config.team === req.user.team,
        "Project unavailable",
        404,
      );
      const found = await gitlabCI(config)
        .deployments()
        .catch(() => null);
      check(found, "Unable to verify GitLab deployment", 502);
      const d = found.find((x) => x.id === deployment);
      check(d, "Deployment unavailable. Refresh the project.", 409);
      reference = sanitize(
        [connection, "#" + d.id, d.title, d.ref, d.status, d.date].join(" · "),
      );
    }
    res.json(
      await change(req, labels[action], async ({ run, i, admin, done }) => {
        check(!done || action === "note", "Reopen the incident first", 409);
        if (action === "acknowledge") {
          if (i.acknowledged_at)
            return { body: "Already acknowledged", acknowledged: true };
          await run(
            "update security_incidents set acknowledged_by=$1,acknowledged_at=now(),next_escalation_at=null,updated_at=now() where id=$2",
            req.user.id,
            i.id,
          );
          return { body: "Acknowledged by " + req.user.email, acknowledged: true };
        }
        if (action === "assign") {
          check(admin, "Administrator access required", 403);
          check(
            owner === null || Number.isSafeInteger(owner),
            "Choose an owner",
            400,
          );
          const person =
            owner === null
              ? null
              : await run(
                  "select email from people where " + eligible + " and id=$2",
                  i.team,
                  owner,
                );
          check(
            owner === null || person,
            "Choose a Security user in this workspace",
            400,
          );
          check(
            priority === null || [1, 2, 3, 4].includes(priority),
            "Invalid priority",
            400,
          );
          check(
            due === null ||
              (typeof due === "string" && Number.isFinite(Date.parse(due))),
            "Invalid resolution deadline",
            400,
          );
          const deadline = due ? new Date(due).toISOString() : null;
          await run(
            "update security_incidents set assigned_to=$1,priority=$2,due_at=$3,next_escalation_at=case when $1::int is null then next_escalation_at else null end,updated_at=now() where id=$4",
            owner,
            priority,
            deadline,
            i.id,
          );
          return {
            body: [
              person?.email || "Unassigned",
              priority ? "P" + priority : "No priority",
              deadline ? "Due " + deadline : "No deadline",
            ].join(" · "),
          };
        }
        if (action === "link") {
          check(
            typeof related === "string" &&
              /^[1-9][0-9]{0,17}$/.test(related) &&
              related !== i.id,
            "Choose a different incident",
            400,
          );
          const link = await run(
            "select id,title,source from security_incidents where team=$1 and id=$2",
            i.team,
            related,
          );
          check(link, "Related incident not found", 404);
          return {
            body:
              "#" +
              link.id +
              " · " +
              sanitize(link.source + " · " + link.title),
          };
        }
        if (action === "deployment") return { body: reference };
        if (action === "note") return { body: text(body) };
        if (action === "propose") {
          const plan = text(body);
          const task = await run(
            "insert into incident_tasks(incident_id,author,plan) values($1,$2,$3) returning id",
            i.id,
            req.user.id,
            plan,
          );
          return { body: "#" + task.id + " · " + plan, task: task.id };
        }
        check(
          admin || i.assigned_to === req.user.id,
          "Only the owner or an administrator can record the outcome",
          403,
        );
        check(
          /^[1-9][0-9]{0,17}$/.test(String(req.body.task)),
          "Invalid task",
          400,
        );
        const outcome = text(body);
        const task = await run(
          `update incident_tasks set status=$1 where id=$2 and incident_id=$3 and
 (status='approved' or ($1='cancelled' and status='pending')) returning id`,
          action === "complete" ? "completed" : "cancelled",
          req.body.task,
          i.id,
        );
        check(task, "Task unavailable or missing approval", 409);
        return { body: "#" + task.id + " · " + outcome };
      }),
    );
  });

  app.post(path + "decision", async (req, res) => {
    check(req.user.role === "admin", "Administrator access required", 403);
    const { task, decision, note = "" } = req.body;
    check(
      /^[1-9][0-9]{0,17}$/.test(req.params.id) &&
        /^[1-9][0-9]{0,17}$/.test(String(task)),
      "Invalid request",
      400,
    );
    check(["approved", "rejected"].includes(decision), "Invalid decision", 400);
    const reason = note ? text(note, 500) : "";
    const pending = await one(
      `select t.id,t.author from incident_tasks t join security_incidents i on i.id=t.incident_id
 where i.team=$1 and i.id=$2 and t.id=$3 and t.status='pending'`,
      req.user.team,
      req.params.id,
      task,
    );
    check(pending, "Proposal no longer pending", 409);
    check(
      pending.author !== req.user.id,
      "A different administrator must review this plan",
      403,
    );
    if (decision === "approved")
      await confirm(
        req,
        "Approve remediation #" + task + " for incident #" + req.params.id,
      );
    res.json(
      await change(
        req,
        "Remediation " + decision,
        async ({ run, i, admin, done }) => {
          check(admin, "Administrator access required", 403);
          check(!done, "Incident is closed", 409);
          const updated = await run(
            "update incident_tasks set status=$1 where id=$2 and incident_id=$3 and status='pending' and author<>$4 returning id",
            decision,
            task,
            i.id,
            req.user.id,
          );
          check(updated, "Proposal no longer pending", 409);
          await run(
            "insert into review_history(source,request_id,run_id,reviewer,approved,note) values('Remediation',$1,$2,$3,$4,$5)",
            task,
            i.id,
            req.user.id,
            decision === "approved",
            reason,
          );
          return {
            body: "#" + task,
            execution: "not_executed",
          };
        },
      ),
    );
  });

  app.post(path + "status", async (req, res) => {
    const { status, resolution = "" } = req.body;
    check(
      ["open", "resolved", "closed"].includes(status),
      "Invalid incident status",
      400,
    );
    res.json(
      await change(req, "Status changed", async ({ run, i, admin }) => {
        check(admin, "Only an administrator can change incident status", 403);
        const closing = status !== "open";
        const note = closing && resolution ? text(resolution) : null;
        if (closing)
          check(
            !(await run(
              "select id from incident_tasks where incident_id=$1 and status in ('pending','approved') limit 1",
              i.id,
            )),
            "Complete or cancel outstanding remediation tasks first",
            409,
          );
        await run(
          "update security_incidents set status=$1,updated_at=now(),next_escalation_at=null,acknowledged_by=case when $2::boolean then acknowledged_by else null end,acknowledged_at=case when $2::boolean then acknowledged_at else null end,escalation_count=case when $2::boolean then escalation_count else 0 end,last_escalated_at=case when $2::boolean then last_escalated_at else null end,resolved_at=case when $2::boolean then coalesce(resolved_at,now()) else null end,resolution=case when $2::boolean then coalesce($3,resolution) else null end where id=$4",
          status,
          closing,
          note,
          i.id,
        );
        return { body: status + (note ? " · " + note : ""), status };
      }),
    );
  });
}
