import { isIPv4 } from "node:net";

// Deployment addresses only. Do not infer trust from DNS suffixes or from
// the first answer of a hostname lookup.
export function privateEndpoint(base) {
  try {
    const url = new URL(base);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return false;
    const host = url.hostname;
    if (["localhost", "[::1]", "host.docker.internal", "ollama"].includes(host))
      return true;
    if (!isIPv4(host)) return false;
    const [a, b] = host.split(".").map(Number);
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  } catch {
    return false;
  }
}

const credential =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\bBearer\s+[a-z0-9._~+\/-]{8,}|\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|AKIA[A-Z0-9]{16})|\b(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?[^\s"',}]{6,}/i;
export function containsCredential(data) {
  if (typeof data === "string") return credential.test(data);
  if (!data || typeof data !== "object") return false;
  return Object.entries(data).some(([key, value]) =>
    typeof value === "string"
      ? credential.test(key + "=" + value)
      : containsCredential(value),
  );
}

const defaults = {
  revision: 0,
  models: [],
  local_only: false,
  screen_credentials: false,
  prices: [],
};

export function governance({
  app,
  one,
  rows,
  check,
  field,
  event,
  modelUrl,
  voiceUrl,
  permittedModel,
}) {
  const base = "/api/admin/governance";
  async function policy(team) {
    return (
      (await one(
        "select revision,models,local_only,screen_credentials,prices from ai_policies where team=$1",
        team,
      )) ?? defaults
    );
  }
  async function enforce(user, path, data, url) {
    check(user?.team, "Workspace required for model requests", 403);
    const rules = await policy(user.team);
    let reason;
    if (rules.local_only && !privateEndpoint(url))
      reason = "Workspace requires a local inference endpoint";
    else if (
      path === "/chat/completions" &&
      rules.models.length &&
      !rules.models.includes(data.model)
    )
      reason = "Model is outside the workspace allowlist";
    else if (rules.screen_credentials && data instanceof FormData)
      reason = "Audio uploads are unavailable with credential screening";
    else if (rules.screen_credentials && containsCredential(data))
      reason = "Possible credential in model input";
    if (reason) {
      await event({ user }, "Governance", "Blocked inference: " + reason);
      check(false, reason, 403);
    }
  }
  async function workspace(name) {
    const team = field(name, 60);
    check(
      await one("select 1 from teams where name=$1", team),
      "Unknown workspace",
      404,
    );
    return team;
  }
  app.get(base, async (req, res) => {
    const team = await workspace(req.query.team);
    const config = await policy(team);
    const people = await rows(
      `select p.id,p.email,coalesce(b.monthly_tokens,0)::text budget,
        coalesce(u.used,0)::text used from people p
        left join person_budgets b on b.person=p.id
        left join (select person,sum(input_tokens+output_tokens) used from model_usage
          where team=$1 and created>=date_trunc('month',now()) group by person) u on u.person=p.id
        where p.team=$1 order by p.email`,
      team,
    );
    const totals = await rows(
      `select model,count(*)::int requests,sum(input_tokens)::text input,sum(output_tokens)::text output,
        count(*) filter(where estimated)::int estimated,
        percentile_disc(0.95) within group(order by ms) p95
       from model_usage where team=$1 and created>=date_trunc('month',now()) group by model order by model`,
      team,
    );
    const usage = totals.map((r) => {
      const price = config.prices.find((p) => p.model === r.model);
      return {
        ...r,
        cost: price
          ? (Number(r.input) * price.input + Number(r.output) * price.output) /
            1e6
          : null,
      };
    });
    res.json({
      team,
      ...config,
      people,
      usage,
      modelPrivate: privateEndpoint(modelUrl),
      voicePrivate: voiceUrl ? privateEndpoint(voiceUrl) : null,
    });
  });
  app.post(base, async (req, res) => {
    const team = await workspace(req.body.team);
    const { revision, models, local_only, screen_credentials, prices } =
      req.body;
    check(
      Number.isSafeInteger(revision) &&
        revision >= 0 &&
        typeof local_only === "boolean" &&
        typeof screen_credentials === "boolean",
      "Invalid policy",
      400,
    );
    check(
      Array.isArray(models) &&
        models.length <= 100 &&
        Array.isArray(prices) &&
        prices.length <= 100,
      "Use at most 100 models or rates",
      400,
    );
    const allowed = [...new Set(models.map((m) => field(m)))];
    check(
      allowed.every(permittedModel),
      "Model blocked by deployment policy",
      400,
    );
    const rates = prices.map((p) => {
      check(
        [p?.input, p?.output].every(
          (v) => Number.isFinite(v) && v >= 0 && v <= 1000000,
        ),
        "Use rates between 0 and 1,000,000",
        400,
      );
      return { model: field(p.model), input: p.input, output: p.output };
    });
    check(
      new Set(rates.map((p) => p.model)).size === rates.length,
      "Duplicate price for a model",
      400,
    );
    const saved = await one(
      `with saved as (
         insert into ai_policies as a(team,revision,models,local_only,screen_credentials,prices)
         select $1,1,$3,$4,$5,$6 where $2::int=0 or exists
           (select 1 from ai_policies where team=$1 and revision=$2)
         on conflict(team) do update set revision=a.revision+1,models=excluded.models,
           local_only=$4,screen_credentials=$5,prices=$6 where a.revision=$2 returning revision
       ) insert into audit_log(person,team,module,action)
         select $7,$1,'Governance','Updated policy v'||revision||$8::text from saved returning id`,
      team,
      revision,
      allowed,
      local_only,
      screen_credentials,
      JSON.stringify(rates),
      req.user.id,
      " · local only " +
        local_only +
        " · credential screening " +
        screen_credentials +
        " · " +
        allowed.length +
        " allowed model IDs",
    );
    check(saved, "Workspace policy changed. Reload and try again.", 409);
    res.json({ ok: true });
  });
  app.post(base + "/budget", async (req, res) => {
    const { person, monthly_tokens, team } = req.body;
    check(
      Number.isInteger(person) &&
        Number.isSafeInteger(monthly_tokens) &&
        monthly_tokens >= 0 &&
        monthly_tokens <= 1e12,
      "Invalid account or monthly token budget",
      400,
    );
    const saved = await one(
      `with changed as (
        insert into person_budgets(person,monthly_tokens)
        select id,$2 from people where id=$1 and team=$3
        on conflict(person) do update set monthly_tokens=excluded.monthly_tokens returning person
      ) insert into audit_log(person,team,module,action)
      select $4,$3,'Governance','Monthly token budget for account #'||person||' set to '||$2::bigint from changed returning id`,
      person,
      monthly_tokens,
      field(team, 60),
      req.user.id,
    );
    check(saved, "Account not found in workspace", 404);
    res.json({ ok: true });
  });
  return { policy, enforce };
}
