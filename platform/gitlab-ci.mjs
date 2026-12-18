const id = (n) => Number.isSafeInteger(n) && n > 0;
const str = (v) => (typeof v === "string" ? v.slice(0, 240) : "");
const pipeline = (p) => {
  if (!id(p.id)) throw Error("Invalid pipeline");
  return {
    id: p.id,
    ref: str(p.ref),
    sha: str(p.sha),
    status: str(p.status),
    date: str(p.updated_at),
  };
};

export function gitlabCI(s, request = fetch) {
  const url = new URL(s.endpoint);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    !/^([1-9]\d{0,14})$/.test(s.project) ||
    !s.token
  )
    throw Error("Invalid project");
  const base = new URL("/api/v4/projects/" + s.project, url);
  async function call(path, { trace = false, retry = false } = {}) {
    if (retry && !s.retry_token) throw Error("Retries disabled");
    const r = await request(new URL(base.href + path), {
      method: retry ? "POST" : "GET",
      headers: { "PRIVATE-TOKEN": retry ? s.retry_token : s.token },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (
      !r.ok ||
      (!trace &&
        !r.headers.get("content-type")?.startsWith("application/json")) ||
      r.headers.get("content-type")?.includes("text/html")
    ) {
      await r.body?.cancel();
      throw Error("GitLab unavailable");
    }
    let body = "";
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      body += chunk;
      if (body.length > 4000000) throw Error("Response too large");
    }
    return trace ? body : JSON.parse(body);
  }
  const list = async (path, map) =>
    (await call(path + (path.includes("?") ? "&" : "?") + "per_page=20"))
      .slice(0, 20)
      .map(map);
  function path(number) {
    if (!id(number)) throw Error("Invalid pipeline");
    return "/pipelines/" + number;
  }
  return {
    revision: s.revision,
    canRetry: !!s.retry_token,
    async history() {
      return list("/pipelines", pipeline);
    },
    async deployments() {
      return list("/deployments?order_by=updated_at&sort=desc", (d) => ({
        id: d.id,
        ref: str(d.ref),
        title: str(d.environment?.name),
        date: str(d.updated_at),
        status: str(d.status),
      }));
    },
    async overview() {
      const [pipelines, merges, deployments, releases] = await Promise.all([
        this.history(),
        list("/merge_requests?state=opened", (m) => ({
          id: m.iid,
          title: str(m.title),
          ref: str(m.source_branch),
          target: str(m.target_branch),
          date: str(m.updated_at),
          status: m.draft ? "draft" : "open",
        })).catch(() => null),
        this.deployments().catch(() => null),
        list("/releases", (r) => ({
          title: str(r.name),
          ref: str(r.tag_name),
          date: str(r.released_at),
        })).catch(() => null),
      ]);
      return { pipelines, merges, deployments, releases };
    },
    async jobs(number) {
      return list(path(number) + "/jobs?scope[]=failed", (j) => ({
        id: j.id,
        title: str(j.name),
        stage: str(j.stage),
        reason: str(j.failure_reason),
      }));
    },
    async trace(number) {
      if (!id(number)) throw Error("Invalid job");
      return call("/jobs/" + number + "/trace", { trace: true });
    },
    async detail(number) {
      return pipeline(await call(path(number)));
    },
    async retry(number) {
      return pipeline(await call(path(number) + "/retry", { retry: true }));
    },
  };
}

export function installGitlab({
  app,
  base,
  resolve,
  check,
  event,
  confirm,
  sanitize,
}) {
  const allowed = (req, g) =>
    req.user.role === "admin" || req.user.grants.includes(g);
  const route = base + "/gitlab";
  async function run(fn) {
    try {
      return await fn();
    } catch {
      check(
        false,
        "GitLab request failed. Check access, project and response size.",
        502,
      );
    }
  }
  async function client(req) {
    const reader = await run(() => resolve(req, "gitlab_ci"));
    check(reader, "Project unavailable in this workspace", 404);
    return reader;
  }
  app.get(route, async (req, res) => {
    const reader = await client(req);
    res.json({
      ...(await run(() => reader.overview())),
      logs: allowed(req, "GitLabLogs"),
      retry: reader.canRetry && allowed(req, "PipelineRetry"),
    });
  });
  app.post(route + "/jobs", async (req, res) => {
    const reader = await client(req);
    check(id(req.body.number), "Invalid pipeline", 400);
    res.json(await run(() => reader.jobs(req.body.number)));
  });
  app.post(route + "/trace", async (req, res) => {
    check(allowed(req, "GitLabLogs"), "GitLab log permission required", 403);
    const reader = await client(req);
    const { job } = req.body;
    check(id(job), "Invalid job", 400);
    const text = await run(() => reader.trace(job));
    await event(
      req,
      "Operations",
      "Read GitLab job " + job + " · " + req.query.connection,
    );
    res.json({
      text: sanitize(text.replace(/\x1b\[[0-9;]*m/g, "")).slice(-16000),
    });
  });
  app.post(route + "/retry", async (req, res) => {
    check(allowed(req, "PipelineRetry"), "Retry permission required", 403);
    const reader = await client(req);
    check(reader.canRetry, "Retries are disabled", 403);
    const { number, sha } = req.body;
    check(
      id(number) && typeof sha === "string" && sha.length > 0,
      "Invalid pipeline",
      400,
    );
    async function verify(r) {
      const current = await run(() => r.detail(number));
      check(
        current.id === number &&
          current.sha === sha &&
          current.status === "failed",
        "Pipeline changed. Refresh first.",
        409,
      );
    }
    await verify(reader);
    const action =
      "Retry GitLab " +
      req.query.connection +
      " #" +
      number +
      " at " +
      sha.slice(0, 12);
    await event(req, "Operations", "Requested " + action);
    try {
      check(
        await confirm(req, action),
        "Enable Duo approvals before retrying",
        403,
      );
    } catch (e) {
      await event(
        req,
        "Operations",
        "Approval denied or unavailable · " + action,
      );
      throw e;
    }
    const latest = await client(req);
    check(
      latest.revision === reader.revision,
      "Connection changed. Request again.",
      409,
    );
    await verify(latest);
    await event(req, "Operations", "Duo approved · " + action);
    try {
      const result = await latest.retry(number);
      await event(req, "Operations", "Submitted · " + action);
      res.json(result);
    } catch {
      await event(req, "Operations", "Unconfirmed · " + action);
      check(
        false,
        "Retry unconfirmed. Check GitLab before requesting again.",
        502,
      );
    }
  });
}
