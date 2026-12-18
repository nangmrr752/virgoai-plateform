import { sanitize } from "./operations.mjs";

const terms = (text) =>
  [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) || [])]
    .slice(0, 16)
    .join(" | ");
export async function matchingBooks(rows, team, query) {
  const search = terms(query);
  if (!search) return [];
  return rows(
    `select title||' · Runbook v'||version as title,title||E'\\n'||body as body
 from published_runbooks, to_tsquery('simple',$2) q where team=$1
 and to_tsvector('simple',title||' '||body) @@ q
 order by ts_rank(to_tsvector('simple',title||' '||body),q) desc,decided_at desc limit 10`,
    team,
    search,
  );
}

export function installRunbooks({
  app,
  allow,
  check,
  one,
  rows,
  field,
  event,
  confirm,
}) {
  const base = "/api/runbooks";
  const editor = allow("Security");
  function safe(value, max) {
    const text = field(value, max);
    check(
      sanitize(text) === text,
      "Remove credentials or unsupported control characters before sharing.",
      400,
    );
    return text;
  }
  async function source(req) {
    check(/^[1-9][0-9]{0,17}$/.test(req.params.id), "Invalid incident", 400);
    const i = await one(
      "select id,title,status,resolution from security_incidents where id=$1 and team=$2",
      req.params.id,
      req.user.team,
    );
    check(i, "Incident unavailable", 404);
    return i;
  }
  app.get(base, allow("Knowledge"), async (req, res) => {
    const query =
      typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    res.json(
      await rows(
        `select id,title,body,version,decided_at from published_runbooks
 where team=$1 and strpos(lower(title||' '||body),lower($2))>0
 order by decided_at desc limit 100`,
        req.user.team,
        query,
      ),
    );
  });
  app.get(base + "/incident/:id", editor, async (req, res) => {
    const i = await source(req);
    const team = req.user.team;
    const query =
      typeof req.query.q === "string" && req.query.q.trim()
        ? req.query.q.slice(0, 100)
        : i.title;
    const search = terms(query);
    const history = await rows(
      "select id,version,title,body,status,created_at,decided_at from runbook_versions where team=$1 and incident_id=$2 order by version desc",
      team,
      i.id,
    );
    const similar = search
      ? await rows(
          `select id,title,resolution from security_incidents,to_tsquery('simple',$3) q
 where team=$1 and id<>$2 and status in ('resolved','closed') and to_tsvector('simple',title||' '||coalesce(resolution,'')) @@ q
 order by ts_rank(to_tsvector('simple',title||' '||coalesce(resolution,'')),q) desc,updated_at desc limit 5`,
          team,
          i.id,
          search,
        )
      : [];
    res.json({
      history,
      similar,
      books: await matchingBooks(rows, team, query),
    });
  });
  app.post(base + "/incident/:id", editor, async (req, res) => {
    const i = await source(req);
    const { action, version } = req.body;
    check(
      ["draft", "pending"].includes(action) &&
        Number.isSafeInteger(version) &&
        version >= 0,
      "Invalid version",
      400,
    );
    const title = safe(req.body.title, 120),
      body = safe(req.body.body, 12000);
    const saved = await one(
      `insert into runbook_versions(incident_id,team,version,title,body,author,status)
 select i.id,i.team,$3::int+1,$4,$5,$6,$7 from security_incidents i
 where i.id=$1 and i.team=$2 and i.status in ('resolved','closed')
 and $3=coalesce((select max(version) from runbook_versions where incident_id=i.id),0)
 and not exists(select 1 from runbook_versions where incident_id=i.id and status='pending')
 on conflict do nothing returning id,version,status`,
      i.id,
      req.user.team,
      version,
      title,
      body,
      req.user.id,
      action,
    );
    check(
      saved,
      "Incident must be resolved with no pending review. Refresh to check the latest version.",
      409,
    );
    await event(
      req,
      "Knowledge",
      "Runbook " + action + " · incident #" + i.id + " v" + saved.version,
    );
    res.status(201).json(saved);
  });
  app.post(base + "/review/:id", editor, async (req, res) => {
    check(req.user.role === "admin", "Administrator access required", 403);
    const { decision, note = "" } = req.body;
    check(
      ["approved", "rejected", "retired"].includes(decision) &&
        /^[1-9][0-9]{0,17}$/.test(req.params.id),
      "Invalid decision",
      400,
    );
    const { id, team } = req.user;
    if (decision === "retired") {
      const retired = await one(
        "update runbook_versions set status='retired' where id=$1 and team=$2 and id in (select id from published_runbooks where team=$2) returning id",
        req.params.id,
        team,
      );
      check(retired, "Publication unavailable", 409);
      await event(req, "Knowledge", "Retired runbook version #" + retired.id);
      return res.json({ ok: true });
    }
    const book = await one(
      "select id,author,incident_id from runbook_versions where team=$1 and id=$2 and status='pending'",
      team,
      req.params.id,
    );
    check(book, "Review unavailable", 409);
    check(
      book.author !== id,
      "A different administrator must review this runbook",
      403,
    );
    const reason = note ? safe(note, 500) : "";
    if (decision === "approved")
      await confirm(req, "Publish runbook #" + book.id + " to " + team);
    const result = await one(
      `with reviewed as (
 update runbook_versions v set status=$1,reviewer=$2,decided_at=now()
 from security_incidents i,people p where v.id=$3 and v.team=$4 and v.status='pending'
 and v.author<>$2 and i.id=v.incident_id and i.team=v.team
 and p.id=$2 and p.team=v.team and p.role='admin'
 and ($1='rejected' or i.status in ('resolved','closed')) returning v.id,v.incident_id
 ) insert into review_history(source,request_id,run_id,reviewer,approved,note)
 select 'Runbook',id,incident_id,$2,$1='approved',$5 from reviewed returning request_id`,
      decision,
      id,
      book.id,
      team,
      reason,
    );
    check(result, "Review already completed or incident reopened", 409);
    await event(
      req,
      "Knowledge",
      "Runbook " + decision + " · version #" + book.id,
    );
    res.json({ ok: true });
  });
}
