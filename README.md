<p align="center"><img src="platform/public/logo.svg" width="92" alt="Virgo AI"></p>

# Virgo AI Platform

[![CI](https://github.com/nangmrr752/virgoai-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/nangmrr752/virgoai-platform/actions/workflows/ci.yml) [![License: AGPL v3 or later](https://img.shields.io/badge/License-AGPL_v3_or_later-blue.svg)](LICENSE)

Self-hosted AI for teams, with a Khmer-inspired interface and support for local, OpenAI-compatible model servers.

**Alpha release.** Use test data while evaluating the platform. You supply the inference server and model weights.

![Virgo dashboard with activity and workspace shortcuts](docs/overview.png)

*Administrator view with sample activity. Available workspaces depend on the signed-in account.*

| Workspace | What you can do |
| --- | --- |
| Chat | Stream Markdown responses, attach documents, choose models and use optional English or Khmer voice services |
| Knowledge | Publish role-scoped documents and retrieve passages by keyword or optional pgvector search |
| Coder | Test JavaScript locally, review code and optionally edit configured GitHub or GitLab files |
| Security | Review redacted logs and import authorized read-only Kubernetes and Elasticsearch data |
| Operations | Monitor Kubernetes, Prometheus, Grafana, Jenkins and GitLab; Alertmanager alerts open incidents automatically |
| Studio and Bots | Build versioned workflows with branching, knowledge and approved HTTP sources, and share team assistants |
| Administration | Manage accounts, team access, model routing, usage and optional OIDC sign-in |

## Quick start

Install Docker Compose and OpenSSL. You also need a model server with a chat model available — either one you already run, or the bundled Ollama profile:

- **Your own server (default):** start a model server such as Ollama on the Docker host. The default endpoint is `http://host.docker.internal:11434/v1`. For other deployments add `MODEL_URL` to the private environment file before starting.
- **Bundled Ollama:** set `MODEL_URL=http://ollama:11434/v1` in `platform/.env`, start with `docker compose --profile ollama up -d --build`, then pull a model once with `docker compose exec ollama ollama pull llama3.1:8b`.

See [`platform/.env.example`](platform/.env.example) for every setting; copy it to `platform/.env` and replace every placeholder, or generate the two required secrets as shown below.

```sh
git clone https://github.com/nangmrr752/virgoai-platform.git
cd virgoai-platform/platform
umask 077
test -e .env || printf 'DB_PASSWORD=%s\nSETUP_KEY=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
docker compose up -d --build
```

Open [localhost:3080](http://localhost:3080) on the Docker host. Enter the setup key from `platform/.env`, an organization name and administrator credentials. Use **Check model server** on the setup screen to confirm the model endpoint is reachable from the application container and pick a model ID from the list it returns; if it cannot connect, the screen explains how to fix it, and you can still create the organization and correct the model later in Admin → Models. Keep the setup key private.

## Documentation

- [Installation, configuration, testing and feature limits](platform/README.md)
- [Alertmanager webhook: alerts open incidents automatically](docs/alertmanager.md)
- [Run on Cloudflare (Workers + Containers)](docs/cloudflare-containers.md)
- [Optional isolated Coder executor](coder-executor/README.md)
- [Kubernetes Helm chart](platform/helm)
- [Roadmap](ROADMAP.md) and [changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md), [code of conduct](CODE_OF_CONDUCT.md) and [security reporting](SECURITY.md)

## License

[GNU AGPL v3 or later](LICENSE). The bundled Khmer font includes its [SIL Open Font License](platform/public/OFL-NotoSansKhmer.txt).
