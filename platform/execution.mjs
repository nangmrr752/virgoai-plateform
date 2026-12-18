import { sanitize } from "./operations.mjs";

export function installExecution({
  app,
  allow,
  check,
  one,
  rows,
  field,
  event,
  confirm,
}) {
  const path = "/api/executions";
  const environments = (u) =>
    ["Staging", "Production"].filter(
      (e) => u.role === "admin" || u.grants.includes("Runbook" + e),
    );
  function clean(v, max) {
    const s = field(v, max);
    check(sanitize(s) === s, "Remove credentials and control characters", 400);
    return s;
  }
  async function plan(user, id) {
    const b = await one(
      "select id,title,version,body from published_runbooks where team=$1 and id=$2",
      user.team,
      field(String(id), 18),
    );
    check(b, "Procedure no longer available", 409);
    return {
      book: b.id,
      title: b.title,
      version: b.version,
      steps: b.body
        .split(/\n\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }
  app.get(path, allow("Studio"), async (req, res) => {
    const u = req.user;
    const runs = await rows(
      `select r.*,b.title,b.version,p.email,live.id is not null as current_version from runbook_runs r
 join runbook_versions b on b.id=r.book join people p on p.id=r.operator left join published_runbooks live on live.id=r.book
 where b.team=$1 and (r.operator=$2 or $3) order by (r.status in ('pending','active','failed')) desc,r.id desc limit 100`,
      u.team,
      u.id,
      u.role === "admin",
    );
    res.json({
      runs,
      environments: environments(u),
      preview: req.query.book ? await plan(u, req.query.book) : null,
    });
  });
  app.post(path, allow("Studio"), async (req, res) => {
    const u = req.user,
      { book, environment, verification, rollback } = req.body;
    check(environments(u).includes(environment));
    const draft = await plan(u, book);
    const steps = [
      ...draft.steps,
      "Verification\n" + clean(verification, 1000),
    ];
    const run = await one(
      `insert into runbook_runs(book,operator,environment,steps,rollback)
 select id,$2,$3,$4::jsonb,$5 from published_runbooks where id=$1 returning id`,
      draft.book,
      u.id,
      environment,
      JSON.stringify(steps),
      clean(rollback, 1000),
    );
    check(run, "Procedure changed", 409);
    await event(
      req,
      "Studio",
      "Requested " + environment + " execution #" + run.id,
    );
    res.status(201).json(run);
  });
  app.post(path + "/:id", allow("Studio"), async (req, res) => {
    const u = req.user,
      { action, position, note } = req.body;
    const r = await one(
      "select r.* from runbook_runs r join runbook_versions b on b.id=r.book where r.id=$1 and b.team=$2",
      req.params.id,
      u.team,
    );
    check(r, "Unknown execution", 404);
    const review = ["approve", "reject"].includes(action);
    let status,
      advance = false;
    if (review) {
      check(u.role === "admin" && r.operator !== u.id);
      check(r.status === "pending", "Already reviewed", 409);
      status = action === "approve" ? "active" : "rejected";
      if (status === "active")
        await confirm(req, "Approve " + r.environment + " execution #" + r.id);
    } else {
      check(r.operator === u.id);
      check(position === r.position, "Refresh this run", 409);
      if (action === "cancel" && r.status === "pending") status = "cancelled";
      if (action === "rollback" && r.status === "failed")
        status = "rolled_back";
      if (r.status === "active") {
        if (action === "fail") status = "failed";
        if (action === "pass") {
          check(environments(u).includes(r.environment));
          advance = true;
          status = r.position + 1 === r.steps.length ? "completed" : "active";
        }
      }
      check(status, "Invalid transition", 409);
    }
    const message = review ? (note ? clean(note, 500) : "") : clean(note, 1000);
    const record = {
      action,
      position: r.position,
      actor: u.id,
      at: new Date(),
      note: review ? "" : message,
    };
    const result = await one(
      `with changed as (
 update runbook_runs set status=$1,position=position+$2,history=history||$3::jsonb
 where id=$4 and status=$5 and position=$6
 and ($1 not in ('active','completed') or exists(select from published_runbooks where id=book))
 and (not $7::boolean or exists(select from people where id=$8 and role='admin' and team=$9))
 returning id
 ), decision as (insert into review_history(source,request_id,run_id,reviewer,approved,note)
 select 'Execution',id,id,$8,$1='active',$10 from changed where $7)
 select id from changed`,
      status,
      advance ? 1 : 0,
      JSON.stringify([record]),
      r.id,
      r.status,
      r.position,
      review,
      u.id,
      u.team,
      review ? message : "",
    );
    check(
      result,
      "Execution or published version changed. Refresh to continue.",
      409,
    );
    await event(
      req,
      "Studio",
      r.environment +
        " execution #" +
        r.id +
        " · " +
        action +
        " · step " +
        (r.position + 1),
    );
    res.json({ status });
  });
}
