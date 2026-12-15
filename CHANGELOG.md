# Changelog

Notable changes to Virgo AI are recorded here. The project follows [Semantic Versioning](https://semver.org/); while the version is below 1.0.0, any release may include breaking changes, which are called out under **Breaking**.

## [Unreleased]

### Added
- Agent runs are queued and run in the background. They survive restarts, can be cancelled, and the run panel keeps following a run after the page is reloaded. A run interrupted in the middle of a tool call fails instead of repeating the call.
- MCP tools: an optional daily call limit per workspace, call statistics in Admin, and a test call from Admin to check a tool works.
- Agents can use approved MCP tools. Administrators approve each tool and mark it read only or able to change data; arguments are validated before each call and every call is audited.
- Admin → Integrations: register remote MCP servers and discover their tools. Discovered tools are pinned by hash and stay unapproved; agents cannot use them yet.
- Chat, Knowledge, Coder, Security, Studio, Bots, Agents and Administration workspaces.
- Checksummed database migrations, scheduled Kubernetes backups and a restore helper.
- Hardened Docker and Compose runtime, Helm chart with configurable probes and optional TLS ingress.
- Desktop and mobile browser smoke tests in CI.
