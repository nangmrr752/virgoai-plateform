// Coder workspace: browse a read-only server folder, a GitHub repository or
// a GitLab project, read text files into a conversation and (GitHub and
// GitLab, when allowed) commit one edited file to a new virgo/* branch.
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

const MAX_FILE = 200_000;
const MAX_ENTRIES = 500;

// Never list or read credentials, keys, VCS internals or dependency trees.
const HIDDEN_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".ssh",
  ".aws",
  ".gnupg",
  ".azure",
  ".kube",
  ".docker",
]);
export function hidden(name) {
  const n = String(name).toLowerCase();
  return (
    HIDDEN_DIRS.has(n) ||
    n === ".env" ||
    n.startsWith(".env.") ||
    /^(id_(rsa|dsa|ecdsa|ed25519))(\.pub)?$/.test(n) ||
    /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg)$/.test(n) ||
    /^(\.npmrc|\.pypirc|\.netrc|\.pgpass|\.git-credentials|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/.test(
      n,
    )
  );
}

const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status, public: true });

// A relative path made of plain segments, with no hidden or secret segment.
export function cleanPath(path = "") {
  const p = String(path)
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!p) return "";
  if (p.length > 1024 || p.includes("\0")) throw fail("Invalid path");
  const parts = p.split("/");
  for (const s of parts) {
    if (!s || s === "." || s === "..") throw fail("Invalid path");
    if (hidden(s))
      throw fail("This file is not available in the workspace", 403);
  }
  return parts.join("/");
}

function textOrFail(buf) {
  if (buf.length > MAX_FILE) throw fail("Select a text file up to 200 KB");
  if (buf.includes(0)) throw fail("Binary files cannot be opened");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    throw fail("Binary files cannot be opened");
  }
}

// ---------- Local folder (mounted read-only) ----------
export function localRoot(env = process.env) {
  return env.WORKSPACE_ROOT || "/workspace";
}
export async function localAvailable(root) {
  try {
    const s = await stat(root);
    if (!s.isDirectory()) return false;
    return (await readdir(root)).length > 0;
  } catch {
    return false;
  }
}
async function inside(root, path) {
  const base = await realpath(root);
  let full;
  try {
    full = await realpath(join(base, path));
  } catch {
    throw fail("Not found", 404);
  }
  // Symlinks must not lead outside the folder, nor to a hidden file inside it
  // (a link named config.txt pointing at .env).
  if (full !== base && !full.startsWith(base + sep))
    throw fail("This path is outside the workspace", 403);
  if (
    full !== base &&
    full
      .slice(base.length + 1)
      .split(sep)
      .some(hidden)
  )
    throw fail("This file is not available in the workspace", 403);
  return full;
}
export async function localList(root, path) {
  const p = cleanPath(path);
  const dir = await inside(root, p);
  if (!(await stat(dir)).isDirectory()) throw fail("Not a folder");
  const out = [];
  for (const d of await readdir(dir, { withFileTypes: true })) {
    if (hidden(d.name)) continue;
    const rel = p ? p + "/" + d.name : d.name;
    let s;
    try {
      s = await stat(await inside(root, rel));
    } catch {
      continue; // broken or escaping symlink
    }
    out.push({
      name: d.name,
      path: rel,
      type: s.isDirectory() ? "dir" : "file",
      size: s.isDirectory() ? null : s.size,
    });
    if (out.length >= MAX_ENTRIES) break;
  }
  return listing(out);
}
export async function localRead(root, path) {
  const p = cleanPath(path);
  if (!p) throw fail("Choose a file");
  const file = await inside(root, p);
  const s = await stat(file);
  if (!s.isFile()) throw fail("Not a file");
  if (s.size > MAX_FILE) throw fail("Select a text file up to 200 KB");
  return { path: p, content: textOrFail(await readFile(file)) };
}
// Sorted entries, flagged when cut off at MAX_ENTRIES.
function listing(list, more = false) {
  const truncated = more || list.length > MAX_ENTRIES;
  return { entries: sortEntries(list.slice(0, MAX_ENTRIES)), truncated };
}
function sortEntries(list) {
  return list.sort((a, b) =>
    a.type === b.type
      ? a.name.localeCompare(b.name)
      : a.type === "dir"
        ? -1
        : 1,
  );
}

