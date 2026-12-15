import { buildDocker } from "./docker.js";
import { pathToFileURL } from "node:url";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = Number(process.env.PORT || 8788);
const TOKEN = process.env.CODER_EXECUTOR_TOKEN || "";
const GITHUB_TOKEN = process.env.CODER_GITHUB_TOKEN || "";
const GITLAB_TOKEN = process.env.CODER_GITLAB_TOKEN || "";
const GITLAB_URL = (process.env.CODER_GITLAB_URL || "https://gitlab.com").replace(/\/+$/, "");
const MAX_BODY = 1_000_000;
const MAX_LOG = 12_000;
const TIMEOUT = 60_000;
const ALLOWED_REPOS = new Set(
  (process.env.CODER_ALLOWED_REPOS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
const ALLOWED_BRANCH_PREFIXES = (process.env.CODER_ALLOWED_BRANCH_PREFIXES || "virgo/")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const MAX_ACTIVE_JOBS = Math.max(
  1,
  Math.min(8, Number.parseInt(process.env.CODER_EXECUTOR_MAX_JOBS || "2", 10) || 2),
);
let activeJobs = 0;

function equalSecret(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request body too large."), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
export function run(command, args, options = {}) {
  const { input, maxLog = MAX_LOG, timeoutMs = TIMEOUT, signal, ...spawnOptions } = options;
  return new Promise((resolve) => {
    const child = spawn(command, args, { ...spawnOptions, shell: false, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    if (input) { child.stdin.on("error", () => {}); child.stdin.end(input); }
    const abort = () => child.kill("SIGKILL");
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    let stdout = "", stderr = "", timedOut = false;
    const collect = (target, chunk) => {
      const value = target + chunk.toString();
      return value.length > maxLog ? value.slice(-maxLog) : value;
    };
    child.stdout.on("data", (chunk) => { stdout = collect(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = collect(stderr, chunk); });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    child.on("error", (err) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); resolve({ code: 127, stdout, stderr: `${stderr}\n${err.message}`, timedOut }); });
    child.on("close", (code) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); resolve({ code: code ?? 1, stdout, stderr, timedOut }); });
  });
}
// Hide a secret in text (an empty secret means nothing to hide — splitting on "" would mangle the text).
const redact = (text, secret) => (secret ? String(text).split(secret).join("[redacted]") : String(text));

function gitAuth(source) {
  if (source === "github") {
    if (!GITHUB_TOKEN) throw new Error("Executor is missing CODER_GITHUB_TOKEN.");
    return { username: "x-access-token", password: GITHUB_TOKEN, host: "github.com" };
  }
  if (source === "gitlab") {
    if (!GITLAB_TOKEN) throw new Error("Executor is missing CODER_GITLAB_TOKEN.");
    return { username: "oauth2", password: GITLAB_TOKEN, host: new URL(GITLAB_URL).host };
  }
  throw new Error("Unsupported repository provider.");
}
function repoUrl(repo, source) {
  if (source === "github") {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "") || repo.includes("..")) throw new Error("Invalid GitHub repository name.");
    return `https://github.com/${repo}.git`;
  }
  if (source === "gitlab") {
    const name = String(repo || "").replace(/^gitlab:/, "");
    if (!/^[\w.-]+(?:\/[\w.-]+){1,5}$/.test(name) || name.includes("..")) throw new Error("Invalid GitLab repository name.");
    return `${GITLAB_URL}/${name}.git`;
  }
  throw new Error("Unsupported repository provider.");
}
export function validBranch(branch) {
  return typeof branch === "string" && branch.length <= 100 &&
    /^[\w./-]+$/.test(branch) && !branch.includes("..") && !branch.startsWith("-") && !branch.startsWith("/") && !branch.endsWith("/");
}

