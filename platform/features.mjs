// Administrator-defined, read-only sources. No client-controlled URLs or query DSL.
const feeds = {
  Repository: ["Coder", "REPO_FILE", "text/plain"],
  Kubernetes: ["Security", "KUBE_EVENTS", "application/json"],
  Elasticsearch: ["Security", "ELASTIC_LOGS", "application/json"],
};
export function available(modules, env = process.env) {
  return Object.keys(feeds).filter(
    (k) => modules.includes(feeds[k][0]) && env[feeds[k][1] + "_URL"],
  );
}
function redactFeedValue(value) {
  return String(value ?? "")
    .replace(
      /(password|token|secret|authorization|api[_ -]?key)\s*[:=]\s*[^\s,;]+/gi,
      "$1=[redacted]",
    )
    .slice(0, 12000);
}

export async function readFeedRecords(name, env = process.env) {
  const definition = feeds[name];
  if (!definition || !["Kubernetes", "Elasticsearch"].includes(name))
    throw Error("Unsupported structured feed");
  const [, key, accept] = definition;
  const url = new URL(env[key + "_URL"]);
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("Invalid feed");
  const token = env[key + "_TOKEN"];
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: {
      Accept: accept,
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
  });
  if (!response.ok) throw Error("Feed unavailable");
  let body = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    body += chunk;
    if (body.length > 2000000) throw Error("Feed too large");
  }
  const data = JSON.parse(body);
  if (name === "Kubernetes") {
    if (!Array.isArray(data.items)) throw Error("Invalid Kubernetes event response");
    return data.items.slice(0, 100).map((item) => ({
      timestamp: item.lastTimestamp || item.eventTime || item.firstTimestamp || item.metadata?.creationTimestamp || null,
      level: redactFeedValue(item.type || "Normal").slice(0, 80),
      category: redactFeedValue(item.reason || "KubernetesEvent").slice(0, 120),
      message: redactFeedValue(item.message || "Kubernetes event without a message"),
      resource: {
        namespace: redactFeedValue(item.metadata?.namespace || item.involvedObject?.namespace || ""),
        kind: redactFeedValue(item.involvedObject?.kind || ""),
        name: redactFeedValue(item.involvedObject?.name || ""),
      },
    }));
  }
  const hits = data.hits?.hits;
  if (!Array.isArray(hits)) throw Error("Invalid Elasticsearch response");
  return hits.slice(0, 100).map(({ _source: source = {} }) => ({
    timestamp: source["@timestamp"] || null,
    level: redactFeedValue(source.level || source.severity || "info").slice(0, 80),
    category: redactFeedValue(source.service?.name || source.service || source.logger || "ApplicationLog").slice(0, 120),
    message: redactFeedValue(source.message || "Log record without a message"),
    resource: {
      service: redactFeedValue(source.service?.name || source.service || ""),
      host: redactFeedValue(source.host?.name || ""),
    },
  }));
}

export async function readFeed(name, env = process.env) {
  const [, key, accept] = feeds[name];
  const url = new URL(env[key + "_URL"]);
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("Invalid feed");
  const token = env[key + "_TOKEN"];
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: {
      Accept: accept,
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
  });
  if (!response.ok) throw Error("Feed unavailable");
  let body = "";
  for await (const chunk of response.body.pipeThrough(
    new TextDecoderStream(),
  )) {
    body += chunk;
    if (body.length > 2000000) throw Error("Feed too large");
  }
  if (name === "Repository") return body.slice(0, 30000);
  const data = JSON.parse(body);
  const lines =
    name === "Kubernetes"
      ? data.items.map((x) => [
          x.lastTimestamp || x.eventTime,
          x.reason,
          x.message,
        ])
      : data.hits.hits.map(({ _source: x }) => [
          x["@timestamp"],
          x.level,
          x.message,
        ]);
  return lines
    .slice(0, 100)
    .map((line) => line.join(" "))
    .join("\n")
    .replace(
      /(password|token|secret|authorization)\s*[:=]\s*[^\n]+/gi,
      "$1=[redacted]",
    )
    .slice(0, 30000);
}
export function features({
  app,
  one,
  rows,
  event,
  check,
  field,
  allow,
  upstream,
}) {
  app.get("/api/feed/:name", async (req, res) => {
    const name = req.params.name;
    check(
      req.user.team === "General" && available(req.user.modules).includes(name),
    );
    const text = await readFeed(name);
    await event(req, feeds[name][0], "Imported " + name);
    res.json({ text });
  });
  app.get("/api/activity", async (req, res) => {
    const days = Number(req.query.days || 7);
    check([7, 30, 90].includes(days));
    res.json(
      await rows(
        `select to_char(created at time zone 'UTC','YYYY-MM-DD') as day,module,count(*)::int total,count(*) filter(where action='failed')::int failures,round(avg(ms))::int latency from events where created>=date_trunc('day',now(),'UTC') - ($1::int-1)*interval '1 day' and ($2 or person=$3) and person in (select id from people where team=$4) group by 1,2 order by 1 desc,2`,
        days,
        req.user.role === "admin",
        req.user.id,
        req.user.team,
      ),
    );
  });
  app.post("/api/admin/probe", allow("Admin"), async (req, res) => {
    const model = field(req.body.model),
      start = Date.now();
    const r = await upstream(
      "/chat/completions",
      {
        model,
        messages: [{ role: "user", content: "Reply OK" }],
        stream: false,
        max_tokens: 8,
      },
      AbortSignal.timeout(30000), req.user,
    );
    check((await r.json()).choices?.length, "No model response", 502);
    const ms = Date.now() - start;
    await event(req, "Admin", "Tested " + model, ms);
    res.json({ ms });
  });
  app.post("/api/chat/:mod/organize", async (req, res) => {
    const { thread, title, favorite } = req.body;
    check(typeof favorite === "boolean");
    const result = await one(
      "update turns set title=$1,favorite=$2 where person=$3 and module=$4 and thread=$5 returning id",
      field(title),
      favorite,
      req.user.id,
      req.params.mod,
      thread,
    );
    check(result);
    res.json({ ok: true });
  });
}
export function retrieve(docs, query, manual) {
  const terms = [
    ...new Set(query.toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || []),
  ].slice(0, 24);
  const ranked = [];
  for (const doc of docs) {
    for (let i = 0; i < doc.body.length; i += 1400) {
      const text = doc.body.slice(i, i + 1550),
        lower = text.toLowerCase();
      const score = terms.filter((t) => lower.includes(t)).length;
      if (score || manual)
        ranked.push({ title: doc.title, part: i / 1400 + 1, text, score });
    }
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, 5);
}
