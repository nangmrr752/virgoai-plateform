# Run Virgo AI Platform on Cloudflare (Workers + Containers)

The platform runs unchanged, from `platform/Dockerfile`, in a **Cloudflare Container** behind a small
Worker (`cloudflare/`). One container serves the site; it sleeps after 30 quiet minutes and wakes on the
next request (the first request after sleeping takes a few seconds). Cloudflare Containers need a
**Workers Paid** plan.

Cloudflare doesn't host PostgreSQL, so the database is a hosted PostgreSQL service, and the model is
any OpenAI-compatible endpoint reachable from the internet.

## 1. Create the database

Create a PostgreSQL 15+ database with a hosted provider (for example Neon, Supabase or Crunchy Bridge).
Copy its connection string and make sure it ends with `?sslmode=require`. The platform creates its
tables on first start. For pgvector search, enable the `vector` extension in that database.

## 2. Pick the model

Set `MODEL_URL` to an OpenAI-compatible base URL reachable from the internet (for example
`https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, or your own server behind HTTPS) and put
its key in the `MODEL_KEY` secret. A model server on your own PC (`localhost:11434`) is not reachable
from Cloudflare.

## 3. Set the Worker's settings

From the `cloudflare/` folder, with Wrangler signed in (`npx wrangler login`):

```sh
npm install
npx wrangler secret put DATABASE_URL   # postgres://…?sslmode=require
npx wrangler secret put SETUP_KEY      # at least 16 random characters: openssl rand -hex 32
npx wrangler secret put SETTINGS_KEY   # openssl rand -hex 32; seals saved secrets and two-step sign-in. Keep it: losing it makes them unreadable
npx wrangler secret put MODEL_KEY      # your model provider's key
```

Set the public address and the model URL as plain variables in `cloudflare/wrangler.jsonc` under
`vars` (or in the dashboard): `ORIGIN` (for example `https://team.example.org`, no trailing slash) and
`MODEL_URL`. Optional settings from the platform README (OIDC, embeddings, voice, Coder executor,
project integration) are forwarded the same way: secrets with `wrangler secret put`, the rest in `vars`.

## 4. Deploy

Either:

- **GitHub Actions**: add repository secrets `CLOUDFLARE_API_TOKEN` (a token with *Workers Scripts:
  Edit* and *Containers: Edit*) and `CLOUDFLARE_ACCOUNT_ID`, then run **Actions → Deploy to
  Cloudflare → Run workflow**.
- **Your computer** with Docker running: `cd cloudflare && npx wrangler deploy`.

Cloudflare's own Workers Builds can't build this image (its builder refuses `RUN` steps), so deploy
with one of the two options above.

## 5. Finish setup

1. In the Cloudflare dashboard, add your custom domain to the `virgoai-platform` Worker (the same
   host as `ORIGIN`).
2. Open it, enter the `SETUP_KEY`, an organization name, administrator account and the exact model ID.
3. For OIDC sign-in, register `ORIGIN` + `/api/callback` with your identity provider.

The site shows a short "not configured" message until `DATABASE_URL`, `SETUP_KEY` and `ORIGIN` are set.

## Notes

- **Data** lives in your PostgreSQL database; the container itself keeps nothing between restarts.
  Back up the database with your provider's tools.
- **Limits**: one container (`max_instances: 1`, `standard` size). The platform keeps some state in
  memory, so don't raise `max_instances` without testing.
- **Cost**: Workers Paid, container running time while awake, and your database and model provider.
