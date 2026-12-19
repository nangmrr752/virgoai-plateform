# Changelog

Notable changes to Virgo AI are recorded here. The project follows [Semantic Versioning](https://semver.org/); while the version is below 1.0.0, any release may include breaking changes, which are called out under **Breaking**.

## [Unreleased]

## [0.2.0-alpha] - 2026-12-20

### Changed
- README and roadmap repositioned around Virgo's purpose as a self-hosted AI platform for IT teams: operations integrations, Alertmanager incidents and notifications, runbooks and approvals, and security/governance now lead, with honest alpha limits (read-mostly integrations, live-validated Prometheus/Alertmanager path, other integrations mock-tested, single namespace/cluster/project per connection, no on-call roster/rotation yet).

### Added
- On-call escalation: workspace admins can escalate unacknowledged, unassigned incidents in Operations → Monitoring — the same Telegram/webhook/email channels are re-notified every ack timeout (default 15 min) up to a cap (default 5), with a marked `ESCALATION N` message. Acknowledge on the incident (recorded who/when), assigning an owner, or resolving stops it; deadlines are DB-driven and claimed atomically across replicas. See `docs/alertmanager.md`.
- Per-workspace incident notifications for Alertmanager incidents: workspace admins configure Telegram (bot token + chat ID), a generic JSON webhook (Slack-compatible `text`, optional HMAC signing) and email recipients (sent via the deployment SMTP setting) in Operations → Monitoring, with per-channel test sends and created/auto-resolved toggles. New incidents notify immediately at every severity, deduped repeats do not re-notify, delivery failures are audit-logged and never fail the webhook, and secrets are encrypted under `SETTINGS_KEY` and never shown again. See `docs/alertmanager.md`.
- Alertmanager webhook: firing Prometheus alerts create Security incidents automatically (per-workspace bearer token generated in Operations → Monitoring, shown once, stored hashed), repeat deliveries dedupe by fingerprint onto the open incident, and resolved alerts auto-resolve incidents that are still unassigned. Setup and semantics are documented in `docs/alertmanager.md`.
- IT operations dashboard with workspace-scoped, encrypted connections: read-only Kubernetes metrics, Jenkins build history and console review, GitLab CI monitoring with Duo-approved pipeline retries, Prometheus trends and firing-alert investigation, Grafana dashboard discovery, and governed log search across Elasticsearch, OpenSearch and Loki.
- Incident management: ownership, resolution targets, evidence timelines, verified firing Prometheus alerts linked as evidence, and reviewed runbooks published to workspace knowledge, agents and Studio, with approved checkpoint-guided execution and environment-scoped read-only infrastructure checks. No raw command execution.
- Governance: workspace roles and group grants with independent approval policies, OIDC group sync with session management and MFA by role, inference policies with personal quotas and AI cost reporting, searchable paginated audit history with filtered CSV export, and an optional deployment-wide chat model ID allowlist.
- Accessibility: password visibility, autofill and sign-in improvements, and a theme-aware focus ring.

## [0.1.0-alpha] - 2026-12-17

### Added
- Starter templates in empty Studio, Bots and Knowledge libraries: one click creates an editable workflow (summarize, draft a reply, English ↔ Khmer translation), assistant (customer support, translator, meeting notes) or document (handbook, FAQ, product guide) through the existing library API.
- First-run model setup help: the setup screen can check the configured model server (installation key required, available only before setup completes) and list its models so the default model ID can be picked instead of typed blind, with guidance when the server is unreachable. Docker Compose gains an optional bundled Ollama profile (`docker compose --profile ollama up -d` with `MODEL_URL=http://ollama:11434/v1`) for installs without an existing model server.

### Changed
- Open-source repository cleanup: removed internal task briefs from the repository root, added `platform/.env.example`, Dependabot updates, an EditorConfig and CODEOWNERS, renamed the backup tools image definition to `platform/Dockerfile.backup-tools`, and corrected the platform README remaining-work list.

### Added
- Email over SMTP (STARTTLS, TLS or plain for internal relays): Admin › Notifications › Email sends a test to you, emails approval requests, new high and critical incidents and AI triage to a recipient list chosen per event, and emails Studio owners when one of their runs awaits approval. Studio approvals are only sent to the owner, never to shared channels. Uses nodemailer 10.
- Duo Security: the Duo Universal Prompt as the second sign-in step for password accounts, and Duo Push to confirm approving agent tool calls, AI triage and Studio runs. Both fail closed: if Duo is unreachable or does not answer allow, nothing is signed in or approved. Duo's answers are verified (signed tokens, nonce, user, one-time state) and every outcome is audited. Configure it in Admin › Two-step with a Web SDK application for sign-in and an Auth API application for approvals.
- Two-step sign-in with authenticator apps (Google Authenticator, Microsoft Authenticator or any TOTP app). Set it up from your account (click your email in the sidebar): scan a QR code, confirm a code and save ten one-time recovery codes. Codes cannot be reused, a sign-in ticket allows five tries in five minutes, and secrets are encrypted under `SETTINGS_KEY`. Admin › Two-step can require it for administrators or everyone; password accounts without it can then only set it up. Administrators can reset a person's two-step sign-in from People. Accounts that use SSO rely on their identity provider instead.
- Notifications for approvals and incidents: agent tool approvals, new high and critical security incidents and AI triage awaiting approval are sent to every enabled webhook (HMAC-signed), Microsoft Teams and Telegram destination, chosen per destination. Each item is sent once across replicas, items older than an hour are never announced, messages carry titles and links but never tool arguments or log content, and Admin › Notifications lists recent deliveries. Links such as `/#Security` open that page. `NOTIFY_INTERVAL_MS` sets the check interval (default 15 seconds).
- Admin console with grouped sections: People, Usage, Audit, Models, Providers, Sign-in, Two-step, Notifications, Source control, Connectors and MCP tools. Settings for AI providers, LDAP, authenticator apps, Duo, webhook, Microsoft Teams, Telegram, SMTP, GitHub, GitLab, Elasticsearch, OpenTelemetry, SIEM/syslog and Imperva are validated and stored; secret fields are encrypted with AES-256-GCM under `SETTINGS_KEY`, are never returned to the browser, and only field names reach the audit log. Webhook (HMAC-signed), Teams and Telegram can send a test now; the other integrations are stored for the runtime work that follows. Set `SETTINGS_KEY` to save secrets.
- Cancel queued or pending Studio runs, even while an automation is paused, with race-safe transitions and an audit event. Run history is paginated and filterable, with totals counted across all pages, so every pending review stays reachable.
- Refined interface polish: shared design tokens, smoother controls and focus states, a frosted header, and subtle page, card and message motion that respects reduced-motion settings.
- Studio schedules, webhook triggers, approval checkpoints, two-stage workflow automation, parallel source reads and private run history.
- Advanced Studio canvas with connected branches, bounded repeats, variables, team knowledge, configured HTTP sources, live execution steps and version history.
- Studio canvas with conditional cards, zoom, reordering and private workflow copies.
- Separate Prometheus listener, backup success reporting, optional ServiceMonitor and alert rules.
- Optional age-encrypted S3 backups and monthly recovery drills verify restored data and migration history.
- API replicas share PostgreSQL sign-in limits and chat leases. Set `INFERENCE_CAPACITY` to change the global limit of eight streams. Helm supports rolling updates, node spreading and a disruption budget for multiple replicas.
- Chat can use approved MCP tools: choose them under Chat settings. The answer shows which tools were used, and each call is audited and counts toward the tool's daily limit. Tools that need a person to review each call stay in Agents.
- Tool-call approval for agents: a run pauses before a tool call that needs a person, shows the tool and its arguments, and continues when approved or denied. MCP write tools without "Allow without human review" now work this way, and agents can require approval for every tool call. Approvals expire after 24 hours.
- Agent runs are queued and run in the background. They survive restarts, can be cancelled, and the run panel keeps following a run after the page is reloaded. A run interrupted in the middle of a tool call fails instead of repeating the call.
- MCP tools: an optional daily call limit per workspace, call statistics in Admin, and a test call from Admin to check a tool works.
- Agents can use approved MCP tools. Administrators approve each tool and mark it read only or able to change data; arguments are validated before each call and every call is audited.
- Admin → Integrations: register remote MCP servers and discover their tools. Discovered tools are pinned by hash and stay unapproved; agents cannot use them yet.
- Chat, Knowledge, Coder, Security, Studio, Bots, Agents and Administration workspaces.
- Checksummed database migrations, scheduled Kubernetes backups and a restore helper.
- Hardened Docker and Compose runtime, Helm chart with configurable probes and optional TLS ingress.
- Desktop and mobile browser smoke tests in CI.
