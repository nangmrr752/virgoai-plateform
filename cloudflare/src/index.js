// Runs the Virgo AI Platform (platform/Dockerfile) in a Cloudflare Container behind this Worker.
// One container instance serves the whole site; it sleeps after a quiet period and wakes on the next
// request. Settings and secrets set on this Worker are passed to the container as environment variables.
import { Container, getContainer } from "@cloudflare/containers";

// Settings forwarded to the platform. Secrets: DATABASE_URL, SETUP_KEY, SETTINGS_KEY, MODEL_KEY, CODER_EXECUTOR_TOKEN,
// PROJECT_TOKEN. Plain variables: everything else.
const FORWARD = [
  "DATABASE_URL", "PG_POOL_MAX", "SETUP_KEY", "ORIGIN", "MODEL_URL", "MODEL_KEY", "EMBEDDING_MODEL",
  "MAX_RESPONSE_TOKENS", "MODEL_USAGE_STREAM", "INFERENCE_CAPACITY", "STT_LANGUAGE", "TTS_VOICE_EN", "TTS_VOICE_KM",
  "OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_SCOPE", "OIDC_GROUP", "OIDC_JIT", "OIDC_ROLE_RULES",
  "CODER_EXECUTOR_URL", "CODER_EXECUTOR_TOKEN", "PROJECT_API", "PROJECT_FILES", "PROJECT_TEAM", "PROJECT_TOKEN",
  "PROJECT_WRITE", "STUDIO_HTTP_SOURCES", "AGENT_WORKERS", "AGENT_RECOVERY_MS", "SETTINGS_KEY",
];

export class VirgoPlatform extends Container {
  defaultPort = 3080;
  sleepAfter = "30m";
  enableInternet = true; // reaches the PostgreSQL database and the model server
  constructor(ctx, env) {
    super(ctx, env);
    const vars = { NODE_ENV: "production", PORT: "3080", TRUST_PROXY: "true" };
    for (const key of FORWARD) if (env[key] !== undefined && env[key] !== "") vars[key] = String(env[key]);
    this.envVars = vars;
  }
  onError(error) {
    console.error("Virgo AI Platform container error:", error?.message || error);
    throw error;
  }
}

export default {
  async fetch(request, env) {
    const missing = ["DATABASE_URL", "SETUP_KEY", "ORIGIN"].filter((k) => !env[k]);
    if (missing.length) return new Response(`Virgo AI Platform is not configured yet. Missing: ${missing.join(", ")}. See docs/cloudflare-containers.md.`, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
    return getContainer(env.VIRGO_PLATFORM, "main").fetch(request);
  },
};