// ---------- GitHub ----------
const enc = (s) => s.split("/").map(encodeURIComponent).join("/");
function repoName(repo) {
  if (!/^[\w.-]{1,100}$/.test(repo || "")) throw fail("Invalid repository");
  return repo;
}
async function gh(cfg, path, { method = "GET", body, fetcher = fetch } = {}) {
  const base = String(cfg.api_url || "https://api.github.com").replace(
    /\/+$/,
    "",
  );
  const r = await fetcher(base + path, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + cfg.token,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "virgo-ai",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error", // never forward the token to another host
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 404) throw fail("Not found on GitHub", 404);
  if (
    r.status === 429 ||
    (r.status === 403 && r.headers?.get?.("x-ratelimit-remaining") === "0")
  )
    throw fail("GitHub rate limit reached; try again in a few minutes", 429);
  if (r.status === 401 || r.status === 403)
    throw fail("GitHub refused the token for this request", 502);
  if (r.status === 409 || r.status === 422)
    throw fail(
      "GitHub rejected the change (the file or branch changed); reload and try again",
      409,
    );
  if (!r.ok) throw fail("GitHub returned HTTP " + r.status, 502);
  return r.status === 204 ? {} : r.json();
}
export function githubRepos(cfg) {
  return String(cfg.repositories || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[\w.-]{1,100}$/.test(s));
}
function ref(cfg, branch) {
  const b = branch || cfg.branch || "main";
  if (!/^[\w./-]{1,200}$/.test(b) || b.includes(".."))
    throw fail("Invalid branch");
  return b;
}
export async function githubList(cfg, repo, path, opts) {
  const p = cleanPath(path);
  const data = await gh(
    cfg,
    `/repos/${enc(cfg.owner)}/${repoName(repo)}/contents/${enc(p)}?ref=${encodeURIComponent(ref(cfg))}`,
    opts,
  );
  if (!Array.isArray(data)) throw fail("Not a folder");
  return listing(
    data
      .filter((x) => !hidden(x.name) && (x.type === "dir" || x.type === "file"))
      .map((x) => ({
        name: x.name,
        path: x.path,
        type: x.type,
        size: x.type === "file" ? x.size : null,
      })),
    data.length >= 1000, // the contents API stops at 1,000 entries
  );
}
export async function githubRead(cfg, repo, path, opts) {
  const p = cleanPath(path);
  if (!p) throw fail("Choose a file");
  const data = await gh(
    cfg,
    `/repos/${enc(cfg.owner)}/${repoName(repo)}/contents/${enc(p)}?ref=${encodeURIComponent(ref(cfg))}`,
    opts,
  );
  if (Array.isArray(data) || data.type !== "file") throw fail("Not a file");
  if (data.size > MAX_FILE || data.encoding !== "base64")
    throw fail("Select a text file up to 200 KB");
  return {
    path: p,
    content: textOrFail(Buffer.from(data.content, "base64")),
    revision: data.sha,
  };
}
// Commit one file to a fresh virgo/* branch cut from the default branch, so
// nothing lands on the default branch without a reviewed pull request.
export async function githubCommit(
  cfg,
  repo,
  { path, content, message, revision },
  opts,
) {
  const p = cleanPath(path);
  repoName(repo);
  if (!p) throw fail("Choose a file");
  if (typeof content !== "string" || Buffer.byteLength(content) > MAX_FILE)
    throw fail("Select a text file up to 200 KB");
  if (typeof message !== "string" || !message.trim() || message.length > 180)
    throw fail("Write a short commit message");
  if (!/^[a-f0-9]{40,64}$/i.test(revision || ""))
    throw fail("Reload the file before committing");
  const base = ref(cfg);
  const head = await gh(
    cfg,
    `/repos/${enc(cfg.owner)}/${repo}/git/ref/heads/${enc(base)}`,
    opts,
  );
  const branch = newBranch(message);
  await gh(cfg, `/repos/${enc(cfg.owner)}/${repo}/git/refs`, {
    ...opts,
    method: "POST",
    body: { ref: "refs/heads/" + branch, sha: head.object.sha },
  });
  await gh(cfg, `/repos/${enc(cfg.owner)}/${repo}/contents/${enc(p)}`, {
    ...opts,
    method: "PUT",
    body: {
      message: message.trim(),
      content: Buffer.from(content).toString("base64"),
      sha: revision,
      branch,
    },
  });
  const web = String(cfg.api_url || "https://api.github.com")
    .replace(/\/+$/, "")
    .replace(/^https:\/\/api\.github\.com$/, "https://github.com")
    .replace(/\/api\/v3$/, "");
  return {
    branch,
    base,
    compare: `${web}/${cfg.owner}/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`,
  };
}

