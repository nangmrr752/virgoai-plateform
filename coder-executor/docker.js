import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { registryTarget, dockerOptions } from "./docker-policy.js";

const DIGEST = /^sha256:[a-f0-9]{64}$/;
async function inside(project, relative, directory) {
  let current = project;
  if (relative !== ".") for (const part of relative.split("/")) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw new Error("Docker paths cannot follow symlinks.");
  }
  const stat = await fs.stat(current);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error(directory ? "Build context is not a directory." : "Dockerfile is not a regular file.");
  return current;
}
export async function buildDocker(body, { run, checkout, applyChanges, signal, enabled = process.env.CODER_DOCKER_ENABLED === "1" }) {
  if (!enabled) throw new Error("Docker builds are disabled on the executor. Set CODER_DOCKER_ENABLED=1 on a dedicated build host.");
  const target = registryTarget(body.registry);
  const options = dockerOptions(body.options);
  if (options.push && (!body.registry.username || !body.registry.password)) throw new Error("Registry credentials are required for image publishing.");
  if (!Array.isArray(body.changes) || body.changes.length > 30) throw new Error("Provide up to 30 proposed files.");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "virgo-docker-"));
  const config = path.join(root, "docker-config");
  const localTag = `virgo-coder-build-${crypto.randomUUID()}:temporary`;
  const started = Date.now();
  const secrets = [body.registry.password, process.env.CODER_EXECUTOR_TOKEN, process.env.CODER_GITHUB_TOKEN, process.env.CODER_GITLAB_TOKEN].filter(Boolean);
  if (body.registry.password) secrets.push(Buffer.from(`${body.registry.username}:${body.registry.password}`).toString("base64"));
  const clean = (value) => secrets.reduce((s,key) => s.split(key).join("[redacted]"), String(value || "")).slice(-12000);
  let stdout = "", stderr = "", image = "", loaded = false;
  const dockerEnv = { PATH: process.env.PATH, DOCKER_CONFIG: config, ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}), ...(process.env.DOCKER_CERT_PATH ? { DOCKER_CERT_PATH: process.env.DOCKER_CERT_PATH } : {}), ...(process.env.DOCKER_TLS_VERIFY ? { DOCKER_TLS_VERIFY: process.env.DOCKER_TLS_VERIFY } : {}) };
  try {
    const project = await checkout(root, body, { signal });
    const revision = await run("git", ["rev-parse", "HEAD"], { cwd: project, signal });
    if (revision.code !== 0 || !/^[a-f0-9]{40,64}$/.test(revision.stdout.trim())) throw new Error("Could not identify the cloned repository revision.");
    await applyChanges(project, body.changes);
    await fs.rm(path.join(project, ".git"), { recursive: true, force: true });
    const context = await inside(project, options.context, true);
    const dockerfile = await inside(project, options.dockerfile, false);
    const tag = options.tag || `build-${revision.stdout.trim().slice(0,12)}-${crypto.randomUUID().slice(0,8)}`;
    image = `${target.registry}/${target.repository}:${tag}`;
    await fs.mkdir(config, { mode: 0o700 });
    if (body.registry.password) {
      const login = await run("docker", ["--config", config, "login", target.registry, "--username", body.registry.username, "--password-stdin"], { cwd: root, env: dockerEnv, input: body.registry.password + "\n", signal });
      if (login.code !== 0) return { ok: false, pushed: false, exitCode: login.code, image, stdout: clean(login.stdout), stderr: clean(login.stderr), durationMs: Date.now()-started };
    }
    const metadata = path.join(root, "metadata.json");
    const args = ["--config", config, "buildx", "build", "--progress=plain", "--resource", "memory=2g", "--resource", "cpu-quota=200000", "--resource", "cpu-period=100000", "--file", dockerfile, "--platform", options.platform, "--metadata-file", metadata, "--tag", options.push ? image : localTag, "--label", `org.opencontainers.image.revision=${revision.stdout.trim()}`];
    if (options.stage) args.push("--target", options.stage);
    for (const [key,value] of Object.entries(options.buildArgs)) args.push("--build-arg", `${key}=${value}`);
    args.push(options.push ? "--push" : "--load", context);
    loaded = !options.push;
    const result = await run("docker", args, { cwd: root, env: dockerEnv, signal, timeoutMs: 300000 });
    stdout = clean(result.stdout); stderr = clean(result.stderr);
    if (result.code !== 0 || result.timedOut || signal?.aborted) return { ok: false, pushed: false, exitCode: result.code || 1, image, stdout, stderr: stderr || "Build stopped or timed out.", durationMs: Date.now()-started };
    const meta = JSON.parse(await fs.readFile(metadata, "utf8"));
    const digest = meta["containerimage.digest"] || (!options.push && meta["containerimage.config.digest"]);
    if (!DIGEST.test(digest || "")) throw new Error("Build completed without a verifiable image digest. Publication is unconfirmed.");
    return { ok: true, pushed: options.push, exitCode: 0, image, digest, revision: revision.stdout.trim(), proposedFiles: body.changes.length, stdout, stderr, durationMs: Date.now()-started };
  } catch (err) {
    return { ok: false, pushed: false, exitCode: 1, image, stdout, stderr: clean(err.message), durationMs: Date.now()-started };
  } finally {
    if (loaded) await run("docker", ["--config", config, "image", "rm", localTag], { env: dockerEnv }).catch(() => {});
    await fs.rm(root, { recursive: true, force: true });
  }
}
