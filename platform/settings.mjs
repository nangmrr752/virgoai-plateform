import { connectionReader } from "./operations.mjs";
// Admin settings store: typed configuration per integration, with secret
// fields encrypted (AES-256-GCM) under SETTINGS_KEY, which never touches the
// database. Secret values are write-only through the API.
import nodemailer from "nodemailer";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";

const text = (name, label, extra = {}) => ({
  name,
  label,
  type: "text",
  ...extra,
});
const url = (name, label, extra = {}) => ({
  name,
  label,
  type: "url",
  ...extra,
});
const secret = (name, label, extra = {}) => ({
  name,
  label,
  type: "secret",
  ...extra,
});
const select = (name, label, options, extra = {}) => ({
  name,
  label,
  type: "select",
  options,
  ...extra,
});
const flag = (name, label, extra = {}) => ({
  name,
  label,
  type: "bool",
  ...extra,
});
const number = (name, label, min, max, extra = {}) => ({
  name,
  label,
  type: "number",
  min,
  max,
  ...extra,
});

const subscriptions = [
  flag("approvals", "Send approval requests", { default: true }),
  flag("incidents", "Send new high and critical incidents", { default: true }),
  flag("triage", "Send AI triage awaiting approval", { default: true }),
];

// status "live": used by the platform now. "stored": saved and validated for
// the runtime work that follows; the UI says so.
function connection(label, description, fields) {
  return {
    label, description, section: "Infrastructure", status: "live", many: true,
    test: true, connection: true,
    fields: [
      text("team", "Workspace", { required: true, placeholder: "General" }),
      ...fields,
      secret("token", "Read-only API token", { required: true }),
    ],
  };
}

const runbookScope = select("runbookScope", "Runbook checks", ["Disabled", "Staging", "Production"], { default: "Disabled" });