// ---------- GitLab ----------
function namespace(group) {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(group || "") || group.includes(".."))
    throw fail("Invalid group or namespace");
  return group;
}
async function gl(cfg, path, { method = "GET", body, fetcher = fetch } = {}) {
  const base = String(cfg.url || "https://gitlab.com").replace(/\/+$/, "");
  const r = await fetcher(base + "/api/v4" + path, {
    method,
    headers: {
      "PRIVATE-TOKEN": cfg.token,
      Accept: "application/json",
      "User-Agent": "virgo-ai",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error", // never forward the token to another host
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 404) throw fail("Not found on GitLab", 404);
  if (r.status === 429)
    throw fail("GitLab rate limit reached; try again in a few minutes", 429);
  if (r.status === 401 || r.status === 403)
    throw fail("GitLab refused the token for this request", 502);
  if (r.status === 400 || r.status === 409 || r.status === 422)
    throw fail(
      "GitLab rejected the change (the file or branch changed); reload and try again",
      409,
    );
  if (!r.ok) throw fail("GitLab returned HTTP " + r.status, 502);
  return r.json();
}
const glProject = (cfg, repo) =>
  "/projects/" +
  encodeURIComponent(namespace(cfg.group) + "/" + repoName(repo));
export async function gitlabList(cfg, repo, path, opts) {
  const p = cleanPath(path);
  const data = [];
  let more = false;
  // GitLab pages trees at 100 entries; read up to MAX_ENTRIES.
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({
      ref: ref(cfg),
      per_page: "100",
      page: String(page),
    });
    if (p) q.set("path", p);
    const part = await gl(
      cfg,
      `${glProject(cfg, repo)}/repository/tree?${q}`,
      opts,
    );
    if (!Array.isArray(part)) throw fail("Not a folder");
    data.push(...part);
    if (part.length < 100) break;
    if (data.length >= MAX_ENTRIES) {
      more = true;
      break;
    }
  }
  return listing(
    data
      .filter(
        (x) => !hidden(x.name) && (x.type === "tree" || x.type === "blob"),
      )
      .map((x) => ({
        name: x.name,
        path: x.path,
        type: x.type === "tree" ? "dir" : "file",
        size: null,
      })),
    more,
  );
}
export async function gitlabRead(cfg, repo, path, opts) {
  const p = cleanPath(path);
  if (!p) throw fail("Choose a file");
  const data = await gl(
    cfg,
    `${glProject(cfg, repo)}/repository/files/${encodeURIComponent(p)}?ref=${encodeURIComponent(ref(cfg))}`,
    opts,
  );
  if (data.size > MAX_FILE || data.encoding !== "base64")
    throw fail("Select a text file up to 200 KB");
  return {
    path: p,
    content: textOrFail(Buffer.from(data.content, "base64")),
    revision: data.last_commit_id,
  };
}
// One commit that creates a fresh virgo/* branch from the default branch.
export async function gitlabCommit(
  cfg,
  repo,
  { path, content, message, revision },
  opts,
) {
  const p = cleanPath(path);
  const project = glProject(cfg, repo);
  if (!p) throw fail("Choose a file");
  if (typeof content !== "string" || Buffer.byteLength(content) > MAX_FILE)
    throw fail("Select a text file up to 200 KB");
  if (typeof message !== "string" || !message.trim() || message.length > 180)
    throw fail("Write a short commit message");
  if (!/^[a-f0-9]{40,64}$/i.test(revision || ""))
    throw fail("Reload the file before committing");
  const base = ref(cfg);
  const branch = newBranch(message);
  await gl(cfg, `${project}/repository/commits`, {
    ...opts,
    method: "POST",
    body: {
      branch,
      start_branch: base,
      commit_message: message.trim(),
      actions: [
        {
          action: "update",
          file_path: p,
          content: Buffer.from(content).toString("base64"),
          encoding: "base64",
          last_commit_id: revision,
        },
      ],
    },
  });
  const web = String(cfg.url || "https://gitlab.com").replace(/\/+$/, "");
  const q = new URLSearchParams({
    "merge_request[source_branch]": branch,
    "merge_request[target_branch]": base,
  });
  return {
    branch,
    base,
    compare: `${web}/${cfg.group}/${repo}/-/merge_requests/new?${q}`,
  };
}
function newBranch(message) {
  const slug =
    message
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "edit";
  return `virgo/${slug}-${Date.now().toString(36)}`;
}

const PROVIDERS = {
  github: {
    label: "GitHub",
    ready: (c) => c.owner && c.token,
    owner: (c) => c.owner,
    list: githubList,
    read: githubRead,
    commit: githubCommit,
  },
  gitlab: {
    label: "GitLab",
    ready: (c) => c.group && c.token,
    owner: (c) => c.group,
    list: gitlabList,
    read: gitlabRead,
    commit: gitlabCommit,
  },
};
export function installWorkspace({
  app,
  allow,
  event,
  settings,
  confirm = async () => false,
  env = process.env,
}) {
  const root = localRoot(env);
  async function connections() {
    return (await settings.readAll(Object.keys(PROVIDERS))).filter((c) =>
      PROVIDERS[c.kind]?.ready(c),
    );
  }
  // source = "<kind>:<connection name>/<repo>"
  async function remote(source) {
    const m = String(source || "").match(/^(github|gitlab):([^/]+)\/(.+)$/);
    if (!m) throw fail("Unknown workspace source", 404);
    const [, kind, name, repo] = m;
    const p = PROVIDERS[kind];
    const cfg = (await connections()).find(
      (c) => c.kind === kind && c.name === name,
    );
    if (!cfg) throw fail(`This ${p.label} connection is not configured`, 404);
    if (!githubRepos(cfg).includes(repo))
      throw fail("This repository is not enabled for Coder", 403);
    return { p, cfg, repo, full: `${p.owner(cfg)}/${repo}` };
  }
  const local = (s) => s === "local";

  app.use("/api/workspace", allow("Coder"));
  app.get("/api/workspace/sources", async (req, res) => {
    const out = [];
    if (await localAvailable(root))
      out.push({
        id: "local",
        kind: "local",
        label: "Server folder",
        detail: "Read-only",
      });
    for (const c of await connections())
      for (const repo of githubRepos(c))
        out.push({
          id: `${c.kind}:${c.name}/${repo}`,
          kind: c.kind,
          label: `${PROVIDERS[c.kind].owner(c)}/${repo}`,
          detail: `${PROVIDERS[c.kind].label} · ${ref(c)}`,
          commit: !!c.allow_commits,
        });
    res.json({ sources: out, admin: req.user.modules.includes("Admin") });
  });
  app.post("/api/workspace/list", async (req, res) => {
    const { source, path } = req.body || {};
    if (local(source)) return res.json(await localList(root, path));
    const { p, cfg, repo } = await remote(source);
    res.json(await p.list(cfg, repo, path));
  });
  app.post("/api/workspace/read", async (req, res) => {
    const { source, path } = req.body || {};
    let file;
    if (local(source)) file = await localRead(root, path);
    else {
      const { p, cfg, repo } = await remote(source);
      file = await p.read(cfg, repo, path);
    }
    await event(
      req,
      "Coder",
      "workspace read " + (local(source) ? "local" : source) + ":" + file.path,
    );
    res.json(file);
  });
  app.post("/api/workspace/commit", async (req, res) => {
    const { source, path, content, message, revision } = req.body || {};
    if (local(source)) throw fail("The server folder is read-only", 403);
    const { p, cfg, repo, full } = await remote(source);
    if (!cfg.allow_commits)
      throw fail("Commits are turned off for this connection", 403);
    // Fail closed: an approval requirement with no approver configured blocks.
    if (
      cfg.require_approval &&
      !(await confirm(req, `Commit ${path} to ${full}`))
    )
      throw fail(
        "This connection requires an approval. Turn on Duo approvals in Admin → Two-step first.",
        403,
      );
    const result = await p.commit(cfg, repo, {
      path,
      content,
      message,
      revision,
    });
    await event(
      req,
      "Coder",
      `workspace commit ${full}:${cleanPath(path)} -> ${result.branch}`,
    );
    res.json(result);
  });
}
