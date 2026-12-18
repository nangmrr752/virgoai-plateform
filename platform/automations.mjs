import { randomBytes, randomUUID, createHash } from "node:crypto";
import express from "express";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const pending =
  "case when approval and followup is null then 'pending' else 'queued' end";

export function installWebhook(app, { one, check, field }) {
  app.post(
    "/api/studio-hook",
    express.json({ limit: "40kb" }),
    async (req, res) => {
      const token = req
        .get("authorization")
        ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      check(token, "Invalid webhook", 401);
      const run = await one(
        `insert into studio_runs(automation,trigger_type,input,status)
 select id,'webhook',$2,${pending} from studio_automations where hook=$1 and enabled
 on conflict do nothing returning id`,
        hash(token),
        field(req.body?.input, 32000),
      );
      check(run, "Webhook unavailable or already active", 409);
      res.status(202).json({ accepted: true });
    },
  );
}
export function installAutomations({
  app,
  one,
  rows,
  check,
  allow,
  field,
  event,
  access,
  runChat,
  confirm = async () => false,
}) {
  const base = "/api/studio-automation";
  app.use(base, allow("Studio"));
  app.get(base, async (req, res) => {
    const configs = await rows(
      `select a.id,a.workflow,a.revision,a.followup,a.followup_revision,a.hours,a.due,a.enabled,a.approval,a.hook is not null as hooked,r.title,
 (r.revision<>a.revision or coalesce(f.revision<>a.followup_revision,false)) stale
 from studio_automations a join resources r on r.id=a.workflow left join resources f on f.id=a.followup where a.person=$1 order by a.id desc`,
      req.user.id,
    );
    const runs = await rows(
      `select s.id,s.status,s.trigger_type,s.stage,s.created,s.updated,s.error,r.title
 from studio_runs s join studio_automations a on s.automation=a.id join resources r on r.id=a.workflow where a.person=$1 order by (s.status='pending') desc,s.id desc limit 40`,
      req.user.id,
    );
    res.json({ configs, runs, totals: await totals(req.user.id) });
  });
  const totals = (person) =>
    one(
      `select count(*) filter (where s.status='pending')::int pending,count(*) filter (where s.status='failed')::int failed
 from studio_runs s join studio_automations a on s.automation=a.id where a.person=$1`,
      person,
    );
  const statuses = [
    "queued",
    "running",
    "pending",
    "rejected",
    "completed",
    "failed",
    "cancelled",
  ];
  const whole = (value) => {
    if (value === undefined || value === "") return null;
    check(/^[1-9][0-9]{0,9}$/.test(value), "Invalid filter", 400);
    return Number(value);
  };
  // Owner-scoped history. Ordered by id (unique) so cursors stay stable while new runs arrive.
  app.get(base + "/runs", async (req, res) => {
    const { status = "" } = req.query;
    check(status === "" || statuses.includes(status), "Invalid filter", 400);
    const workflow = whole(req.query.workflow),
      before = whole(req.query.before),
      limit = Math.min(whole(req.query.limit) || 20, 50);
    const found = await rows(
      `select s.id,s.status,s.trigger_type,s.stage,s.created,s.updated,s.error,a.workflow,r.title
 from studio_runs s join studio_automations a on s.automation=a.id join resources r on r.id=a.workflow
 where a.person=$1 and ($2::text is null or s.status=$2) and ($3::int is null or a.workflow=$3) and ($4::int is null or s.id<$4)
 order by s.id desc limit $5`,
      req.user.id,
      status || null,
      workflow,
      before,
      limit + 1,
    );
    const more = found.length > limit;
    const runs = found.slice(0, limit);
    res.json({
      runs,
      next: more ? runs.at(-1).id : null,
      totals: await totals(req.user.id),
    });
  });
  app.get(base + "/runs/:id", async (req, res) => {
    const run = await one(
      "select s.*,not studio_decider($2,a.person) as independent from studio_runs s join studio_automations a on s.automation=a.id where s.id=$1 and a.person=$2",
      req.params.id,
      req.user.id,
    );
    check(run);
    res.json(run);
  });
  app.post(base, async (req, res) => {
    const { workflow, followup, hours, approval, prompt } = req.body;
    check(
      [0, 1, 6, 24, 168].includes(hours) && typeof approval === "boolean",
      "Invalid schedule",
      400,
    );
    const item = (id) =>
      one(
        "select id,revision from resources where id=$1 and author=$2 and kind='Studio'",
        id,
        req.user.id,
      );
    const first = await item(workflow),
      last = followup ? await item(followup) : null;
    check(
      first && (!followup || (last && first.id !== last.id)),
      "Select your own distinct workflows",
      400,
    );
    const result = await one(
      `insert into studio_automations as a(person,workflow,revision,followup,followup_revision,prompt,hours,due,approval)
 values($1,$2,$3,$4,$5,$6,$7,case when $7::int>0 then now()+make_interval(hours=>$7::int) end,$8)
 on conflict(person,workflow) do update set revision=excluded.revision,followup=excluded.followup,followup_revision=excluded.followup_revision,prompt=excluded.prompt,hours=excluded.hours,due=excluded.due,approval=excluded.approval,hook=null,enabled=true
 where not exists(select 1 from studio_runs where automation=a.id and status in ('pending','running','queued')) returning id`,
      req.user.id,
      first.id,
      first.revision,
      last?.id,
      last?.revision,
      field(prompt, 32000),
      hours,
      approval,
    );
    check(
      result,
      "Finish or cancel the active run before replacing this automation",
      409,
    );
    await event(req, "Studio", "Configured automation");
    res.json(result);
  });
  app.post(base + "/:id", async (req, res) => {
    const { action } = req.body,
      args = [req.params.id, req.user.id];
    let result, token;
    if (action === "cancel") {
      // Atomic owner and status check; races with claim and approval are decided by the row lock.
      // Allowed while paused so a queued run can be withdrawn without resuming execution.
      result = await one(
        `update studio_runs s set status='cancelled',updated=now() from studio_automations a where a.id=s.automation and s.id=$1 and a.person=$2 and s.status in ('queued','pending') returning s.id`,
        ...args,
      );
      if (!result) {
        const run = await one(
          "select s.status from studio_runs s join studio_automations a on s.automation=a.id where s.id=$1 and a.person=$2",
          ...args,
        );
        check(run, "Run not found", 404);
        check(
          run.status !== "running",
          "A worker already started this run. The running stage will finish and cannot be cancelled.",
          409,
        );
        check(false, "This run is already " + run.status + ".", 409);
      }
    } else if (action === "approve" || action === "reject") {
      const note = req.body.note ?? "";
      check(typeof note === "string" && note.length <= 500, "Invalid review note", 400);
      const pendingRun = await one(
        "select s.id from studio_runs s join studio_automations a on s.automation=a.id where s.id=$1 and studio_decider($2,a.person) and s.status='pending'",
        ...args,
      );
      check(pendingRun, "Action unavailable or run already active", 409);
      if (action === "approve") await confirm(req, "Approve Studio run #" + args[0]);
      result = await one(
        `with decided as (
          update studio_runs s set status=$3,updated=now()
          from studio_automations a
          where a.id=s.automation and s.id=$1 and studio_decider($2,a.person)
            and s.status='pending' and (a.enabled or $3='rejected') returning s.id
        )
        insert into review_history(source,request_id,run_id,reviewer,approved,note)
        select 'Studio',id,id,$2,$3='queued',$4 from decided returning run_id`,
        ...args, action === "approve" ? "queued" : "rejected", note.trim(),
      );
    } else if (action === "run") {
      result = await one(
        `insert into studio_runs(automation,trigger_type,input,status) select id,'manual',prompt,${pending} from studio_automations where id=$1 and person=$2 and enabled on conflict do nothing returning id`,
        ...args,
      );
    } else if (action === "rotate" || action === "revoke") {
      if (action === "rotate") token = randomBytes(32).toString("hex");
      result = await one(
        "update studio_automations set hook=$3 where id=$1 and person=$2 returning id",
        ...args,
        token ? hash(token) : null,
      );
    } else if (action === "pause" || action === "resume") {
      result = await one(
        "update studio_automations set enabled=$3 where id=$1 and person=$2 returning id",
        ...args,
        action === "resume",
      );
    }
    check(result, "Action unavailable or run already active", 409);
    await event(req, "Studio", "Automation " + action + (result.run_id ? " #" + result.run_id : ""));
    res.json({ ok: true, token });
  });

  async function tick() {
    await rows(
      "update studio_runs set status='failed',error='Worker timeout',updated=now() where status='running' and updated<now()-interval '5 minutes'",
    );
    await rows(`with due as (update studio_automations set due=now()+make_interval(hours=>hours) where enabled and due<=now() returning *)
 insert into studio_runs(automation,trigger_type,input,status) select id,'schedule',prompt,${pending} from due on conflict do nothing`);
    const job =
      await one(`update studio_runs set status='running',updated=now() where id=(
 select s.id from studio_runs s join studio_automations a on a.id=s.automation where s.status='queued' and a.enabled order by s.updated limit 1 for update of s skip locked) returning *`);
    if (!job) return;
    try {
      const config = await one(
        "select a.*,p.role,p.team,access_grants(p.team,p.id) grants from studio_automations a join people p on p.id=a.person where a.id=$1",
        job.automation,
      );
      check(
        config?.enabled &&
          config.role !== "disabled" &&
          access(config.role,config.grants).includes("Studio"),
      );
      const resource = job.stage ? config.followup : config.workflow;
      const revision = job.stage ? config.followup_revision : config.revision;
      const output = await runChat({
        user: { id: config.person, role: config.role, team: config.team },
        params: { mod: "Studio" },
        body: {
          resource,
          thread: randomUUID(),
          prompt: job.stage ? job.output : job.input,
        },
        automationRevision: revision,
      });
      const more = !job.stage && config.followup;
      await rows(
        "update studio_runs set status=$2,output=$3,stage=$4,updated=now() where id=$1 and status='running'",
        job.id,
        more ? (config.approval ? "pending" : "queued") : "completed",
        output,
        more ? 1 : job.stage,
      );
    } catch (e) {
      await rows(
        "update studio_runs set status='failed',updated=now(),error=$2 where id=$1 and status='running'",
        job.id,
        e.public ? e.message : "Workflow unavailable or execution failed",
      );
    }
  }
  let work;
  const timer = setInterval(() => {
    if (!work)
      work = tick()
        .catch(() => console.error("Studio worker failed"))
        .finally(() => {
          work = null;
        });
  }, 2000).unref();
  return () => {
    clearInterval(timer);
    return work;
  };
}