export const catalog = {
  kubernetes: connection("Kubernetes", "Read pods, deployments and optional metrics in one namespace.", [
    runbookScope,
    url("endpoint", "API origin", { required: true, https: true, placeholder: "https://cluster.example.org:6443" }),
    text("namespace", "Namespace", { required: true }),
  ]),
  jenkins: connection("Jenkins", "Read build history and review console output for one job.", [
    url("endpoint", "Job URL", { required: true, https: true, placeholder: "https://ci.example.org/job/main/" }),
    text("username", "Service account", { required: true }),
  ]),
  gitlab_ci: connection("GitLab CI/CD", "Monitor one project. A separate retry token enables failed pipeline retries with Duo approval.", [
    runbookScope,
    url("endpoint", "GitLab origin", { required: true, https: true, placeholder: "https://gitlab.com" }),
    text("project", "Numeric project ID", { required: true }),
    secret("retry_token", "Retry API token (optional)"),
  ]),
  prometheus: connection("Prometheus", "Read host and Kubernetes metrics and active alerts. Use a workspace-specific data source.", [
    runbookScope,
    url("endpoint", "Prometheus origin", {required:true,https:true,placeholder:"https://metrics.example.org"}),
  ]),
  grafana: connection("Grafana", "List dashboards visible to a read-only service account.", [
    runbookScope,
    url("endpoint", "Grafana origin", {required:true,https:true,placeholder:"https://grafana.example.org"}),
  ]),
  log_search: connection("Log Search", "Read recent logs from one index pattern or Loki stream selector. For Basic use a base64-encoded username and password.", [
    select("provider","Provider",["Elasticsearch","OpenSearch","Loki"],{required:true}),
    url("endpoint","HTTPS origin",{https:true,required:true}),
    text("scope","Index pattern or Loki label",{required:true,placeholder:"logs-* or namespace=payments"}),
    select("auth","Authorization scheme",["Bearer","ApiKey","Basic"],{required:true}),
  ]),
  inference: {
    section: "AI secrets",
    label: "Inference credentials",
    status: "live",
    single: true,
    description: "Enabled keys override MODEL_KEY and VOICE_KEY for their configured endpoints. Empty keys use deployment defaults.",
    fields: [
      secret("model_key", "Model and embedding API key"),
      secret("voice_key", "Voice API key"),
    ],
  },
  provider: {
    section: "Providers",
    label: "AI provider",
    status: "stored",
    many: true,
    description: "Model endpoints with their own credentials.",
    fields: [
      select(
        "type",
        "Type",
        ["openai-compatible", "openai", "anthropic", "azure-openai", "ollama"],
        { required: true },
      ),
      url("base_url", "Base URL", {
        required: true,
        placeholder: "https://api.example.com/v1",
      }),
      secret("api_key", "API key"),
      text("models", "Models (comma separated)", {
        placeholder: "model-a, model-b",
      }),
    ],
  },
  ldap: {
    section: "Sign-in",
    label: "LDAP / Active Directory",
    status: "stored",
    description: "Directory sign-in and group-to-role mapping.",
    fields: [
      url("url", "Server URL", {
        required: true,
        schemes: ["ldaps:", "ldap:"],
        placeholder: "ldaps://dc.example.org:636",
      }),
      flag("start_tls", "Use StartTLS (ldap:// only)"),
      text("bind_dn", "Bind DN", {
        placeholder: "CN=virgo,OU=Service,DC=example,DC=org",
      }),
      secret("bind_password", "Bind password"),
      text("base_dn", "User search base", {
        required: true,
        placeholder: "OU=Staff,DC=example,DC=org",
      }),
      text("user_filter", "User filter", {
        placeholder: "(sAMAccountName={username})",
      }),
      text("admin_group", "Admin group DN"),
    ],
  },
  mfa: {
    section: "Two-step",
    label: "Authenticator app (TOTP)",
    status: "live",
    single: true,
    description:
      "Google Authenticator, Microsoft Authenticator or any TOTP app.",
    fields: [
      select("enforce", "Require for password accounts", ["off", "admins", "everyone", "selected roles"], {
        required: true,
      }),
      ...["admin", "developer", "analyst", "builder", "reviewer", "member"].map(
        role => flag("role_" + role, "Selected roles · " + role),
      ),
      text("issuer", "Issuer name shown in the app", {
        placeholder: "Virgo AI",
      }),
    ],
  },
  duo: {
    section: "Two-step",
    label: "Duo Security",
    status: "live",
    single: true,
    description:
      "Duo Universal Prompt at sign-in (Web SDK application) and Duo Push to confirm approvals (Auth API application).",
    fields: [
      text("api_host", "API hostname", { required: true, pattern: "^api-[a-z0-9]+\\.duosecurity\\.com$", placeholder: "api-xxxxxxxx.duosecurity.com" }),
      select("username", "Duo username", ["email", "email local part"], { required: true }),
      flag("sign_in", "Require Duo at sign-in for password accounts"),
      text("client_id", "Web SDK client ID"),
      secret("client_secret", "Web SDK client secret"),
      flag("approvals", "Confirm approvals with Duo Push"),
      text("auth_ikey", "Auth API integration key"),
      secret("auth_skey", "Auth API secret key"),
    ],
    requires: (c, s) =>
      (c.sign_in && !(c.client_id && s.client_secret) && "Duo sign-in needs the Web SDK client ID and secret") ||
      (c.approvals && !(c.auth_ikey && s.auth_skey) && "Duo approvals need the Auth API integration key and secret key") ||
      null,
  },
  webhook: {
    section: "Notifications",
    label: "Webhook",
    status: "live",
    many: true,
    test: true,
    description:
      "JSON POST, signed with HMAC-SHA256 when a signing secret is set.",
    fields: [
      url("url", "URL", { required: true }),
      secret("signing_secret", "Signing secret"),
      ...subscriptions,
    ],
  },
  teams: {
    section: "Notifications",
    label: "Microsoft Teams",
    status: "live",
    many: true,
    test: true,
    description: "A Teams Workflows or incoming-webhook URL.",
    fields: [
      secret("webhook_url", "Webhook URL", { required: true, https: true }),
      ...subscriptions,
    ],
  },
  telegram: {
    section: "Notifications",
    label: "Telegram",
    status: "live",
    many: true,
    test: true,
    description: "A bot token from @BotFather and the chat to post to.",
    fields: [
      secret("bot_token", "Bot token", { required: true }),
      text("chat_id", "Chat ID", { required: true }),
      ...subscriptions,
    ],
  },
  smtp: {
    section: "Notifications",
    label: "Email (SMTP)",
    status: "live",
    single: true,
    test: true,
    description:
      "Outgoing mail. Sends notifications to the recipients below and emails Studio owners when a run awaits their approval.",
    fields: [
      text("host", "Host", { required: true, pattern: "^[a-z0-9.-]+$" }),
      number("port", "Port", 1, 65535, { required: true, placeholder: "587" }),
      select("security", "Security", ["starttls", "tls", "none"], { required: true }),
      text("username", "Username"),
      secret("password", "Password"),
      text("from", "From address", { required: true, pattern: "^[^\\s@<>]+@[^\\s@<>]+$", placeholder: "virgo@example.org" }),
      text("to", "Notification recipients (comma separated)", {
        pattern: "^\\s*[^\\s@,<>]+@[^\\s@,<>]+(\\s*,\\s*[^\\s@,<>]+@[^\\s@,<>]+)*\\s*$",
        placeholder: "secops@example.org, oncall@example.org",
      }),
      ...subscriptions,
      flag("studio", "Email Studio owners when a run awaits their approval", { default: true }),
    ],
  },
  github: {
    section: "Source control",
    label: "GitHub",
    status: "live",
    many: true,
    description: "Browse repositories in Coder's workspace and commit edits to a new virgo/* branch for review.",
    fields: [
      url("api_url", "API URL", {
        required: true,
        https: true,
        placeholder: "https://api.github.com",
      }),
      text("owner", "Owner or organization", { required: true }),
      text("repositories", "Repositories for Coder (comma separated)", {
        required: true,
        placeholder: "api, web, infra",
      }),
      secret("token", "Token (fine-grained)", { required: true }),
      text("branch", "Default branch", { placeholder: "main" }),
      flag("allow_commits", "Allow commits to new virgo/* branches"),
      flag("require_approval", "Require a Duo approval for each commit"),
    ],
  },
  gitlab: {
    section: "Source control",
    label: "GitLab",
    status: "live",
    many: true,
    description: "GitLab.com or self-managed. Browse projects in Coder's workspace and commit edits to a new virgo/* branch for a merge request.",
    fields: [
      url("url", "Instance URL", {
        required: true,
        https: true,
        placeholder: "https://gitlab.example.org",
      }),
      text("group", "Group or namespace", { required: true }),
      text("repositories", "Projects for Coder (comma separated)", {
        required: true,
        placeholder: "api, web, infra",
      }),
      secret("token", "Access token", { required: true }),
      text("branch", "Default branch", { placeholder: "main" }),
      flag("allow_commits", "Allow commits to new virgo/* branches"),
      flag("require_approval", "Require a Duo approval for each commit"),
    ],
  },
  elastic: {
    section: "Connectors",
    label: "Elasticsearch / ELK",
    status: "stored",
    many: true,
    description: "Legacy storage. Configure workspace log search in Infrastructure.",
    fields: [
      url("url", "URL", { required: true }),
      secret("api_key", "API key"),
      text("index", "Index pattern", { placeholder: "logs-*" }),
    ],
  },
  otel: {
    section: "Connectors",
    label: "OpenTelemetry",
    status: "stored",
    single: true,
    description: "Export traces and metrics over OTLP.",
    fields: [
      url("endpoint", "OTLP endpoint", {
        required: true,
        placeholder: "https://otel.example.org:4318",
      }),
      select("protocol", "Protocol", ["http/protobuf", "grpc"], {
        required: true,
      }),
      secret("headers", "Headers (key=value, comma separated)"),
    ],
  },
  siem: {
    section: "Connectors",
    label: "SIEM / syslog",
    status: "stored",
    many: true,
    description:
      "Forward audit and security events (Splunk, QRadar, Sentinel, Wazuh…).",
    fields: [
      select(
        "transport",
        "Transport",
        ["syslog-tls", "syslog-tcp", "syslog-udp", "https"],
        { required: true },
      ),
      text("host", "Host or URL", { required: true }),
      number("port", "Port", 1, 65535),
      select("format", "Format", ["cef", "leef", "json"], { required: true }),
      secret("token", "Token (HTTPS collectors)"),
    ],
  },
  imperva: {
    section: "Connectors",
    label: "Imperva",
    status: "stored",
    many: true,
    description: "WAF and network events from Imperva Cloud.",
    fields: [
      url("api_url", "API URL", {
        required: true,
        placeholder: "https://my.imperva.com/api",
      }),
      text("api_id", "API ID", { required: true }),
      secret("api_key", "API key", { required: true }),
      text("site_id", "Site ID"),
    ],
  },
};

