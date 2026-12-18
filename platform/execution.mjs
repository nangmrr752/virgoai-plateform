import { sanitize, connectionReader } from "./operations.mjs";

// Only aggregate evidence is retained. Never persist labels, logs or upstream errors.
export async function readEvidence(kind, reader) {
  switch (kind) {
    case "prometheus": {
      const { firing, total } = await reader.alerts();
      return firing + " firing · " + (total - firing) + " pending alerts";
    }
    case "grafana":
      return (await reader.dashboards()).length + " dashboards returned";
    case "kubernetes": {
      const { deployments, partial } = await reader.snapshot();
      if (!deployments || partial)
        throw Error("Incomplete deployment inventory");
      const ready = deployments.filter(
        (d) =>
          !d.paused &&
          d.ready === d.desired &&
          d.updated === d.desired &&
          d.available === d.desired,
      ).length;
      return (
        ready +
        " of " +
        deployments.length +
        " deployments at desired replica counts"
      );
    }
    case "gitlab_ci": {
      const [latest] = await reader.history();
      if (!latest) return "No pipelines returned";
      const status = [
        "created",
        "pending",
        "running",
        "success",
        "failed",
        "canceled",
        "skipped",
        "manual",
        "scheduled",
        "waiting_for_resource",
        "preparing",
      ].includes(latest.status)
        ? latest.status
        : "unknown";
      return "Latest pipeline #" + latest.id + " · " + status;
    }
    default:
      throw Error("Unsupported connection");
  }
}

export function installExecution({
  app,
  settings,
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
  async function sources(u) {
    if (!u.modules.includes("Operations")) return [];
    return rows(
      `select kind,name,config->>'runbookScope' as environment,updated::text revision from settings
 where enabled and config->>'team'=$1 and config->>'runbookScope'=any($2::text[])
 and kind in ('kubernetes','gitlab_ci','grafana','prometheus') order by kind,name`,
      u.team,
      environments(u),
    );
  }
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
      connectors: req.query.book ? await sources(u) : [],
      environments: environments(u),
      preview: req.query.book ? await plan(u, req.query.book) : null,
    });
  });
  app.post(path, allow("Studio"), async (req, res) => {
    const u = req.user,
      { book, environment, verification, rollback } = req.body;
    check(environments(u).includes(environment));
    let connector = null;
    if (req.body.connector != null) {
      const chosen = req.body.connector;
      connector = (await sources(u)).find(
        (c) =>
          c.environment === environment &&
          c.kind === chosen.kind &&
          c.name === chosen.name &&
          c.revision === chosen.revision,
      );
      check(connector, "Connection unavailable or changed", 409);
    }
    const draft = await plan(u, book);
    const steps = [
      ...draft.steps,
      "Verification\n" + clean(verification, 1000),
    ];
    const run = await one(
      `insert into runbook_runs(book,operator,environment,steps,rollback,connector)
 select id,$2,$3,$4::jsonb,$5,$6::jsonb from published_runbooks where id=$1 returning id`,
      draft.book,
      u.id,
      environment,
      JSON.stringify(steps),
      clean(rollback, 1000),
      connector ? JSON.stringify(connector) : null,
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
    let evidence;
    const checkpoint =
      r.connector && (r.position === 0 || r.position === r.steps.length - 1);
    if (action === "stop") {
      check(u.role === "admin");
      check(
        r.status === "active" && position === r.position,
        "Run changed",
        409,
      );
      status = "failed";
    } else if (review) {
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
        if (action === "observe" || (action === "pass" && checkpoint)) {
          check(
            checkpoint &&
              environments(u).includes(r.environment) &&
              u.modules.includes("Operations"),
          );
          const { kind, name, revision } = r.connector;
          const config = await settings.read(kind, name);
          check(
            config?.enabled &&
              config.team === u.team &&
              config.runbookScope === r.environment &&
              config.revision === revision,
            "Connection changed. Stop and request a new run.",
            409,
          );
          check(
            await one("select id from published_runbooks where id=$1", r.book),
            "Procedure withdrawn",
            409,
          );
          if (action === "observe") {
            try {
              evidence = await readEvidence(
                kind,
                connectionReader(kind, config),
              );
            } catch {
              check(
                false,
                "Read failed. Check connection health in Operations.",
                502,
              );
            }
            status = "active";
          } else {
            const last = r.history.at(-1);
            check(
              last?.action === "observe" &&
                last.position === position &&
                Date.now() - Date.parse(last.at) < 300000,
              "Collect a fresh reading before continuing.",
              409,
            );
          }
        }
        if (action === "pass") {
          check(environments(u).includes(r.environment));
          advance = true;
          status = r.position + 1 === r.steps.length ? "completed" : "active";
        }
      }
      check(status, "Invalid transition", 409);
    }
    const message =
      evidence ?? (review ? (note ? clean(note, 500) : "") : clean(note, 1000));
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
 where id=$4 and status=$5 and position=$6 and jsonb_array_length(history)=$11
 and (connector is null or $1 not in ('active','completed') or exists(
 select from settings s where s.enabled and s.kind=connector->>'kind' and s.name=connector->>'name'
 and s.updated::text=connector->>'revision' and s.config->>'team'=$9 and s.config->>'runbookScope'=environment))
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
      r.history.length,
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