export function assertAllowedTarget({ repo, source, branch } = {}) {
  const key = String(source || "").toLowerCase() + ":" + String(repo || "").toLowerCase();
  if (!ALLOWED_REPOS.has(key))
    throw new Error("Repository is not on the executor allowlist.");
  if (!validBranch(branch) || !ALLOWED_BRANCH_PREFIXES.some((prefix) => branch.startsWith(prefix)))
    throw new Error("Branch is outside the executor allowlist.");
}
export async function applyChanges(workspace, changes) {
  for (const change of changes) {
    if (!change || typeof change.path !== "string" || !change.path || change.path.includes("\\") ||
        change.path.startsWith("/") || change.path.split("/").some((part) => !part || part === "." || part === ".." || part === ".git") ||
        typeof change.content !== "string" || change.content.length > 300_000) {
      throw new Error("Invalid file path or contents in proposed changes.");
    }
    const destination = path.resolve(workspace, change.path);
    if (!destination.startsWith(workspace + path.sep)) throw new Error("Proposed file escapes the workspace.");
    let current = workspace;
    for (const part of change.path.split("/")) {
      current = path.join(current, part);
      const stat = await fs.lstat(current).catch((err) => { if (err.code === "ENOENT") return null; throw err; });
      if (stat?.isSymbolicLink()) throw new Error("Proposed changes cannot follow symlinks.");
    }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, change.content, { encoding: "utf8", flag: "w" });
  }
}
async function validate(body, { signal } = {}) {
  const { repo, source, branch, changes } = body || {};
  assertAllowedTarget({ repo, source, branch });
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 30) throw new Error("Send 1–30 changed files.");
  const url = repoUrl(repo, source);
  const auth = gitAuth(source);
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "virgo-coder-"));
  const askpass = path.join(workspace, ".git-askpass.sh");
  const started = Date.now();
  try {
    // Credentials are supplied through a temporary askpass helper and never added to the clone URL.
    await fs.writeFile(askpass, "#!/bin/sh\ncase \"$1\" in *Username*) printf '%s' \"$GIT_USERNAME\" ;; *) printf '%s' \"$GIT_PASSWORD\" ;; esac\n", { mode: 0o700 });
    const env = {
      ...process.env,
      GIT_ASKPASS: askpass,
      GIT_TERMINAL_PROMPT: "0",
      GIT_USERNAME: auth.username,
      GIT_PASSWORD: auth.password,
    };
    const clone = await run("git", ["clone", "--depth", "1", "--single-branch", "--branch", branch, url, path.join(workspace, "repo")], { cwd: workspace, env, signal });
    // Never let a token git echoed back reach the error text.
    if (clone.code !== 0) throw new Error(`Git clone failed: ${redact(clone.stderr, auth.password).slice(-2000)}`);
    const project = path.join(workspace, "repo");
    await fs.rm(askpass, { force: true });
    await applyChanges(project, changes);
    // The sandbox runs as UID 1000; make the disposable clone writable by that UID.
    const ownership = await run("chown", ["-R", "1000:1000", project], { cwd: workspace });
    if (ownership.code !== 0)
      throw new Error("Could not prepare the repository for non-root sandbox execution.");
    const packagePath = path.join(project, "package.json");
    let pkg;
    try { pkg = JSON.parse(await fs.readFile(packagePath, "utf8")); } catch { throw new Error("This first executor version validates Node.js projects with package.json only; no tests were run."); }
    if (!pkg.scripts || typeof pkg.scripts.test !== "string" || !pkg.scripts.test.trim()) {
      throw new Error("No package.json test script is configured. Add a test script before enabling auto-merge; no tests were run.");
    }
    const lock = await Promise.all(["package-lock.json", "npm-shrinkwrap.json"].map((name) => fs.access(path.join(project, name)).then(() => true, () => false)));
    const installArgs = lock.some(Boolean) ? ["ci", "--ignore-scripts", "--no-audit", "--no-fund"] : ["install", "--ignore-scripts", "--no-audit", "--no-fund"];
    // Dependency installation occurs in an ephemeral container with no credentials mounted. It may need
    // network access for package downloads; actual tests run in a separate no-network container.
    const install = await run("docker", [
      "run", "--rm", "--network=bridge", "--read-only", "--user=1000:1000",
      "--cap-drop=ALL", "--security-opt=no-new-privileges",
      "--memory=1g", "--memory-swap=1g", "--cpus=2", "--pids-limit=128",
      "--tmpfs", "/tmp:rw,nosuid,nodev,size=128m",
      "-e", "HOME=/tmp", "-e", "npm_config_cache=/tmp/npm-cache",
      "-v", `${project}:/workspace`, "-w", "/workspace", "node:22-alpine",
      "npm", ...installArgs,
    ], { cwd: project, signal });
    if (install.code !== 0) return { ok: false, exitCode: install.code, command: `npm ${installArgs.join(" ")}`, stdout: install.stdout, stderr: install.stderr, durationMs: Date.now() - started };
    // Run only the repository-declared test script, without network, secrets, or Docker socket access.
    const test = await run("docker", [
      "run", "--rm", "--network=none", "--read-only", "--user=1000:1000",
      "--cap-drop=ALL", "--security-opt=no-new-privileges",
      "--memory=1g", "--memory-swap=1g", "--cpus=2", "--pids-limit=128",
      "--tmpfs", "/tmp:rw,nosuid,nodev,size=128m",
      "-e", "HOME=/tmp",
      "-v", `${project}:/workspace`, "-w", "/workspace", "node:22-alpine",
      "npm", "test",
    ], { cwd: project, signal });
    return {
      ok: test.code === 0,
      exitCode: test.code,
      command: "npm test",
      stdout: `${install.stdout}\n${test.stdout}`.slice(-MAX_LOG),
      stderr: `${install.stderr}\n${test.stderr}`.slice(-MAX_LOG),
      durationMs: Date.now() - started,
    };
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
}
export const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
  if (req.method !== "POST" || !["/v1/preview","/v1/validate", "/v1/docker/build", "/v1/docker/status"].includes(req.url)) return send(res, 404, { error: "Not found." });
  if (!TOKEN || !equalSecret(req.headers.authorization?.replace(/^Bearer\s+/i, ""), TOKEN)) return send(res, 401, { error: "Unauthorized." });
  try {
    const body = await readBody(req);
    if (activeJobs >= MAX_ACTIVE_JOBS)
      return send(res, 429, { error: "Executor is busy. Retry when an active job finishes." });
    activeJobs += 1;
    try {
    if(req.url==="/v1/preview"){
      if (process.env.CODER_PREVIEW_ENABLED!=="1") return send(res,403,{error:"Preview disabled"})
      if(typeof body.html!=="string"||!body.html||body.html.length>100000)return send(res,400,{error:"Invalid HTML"})
      const output=await run("docker",["run","--pull=never","--rm","-i","--network=none","--read-only","--tmpfs","/tmp:rw,nosuid,nodev,size=128m","--cap-drop=ALL","--security-opt=no-new-privileges","--memory=768m","--cpus=1","--pids-limit=160","virgo-preview:local"],{input:body.html,maxLog:3000000,timeoutMs:30000})
      if(output.code!==0)return send(res,502,{error:"Playwright render failed"})
      return send(res,200,{images:JSON.parse(output.stdout)})
    }
    if (req.url === "/v1/docker/status") {
      const engine = await run("docker", ["version", "--format", "{{.Server.Version}}"]);
      const buildx = await run("docker", ["buildx", "version"]);
      return send(res, 200, { enabled: process.env.CODER_DOCKER_ENABLED === "1", dockerAvailable: engine.code === 0, buildxAvailable: buildx.code === 0 });
    }
    const aborter = new AbortController();
    res.on("close", () => { if (!res.writableEnded) aborter.abort(); });
    let result;
    if (req.url === "/v1/docker/build") {
      result = await buildDocker(body, { run, checkout: checkoutRepository, applyChanges, signal: aborter.signal });
    } else result = await validate(body, { signal: aborter.signal });
    if (!res.destroyed) return send(res, 200, result);
    } finally {
      activeJobs -= 1;
    }
  } catch (err) {
    return send(res, err.status || 400, { error: String(err.message || "Validation failed.").slice(0, 3000) });
  }
});
server.headersTimeout = 10_000;
server.requestTimeout = 550_000;
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) server.listen(PORT, "0.0.0.0", () => console.log(`Coder executor listening on ${PORT}`));

export async function checkoutRepository(workspace, body, { signal } = {}) {
  assertAllowedTarget(body);
  const url = repoUrl(body.repo, body.source), auth = gitAuth(body.source);
  const askpass = path.join(workspace, "git-askpass.sh");
  try {
    await fs.writeFile(askpass, '#!/bin/sh\ncase "$1" in *Username*) printf %s "$GIT_USERNAME" ;; *) printf %s "$GIT_PASSWORD" ;; esac\n', { mode: 0o700 });
    const env = { ...process.env, GIT_ASKPASS: askpass, GIT_TERMINAL_PROMPT: "0", GIT_USERNAME: auth.username, GIT_PASSWORD: auth.password };
    const project = path.join(workspace, "repo");
    const result = await run("git", ["clone", "--depth", "1", "--single-branch", "--branch", body.branch, url, project], { cwd: workspace, env, signal });
    if (result.code !== 0) throw new Error(`Git clone failed: ${redact(result.stderr, auth.password).slice(-2000)}`);
    return project;
  } finally { await fs.rm(askpass, { force: true }); }
}
