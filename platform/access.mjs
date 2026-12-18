const permissions = [
  "Coder",
  "Studio",
  "Security",
  "Operations",
  "PodLogs",
  "BuildLogs",
  "GitLabLogs",
  "LogSearch",
  "PipelineRetry",
  "MCPReview",
  "StudioReview",
  "RunbookStaging", "RunbookProduction",
  "RequireMFA",
];
const channels = ["MCP", "Studio", "Security"];

export function installAccess(app, { one, rows, check, field, event }) {
  const route = "/api/admin/access";
  const members = (team) =>
    rows(
      "select id,email,role,directory_groups,directory_synced from people where team=$1 order by email",
      team,
    );
  app.get(route, async (req, res) => {
    const team = field(req.query.team ?? req.user.team, 60);
    check(
      await one("select 1 from teams where name=$1", team),
      "Unknown workspace",
      404,
    );
    const stored = await one(
      "select revision,config from workspace_access where team=$1",
      team,
    );
    res.json({
      team,
      people: await members(team),
      permissions,
      directoryEnabled: !!process.env.OIDC_ISSUER,
      channels,
      revision: stored?.revision ?? 0,
      ...(stored?.config ?? { roles: [], groups: [], independent: [] }),
    });
  });

  app.post(route, async (req, res) => {
    const team = field(req.body.team, 60);
    const { revision } = req.body;
    check(
      Number.isSafeInteger(revision) && revision >= 0,
      "Invalid revision",
      400,
    );
    check(
      await one("select 1 from teams where name=$1", team),
      "Unknown workspace",
      404,
    );
    const people = await members(team);
    const ids = new Set(people.map((p) => p.id));
    function list(values, valid) {
      check(
        Array.isArray(values) &&
          values.every(valid) &&
          new Set(values).size === values.length,
        "Invalid or duplicate permission, role or workspace member",
        400,
      );
      return values;
    }
    function entries(items, read) {
      check(
        Array.isArray(items) && items.length <= 100,
        "Expected up to 100 entries",
        400,
      );
      const names = new Set();
      return items.map((item) => {
        const name = field(item?.name, 60);
        check(!names.has(name.toLowerCase()), "Names must be unique", 400);
        names.add(name.toLowerCase());
        return {
          name,
          members: list(item.members, (id) => ids.has(id)),
          ...read(item),
        };
      });
    }
    const roles = entries(req.body.roles, (r) => ({
      permissions: list(r.permissions, (p) => permissions.includes(p)),
    }));
    const groups = entries(req.body.groups, (g) => ({
      directory: g.directory ? field(g.directory, 500) : "",
      roles: list(g.roles, (name) => roles.some((r) => r.name === name)),
    }));
    check(
      process.env.SETTINGS_KEY ||
        !roles.some((r) => r.permissions.includes("RequireMFA")),
      "Set SETTINGS_KEY before requiring authenticator enrollment.",
      409,
    );
    const independent = list(req.body.independent, (c) => channels.includes(c));
    const grants = {};
    for (const role of roles) {
      const inherited = groups
        .filter((g) => g.roles.includes(role.name))
        .flatMap((g) => g.members);
      for (const id of new Set([...role.members, ...inherited]))
        grants[id] = [...new Set([...(grants[id] ?? []), ...role.permissions])];
    }
    const admins = people.filter((p) => p.role === "admin").length;
    if (independent.length) {
      check(
        admins >= 2,
        "Independent review requires two active workspace administrators so admin requests can be reviewed.",
        409,
      );
    }
    const config = { roles, groups, independent };
    const result = await one(
      `with saved as (
        insert into workspace_access as w(team,revision,config,grants)
        select $1,1,$3::jsonb,$4::jsonb where $2::int=0 or exists
          (select 1 from workspace_access where team=$1 and revision=$2)
        on conflict(team) do update set revision=w.revision+1,config=excluded.config,grants=excluded.grants
        where w.revision=$2 returning revision
      )
      insert into audit_log(person,team,module,action)
      select $5,$1,'Admin','Updated workspace access v'||revision||' · '||$6::text from saved returning id`,
      team,
      revision,
      config,
      grants,
      req.user.id,
      roles.length +
        " roles, " +
        groups.length +
        " groups, independent review: " +
        (independent.join(", ") || "off"),
    );
    check(result, "Workspace access changed. Reload before saving.", 409);
    res.json({ ok: true });
  });

  for (const admin of [false, true]) {
    const base = admin ? "/api/admin/sessions" : "/api/account/sessions";
    app.get(base, async (req, res) => {
      res.set("Cache-Control", "no-store");
      res.json(
        await rows(
          `select s.public_id as id,s.started,s.expires,s.method,p.email,p.team,
          s.token=$1 as current from sessions s join people p on p.id=s.person
         where s.expires>now() and p.role!='disabled' and ($2::boolean or p.id=$3)
         order by current desc,s.expires desc`,
          req.token,
          admin,
          req.user.id,
        ),
      );
    });
    app.post(base + "/revoke", async (req, res) => {
      const id = req.body?.id;
      const others = !admin && id === "others";
      check(
        others ||
          (typeof id === "string" &&
            /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)),
        "Invalid session",
        400,
      );
      const revoked = await rows(
        `delete from sessions where token<>$1 and ($2::boolean or person=$3)
          and ($4::uuid is null or public_id=$4) and expires>now() returning person`,
        req.token,
        admin,
        req.user.id,
        others ? null : id,
      );
      check(
        others || revoked.length,
        "Session not found or is your current session",
        404,
      );
      if (revoked.length)
        await event(
          req,
          "Admin",
          "Revoked " +
            revoked.length +
            " session(s) for account #" +
            revoked[0].person,
        );
      res.json({ revoked: revoked.length });
    });
  }
}