function bad(message) {
  throw Object.assign(Error(message), { status: 400, public: true });
}

// SETTINGS_KEY: 32 bytes as 64 hex characters or base64.
export function loadKey(raw) {
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw)
    ? Buffer.from(raw, "hex")
    : Buffer.from(raw, "base64");
  if (key.length !== 32)
    throw new Error(
      "SETTINGS_KEY must be 32 bytes, as 64 hex characters or base64",
    );
  return {
    key,
    id: createHash("sha256").update(key).digest("hex").slice(0, 12),
  };
}

export function seal(k, values, aad) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k.key, iv);
  c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([
    c.update(JSON.stringify(values), "utf8"),
    c.final(),
  ]);
  return ["v1", iv, c.getAuthTag(), data]
    .map((x) => (typeof x === "string" ? x : x.toString("base64")))
    .join(":");
}

export function open(k, sealed, aad) {
  const [v, iv, tag, data] = sealed.split(":");
  if (v !== "v1") throw new Error("Unknown secret format");
  const d = createDecipheriv("aes-256-gcm", k.key, Buffer.from(iv, "base64"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(
    Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString(
      "utf8",
    ),
  );
}

// Validates non-secret config; returns { config, secrets } split by field type.
export function validate(kind, input = {}, given = {}) {
  const spec = catalog[kind];
  if (!spec) bad("Unknown setting");
  const config = {},
    secrets = {};
  for (const f of spec.fields) {
    const raw = f.type === "secret" ? given[f.name] : input[f.name];
    if (raw === undefined || raw === null || raw === "") continue;
    if (f.type === "bool") {
      if (typeof raw !== "boolean") bad(f.label + " must be on or off");
      config[f.name] = raw;
    } else if (f.type === "number") {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < f.min || n > f.max)
        bad(f.label + ` must be ${f.min}–${f.max}`);
      config[f.name] = n;
    } else {
      if (
        typeof raw !== "string" ||
        raw.length > (f.type === "secret" ? 4096 : 500)
      )
        bad(f.label + " is too long");
      const v = raw.trim();
      if (f.pattern && !new RegExp(f.pattern, "i").test(v)) bad(f.label + " looks wrong");
      if (f.type === "select" && !f.options.includes(v))
        bad("Choose a valid " + f.label.toLowerCase());
      if (f.type === "url" || f.https) {
        let u;
        try {
          u = new URL(v);
        } catch {
          bad(f.label + " must be a URL");
        }
        const schemes = f.https ? ["https:"] : f.schemes || ["https:", "http:"];
        if (!schemes.includes(u.protocol))
          bad(
            f.label +
              " must start with " +
              schemes.map((s) => s + "//").join(" or "),
          );
        if (u.username || u.password)
          bad("Put credentials in a secret field, not in " + f.label);
      }
      (f.type === "secret" ? secrets : config)[f.name] = v;
    }
  }
  return { config, secrets };
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;

export function installSettingsRoutes(
  app,
  { rows, one, event, check, env = process.env },
) {
  const key = loadKey(env.SETTINGS_KEY);
  const aad = (kind, name) => kind + "\n" + name;
  const target = (body) => {
    check(Object.hasOwn(catalog, body?.kind), "Unknown setting", 400);
    const spec = catalog[body.kind];
    const name = spec.single
      ? "default"
      : typeof body.name === "string"
        ? body.name.trim()
        : "";
    check(
      NAME.test(name),
      "Use 1–60 letters, digits, spaces, dots, dashes or underscores for the name",
      400,
    );
    return { kind: body.kind, name, spec };
  };

  // Server-side only: decrypted settings for runtime use.
  async function read(kind, name = "default") {
    const row = await one(
      "select enabled,config,secrets,key_id,updated::text revision from settings where kind=$1 and name=$2",
      kind,
      name,
    );
    if (!row) return null;
    let secrets = {};
    if (row.secrets) {
      if (!key || row.key_id !== key.id)
        throw Object.assign(
          Error("Saved secrets need the SETTINGS_KEY they were encrypted with"),
          { status: 409, public: true },
        );
      secrets = open(key, row.secrets, aad(kind, name));
    }
    return { enabled: row.enabled, ...row.config, ...secrets, ...(catalog[kind]?.connection ? {revision:row.revision} : {}) };
  }

  app.get("/api/admin/settings", async (req, res) => {
    const items = await rows(
      "select s.kind,s.name,s.enabled,s.config,s.secrets,s.key_id,s.updated,p.email updated_by from settings s left join people p on p.id=s.updated_by order by s.kind,s.name",
    );
    res.json({
      encryption: { enabled: !!key },
      catalog,
      items: items.map((x) => {
        let saved = {};
        const readable = x.secrets && key && x.key_id === key.id;
        if (readable) {
          try {
            saved = Object.fromEntries(
              Object.keys(open(key, x.secrets, aad(x.kind, x.name))).map(
                (k) => [k, true],
              ),
            );
          } catch {
            saved = {};
          }
        }
        return {
          kind: x.kind,
          name: x.name,
          enabled: x.enabled,
          config: x.config,
          secrets: saved,
          locked: !!x.secrets && !readable,
          updated: x.updated,
          updated_by: x.updated_by,
        };
      }),
    });
  });

  app.post("/api/admin/settings", async (req, res) => {
    const { kind, name, spec } = target(req.body);
    const { config, secrets } = validate(
      kind,
      req.body.config,
      req.body.secrets,
    );
    if (kind === "mfa" && req.body.enabled !== false && config.enforce !== "off") {
      check(key, "Configure SETTINGS_KEY before requiring MFA", 409);
      check(config.enforce !== "selected roles" ||
        Object.keys(config).some(k => k.startsWith("role_") && config[k]),
        "Choose at least one role", 400);
    }
    const clear = Array.isArray(req.body.clear) ? req.body.clear : [];
    const secretNames = spec.fields
      .filter((f) => f.type === "secret")
      .map((f) => f.name);
    check(
      clear.every((c) => secretNames.includes(c)),
      "Unknown secret field",
      400,
    );
    const existing = await one(
      "select config,secrets,key_id from settings where kind=$1 and name=$2",
      kind,
      name,
    );
    let stored = {};
    if (existing?.secrets) {
      check(
        key && existing.key_id === key.id,
        "Saved secrets were encrypted with a different SETTINGS_KEY. Remove this entry and add it again.",
        409,
      );
      stored = open(key, existing.secrets, aad(kind, name));
    }
    const merged = { ...stored, ...secrets };
    for (const c of clear) delete merged[c];
    for (const f of spec.fields)
      if (
        f.required &&
        (f.type === "secret" ? !merged[f.name] : config[f.name] === undefined)
      )
        bad(f.label + " is required");
    if (spec.connection) {
      if (spec.fields.some(f => f.type !== "secret" && f.required && !config[f.name]))
        bad("Complete all connection fields");
      if (existing && (!secrets.token || (merged.retry_token && !secrets.retry_token)) && spec.fields.some(f =>
        f.type !== "secret" && (existing.config[f.name] ?? f.default) !== (config[f.name] ?? f.default)))
        bad("Re-enter all saved tokens when changing the workspace or destination");
      try {
        connectionReader(kind, { ...config, ...merged });
      } catch {
        bad(kind==="log_search"?"Check the HTTPS origin and index pattern or Loki label.":"Check the HTTPS origin, namespace, project ID or Jenkins job URL");
      }
    }
    const conflict = spec.requires?.(config, merged);
    if (conflict) bad(conflict);
    const hasSecrets = Object.keys(merged).length > 0;
    check(
      !hasSecrets || key,
      "Set SETTINGS_KEY on the server to save secrets",
      409,
    );
    await rows(
      `insert into settings(kind,name,enabled,config,secrets,key_id,updated,updated_by) values($1,$2,$3,$4,$5,$6,now(),$7)
       on conflict(kind,name) do update set enabled=excluded.enabled,config=excluded.config,secrets=excluded.secrets,key_id=excluded.key_id,updated=now(),updated_by=excluded.updated_by`,
      kind,
      name,
      req.body.enabled !== false,
      config,
      hasSecrets ? seal(key, merged, aad(kind, name)) : null,
      hasSecrets ? key.id : null,
      req.user.id,
    );
    const changed = [...Object.keys(secrets), ...clear];
    await event(
      req,
      "Admin",
      `Saved ${spec.label} "${name}"` +
        (changed.length
          ? " (secrets changed: " + changed.join(", ") + ")"
          : ""),
    );
    res.json({ ok: true });
  });

  app.post("/api/admin/settings/delete", async (req, res) => {
    const { kind, name, spec } = target(req.body);
    check(
      await one(
        "delete from settings where kind=$1 and name=$2 returning kind",
        kind,
        name,
      ),
      "Not found",
      404,
    );
    await event(req, "Admin", `Removed ${spec.label} "${name}"`);
    res.json({ ok: true });
  });

  app.post("/api/admin/settings/test", async (req, res) => {
    const { kind, name, spec } = target(req.body);
    check(spec.test, "This setting has no test", 400);
    const s = await read(kind, name);
    check(s, "Save this setting first", 404);
    const started = Date.now();
    if (spec.connection) {
      let result = "Failed";
      try {
        const reader = connectionReader(kind, s);
        if (reader.test) {
          await reader.test();
          result = "Connected";
        } else if (kind === "jenkins" || kind === "gitlab_ci") {
          await reader.history();
          result = "Connected";
        } else {
          const snapshot = await reader.snapshot();
          if (snapshot.pods || snapshot.deployments)
            result = snapshot.pods && snapshot.deployments && snapshot.metrics
              ? "Connected" : "Partial access";
        }
      } catch { /* Never expose upstream errors or credentials. */ }
      const health = { result, ms: Date.now() - started, checked: new Date() };
      const saved = await one(
        "update settings set config=jsonb_set(config,'{health}',$3::jsonb) where kind=$1 and name=$2 and updated::text=$4 returning name",
        kind, name, health, s.revision,
      );
      check(saved, "Connection changed during test. Refresh and try again.", 409);
      await event(req, "Admin", `Tested ${spec.label} "${name}" for ${s.team} · ${result}`);
      return res.json({health});
    }
    let status;
    try {
      status = await deliver(kind, s, {
        to: kind === "smtp" ? [req.user.email] : undefined,
        event: "virgo.test",
        title: "Test notification",
        text: "Virgo AI test notification from " + req.user.email + ".",
      });
    } catch (e) {
      await event(req, "Admin", `Test of ${spec.label} "${name}" failed to connect`);
      // The target's error text is not echoed: it can contain the secret URL.
      return res.status(502).json({ error: "Could not reach the destination (" + (e.cause?.code || e.name) + ")" });
    }
    await event(req, "Admin", `Tested ${spec.label} "${name}": HTTP ${status}`);
    check(
      status >= 200 && status < 300,
      "The destination answered HTTP " + status,
      502,
    );
    res.json({ ok: true, status, ms: Date.now() - started });
  });

  // Enabled entries of the given kinds, decrypted; unreadable entries are skipped.
  async function readAll(kinds) {
    const list = await rows("select kind,name from settings where enabled and kind = any($1::text[]) order by kind,name", kinds);
    const out = [];
    for (const x of list) {
      try {
        out.push({ kind: x.kind, name: x.name, ...(await read(x.kind, x.name)) });
      } catch {}
    }
    return out;
  }

  return { read, readAll };
}

// Sends one message to a webhook, Teams or Telegram destination and returns
// the HTTP status. msg: { event, title, text, url?, data? }.
export async function deliver(kind, s, msg) {
  const sent = new Date().toISOString();
  const line = msg.title + (msg.text ? "\n" + msg.text : "") + (msg.url ? "\n" + msg.url : "");
  let to,
    body,
    headers = { "content-type": "application/json", "user-agent": "VirgoAI" };
  if (kind === "webhook") {
    to = s.url;
    body = JSON.stringify({ event: msg.event, title: msg.title, text: msg.text, url: msg.url, data: msg.data, sent });
    if (s.signing_secret)
      headers["x-virgo-signature"] = "sha256=" + createHmac("sha256", s.signing_secret).update(body).digest("hex");
  } else if (kind === "teams") {
    to = s.webhook_url;
    const card = [
      { type: "TextBlock", text: msg.title, weight: "Bolder", size: "Medium", wrap: true },
      ...(msg.text ? [{ type: "TextBlock", text: msg.text, wrap: true }] : []),
    ];
    body = JSON.stringify({
      type: "message",
      attachments: [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: {
            type: "AdaptiveCard",
            version: "1.4",
            body: card,
            ...(msg.url ? { actions: [{ type: "Action.OpenUrl", title: "Open in Virgo", url: msg.url }] } : {}),
          },
        },
      ],
    });
  } else if (kind === "telegram") {
    to = "https://api.telegram.org/bot" + encodeURIComponent(s.bot_token) + "/sendMessage";
    body = JSON.stringify({ chat_id: s.chat_id, text: line, disable_web_page_preview: true });
  } else if (kind === "smtp") {
    const recipients = msg.to || String(s.to || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (!recipients.length) return 204; // nothing to send to
    await sendMail(s, recipients, msg);
    return 250;
  } else throw new Error("Unsupported destination");
  const r = await fetch(to, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(10000) });
  await r.body?.cancel();
  return r.status;
}

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Sends one message over SMTP. Subjects are kept to one line; the HTML part
// escapes everything, and links are only the Virgo URLs built server-side.
export async function sendMail(s, to, msg) {
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.security === "tls",
    requireTLS: s.security === "starttls",
    ignoreTLS: s.security === "none",
    auth: s.username ? { user: s.username, pass: s.password || "" } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  try {
    await transport.sendMail({
      from: s.from,
      to,
      subject: ("[Virgo] " + msg.title).replace(/[\r\n]+/g, " ").slice(0, 200),
      text: msg.title + (msg.text ? "\n\n" + msg.text : "") + (msg.url ? "\n\nOpen in Virgo: " + msg.url : "") + "\n",
      html:
        `<div style="font-family:system-ui,sans-serif;max-width:560px"><h2 style="font-size:18px;color:#10234a">${esc(msg.title)}</h2>` +
        (msg.text ? `<p style="color:#334155;line-height:1.5">${esc(msg.text)}</p>` : "") +
        (msg.url ? `<p><a href="${esc(msg.url)}" style="background:#2454b8;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none">Open in Virgo</a></p>` : "") +
        `<p style="color:#94a3b8;font-size:12px">Sent by Virgo AI. Manage notifications in Admin › Notifications.</p></div>`,
    });
  } finally {
    transport.close();
  }
}
