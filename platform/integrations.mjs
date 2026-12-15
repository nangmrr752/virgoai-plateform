import { randomUUID } from "node:crypto";
const config = process.env;
const encode = encodeURIComponent;
function requireValue(ok, message, status = 400) {
  if (!ok) throw Object.assign(Error(message), { public: true, status });
}
function endpoint(base, path) {
  const url = new URL(base.replace(/\/$/, "") + path);
  requireValue(
    url.protocol === "https:" ||
      ["localhost", "127.0.0.1", "host.docker.internal", "ollama"].includes(
        url.hostname,
      ),
    "Configure an HTTPS or local endpoint",
  );
  return url;
}
async function call(
  url,
  token,
  body,
  method = body ? "POST" : "GET",
  timeout = 15000,
) {
  const r = await fetch(url, {
    method,
    redirect: "error",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  requireValue(
    r.ok,
    "Integration returned HTTP " + r.status,
    r.status === 409 ? 409 : 502,
  );
  return r.json();
}
export function project(user, env = config) {
  if (
    !user.modules.includes("Coder") ||
    user.team !== (env.PROJECT_TEAM || "General")
  )
    return;
  const {
    PROJECT_PROVIDER: source,
    PROJECT_NAME: repo,
    PROJECT_BRANCH: branch,
  } = env;
  const files = (env.PROJECT_FILES || "")
    .split(",")
    .map((v) => v.trim())
    .filter(
      (v) =>
        /^[\w-][\w./-]*$/.test(v) && !v.includes("..") && !v.includes("/."),
    );
  if (
    !files.length ||
    !["github", "gitlab"].includes(source) ||
    !repo ||
    !/^virgo\/[\w-]+$/.test(branch || "")
  )
    return;
  return {
    source,
    repo,
    branch,
    files,
    write: env.PROJECT_WRITE === "true",
    executor: !!(env.CODER_EXECUTOR_URL && env.CODER_EXECUTOR_TOKEN),
  };
}
export async function repository(info, path, update, env = config) {
  requireValue(info?.files.includes(path), "File not configured", 403);
  const { source, repo, branch } = info,
    gh = source === "github";
  const base =
    env.PROJECT_API ||
    (gh ? "https://api.github.com" : "https://gitlab.com/api/v4");
  const file = gh
    ? "/repos/" + repo + "/contents/" + path.split("/").map(encode).join("/")
    : "/projects/" + encode(repo) + "/repository/files/" + encode(path);
  const url = endpoint(base, file);
  const token = env.PROJECT_TOKEN;
  if (!update) {
    url.searchParams.set("ref", branch);
    const data = await call(url, token);
    requireValue(
      data.encoding === "base64" &&
        typeof data.content === "string" &&
        data.size <= 100000,
      "Select a text file up to 100 KB",
    );
    const content = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.from(data.content, "base64"),
    );
    requireValue(!content.includes("\0"), "Binary file");
    return { content, revision: gh ? data.sha : data.last_commit_id };
  }
  requireValue(info.write, "Writes are disabled", 403);
  const { revision, content, message } = update;
  requireValue(
    /^[a-f0-9]{40,64}$/i.test(revision) &&
      typeof message === "string" &&
      message.trim() &&
      message.length <= 180 &&
      typeof content === "string" &&
      Buffer.byteLength(content) <= 100000,
    "Invalid update",
  );
  await call(
    url,
    token,
    gh
      ? {
          branch,
          message,
          sha: revision,
          content: Buffer.from(content).toString("base64"),
        }
      : { branch, commit_message: message, last_commit_id: revision, content },
    "PUT",
  );
  return { ok: true };
}
export function integrations(app, allow, event) {
  app.use("/api/project", allow("Coder"));
  app.post("/api/project/:action", async (req, res) => {
    const { action } = req.params,
      info = project(req.user);
    const { path, content } = req.body;
    requireValue(
      info?.files.includes(path),
      "File is outside this project",
      403,
    );
    let result;
    if (action === "open" || action === "commit")
      result = await repository(
        info,
        path,
        action === "commit" ? req.body : null,
      );
    else {
      requireValue(
        info.executor && ["validate", "build", "preview"].includes(action),
        "Executor unavailable",
        403,
      );
      requireValue(
        typeof content === "string" && Buffer.byteLength(content) <= 100000,
        "File too large",
      );
      const { source, repo, branch } = info;
      const payload = { source, repo, branch, changes: [{ path, content }] };
      if (action === "build")
        Object.assign(payload, {
          registry: { registry: "docker.io", repository: "virgo/preview" },
          options: { tag: "test-" + randomUUID(), push: false },
        });
      result = await call(
        endpoint(
          config.CODER_EXECUTOR_URL,
          "/v1/" + (action === "build" ? "docker/build" : action),
        ),
        config.CODER_EXECUTOR_TOKEN,
        action === "preview" ? { html: content } : payload,
        "POST",
        190000,
      );
    }
    await event(
      req,
      "Coder",
      action + " " + path + (result.ok === false ? " failed" : ""),
    );
    res.json(result);
  });
  app.post("/api/admin/runtime", allow("Admin"), async (req, res) => {
    const { model, load } = req.body;
    requireValue(
      config.OLLAMA_URL && typeof load === "boolean",
      "Invalid runtime request",
    );
    const installed = await call(
      endpoint(config.OLLAMA_URL, "/api/tags"),
      config.OLLAMA_KEY,
    );
    requireValue(
      installed.models.some((m) => m.name === model),
      "Select an installed model",
    );
    await call(
      endpoint(config.OLLAMA_URL, "/api/generate"),
      config.OLLAMA_KEY,
      { model, stream: false, keep_alive: load ? "10m" : 0 },
      "POST",
      120000,
    );
    await event(req, "Admin", (load ? "Loaded " : "Unloaded ") + model);
    res.json({ ok: true });
  });
  app.get("/api/admin/runtime", allow("Admin"), async (req, res) => {
    const data = {};
    if (config.OLLAMA_URL) {
      const get = (path) =>
        call(endpoint(config.OLLAMA_URL, path), config.OLLAMA_KEY);
      const [all, active] = await Promise.all([
        get("/api/tags"),
        get("/api/ps"),
      ]);
      data.models = all.models.map((m) => {
        const loaded = active.models.find((a) => a.name === m.name);
        return {
          name: m.name,
          size: m.size,
          loaded: !!loaded,
          vram: loaded?.size_vram || 0,
        };
      });
    }
    if (config.GPU_METRICS_URL) {
      const r = await fetch(endpoint(config.GPU_METRICS_URL, ""), {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      requireValue(r.ok, "GPU metrics unavailable", 502);
      data.gpu = (await r.text())
        .split("\n")
        .flatMap((line) => {
          const m = line.match(
            /^DCGM_FI_DEV_(GPU_UTIL|FB_USED|FB_FREE|GPU_TEMP)\{([^}]*)\}\s+([\d.]+)/,
          );
          return m
            ? [
                {
                  gpu: m[2].match(/gpu="([^"]+)"/)?.[1] || "0",
                  metric: m[1],
                  value: Number(m[3]),
                },
              ]
            : [];
        })
        .slice(0, 128);
    }
    res.json(data);
  });
}
