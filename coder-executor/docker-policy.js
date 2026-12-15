// Shared validation for Worker requests and the Docker executor. No shell command text is accepted.
export function registryTarget(value) {
  const host = String(value?.registry || "").trim().toLowerCase();
  const repository = String(value?.repository || "").trim();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+(?::\d{1,5})?$/.test(host) || /^\d+\.\d+\.\d+\.\d+/.test(host) || /(?:^|\.)(localhost|local|internal|lan)(?::\d+)?$/.test(host)) throw new Error("Use a registry hostname such as docker.io or ghcr.io, without a URL path.");
  // A port, if given, must be 1-65535 (":0", ":00" or ":70000" are rejected here with a clear message).
  const port = host.match(/:(\d+)$/)?.[1];
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) throw new Error("Invalid registry port.");
  if (repository.length > 200 || !/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(repository)) throw new Error("Use a lowercase registry repository such as your-team/your-app.");
  return { registry: host, repository };
}
export function repoPath(value, fallback = ".") {
  const text = value == null || value === "" ? fallback : String(value);
  if (text === ".") return text;
  if (text.length > 240 || text.includes("\\") || text.startsWith("/") || text.split("/").some((p) => !p || p === "." || p === ".." || p === ".git") || /[\x00-\x1f]/.test(text)) throw new Error("Docker paths must stay inside the repository.");
  return text;
}
export function dockerOptions(value = {}) {
  const context = repoPath(value.context, "."), dockerfile = repoPath(value.dockerfile, "Dockerfile");
  if (dockerfile === ".") throw new Error("Choose a Dockerfile path.");
  const tag = value.tag ? String(value.tag) : "";
  if (tag && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(tag)) throw new Error("Invalid Docker image tag.");
  const platform = String(value.platform || "linux/amd64");
  if (!["linux/amd64", "linux/arm64"].includes(platform)) throw new Error("Choose linux/amd64 or linux/arm64.");
  const stage = String(value.stage || "");
  if (stage && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}$/.test(stage)) throw new Error("Invalid build stage.");
  const args = value.buildArgs || {};
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length > 20 || Object.entries(args).some(([k,v]) => !/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(k) || typeof v !== "string" || v.length > 2000 || /[\x00-\x1f]/.test(v))) throw new Error("Use at most 20 non-secret string build arguments.");
  return { context, dockerfile, tag, platform, stage, buildArgs: args, push: value.push === true };
}
