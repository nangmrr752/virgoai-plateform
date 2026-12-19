# Roadmap

Virgo AI is in **alpha**. Interfaces, configuration and the database schema may change between releases. Evaluate it with test data on an isolated network.

Virgo is a self-hosted AI platform for IT teams: operations visibility, incident response with AI assistance, and the chat, knowledge and automation tools around them — on your infrastructure, with your model server.

This page lists the work that is still outstanding in each area. For what is already available, see the [README](README.md) and the [feature table](platform/README.md#roadmap-preview). Items are not in priority order and carry no dates; entries marked *(idea)* are directions under consideration, not commitments.

## Recently shipped

- Alertmanager webhook: firing alerts open deduped incidents automatically, resolved alerts auto-resolve unassigned incidents ([docs](docs/alertmanager.md)).
- Incident notifications via Telegram, generic webhook and email, with per-channel test sends.
- On-call escalation for unacknowledged incidents (ack timeout, capped repeats, acknowledge to stop).
- Live end-to-end validation of the Prometheus + Alertmanager path against real Prometheus 3.17 and Alertmanager 0.35.1 (December 2026).
- IT operations dashboard: Kubernetes, Jenkins, GitLab CI, Prometheus, Grafana and Elasticsearch/OpenSearch/Loki log search.
- Incident runbooks with independent review and approved, checkpoint-guided execution.
- Workspace roles, OIDC group sync, MFA by role, inference policies, quotas, cost reporting and audit CSV export.

## Outstanding work by area

| Area | Outstanding |
| --- | --- |
| Operations | Live-infrastructure validation against real clusters (Prometheus + Alertmanager path validated live, December 2026) ([design](docs/design/production-readiness.md)); multiple namespaces, clusters and projects per connection; more providers *(idea: AWS, Azure, GCP health)* |
| Incidents and alerting | On-call rotations/rosters *(idea)*; SLA management; retention automation; SIEM export; approved remediation execution beyond manual checkpoints |
| Security | Alert routing rules beyond Alertmanager; external audit forwarding |
| Access | Multi-workspace membership, SCIM provisioning, direct LDAP |
| Chat and models | Model comparison, conversation folders, request queue, GPU management |
| Knowledge | OCR for scanned documents, source synchronization |
| Coder | Multi-file transactions, pull requests and merge |
| Studio, Bots and Agents | Parallel model branches, external channels |
| Voice | Duplex streaming, verified Khmer model quality |
| Analytics | Exact tokenization without provider usage metadata |

## Proposing changes

Open a [feature request](https://github.com/nangmrr752/virgoai-platform/issues/new?template=feature_request.yml) describing the problem before starting large work, so the approach can be agreed first. Small fixes can go straight to a pull request; see [CONTRIBUTING.md](CONTRIBUTING.md).
