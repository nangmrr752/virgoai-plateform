# Roadmap

Virgo AI is in **alpha**. Interfaces, configuration and the database schema may change between releases. Evaluate it with test data on an isolated network.

This page lists the work that is still outstanding in each area. For what is already available, see the [feature table](platform/README.md#roadmap-preview). Items are not in priority order and carry no dates.

## Outstanding work by area

| Area | Outstanding |
| --- | --- |
| Chat and models | Model comparison, conversation folders, request queue, GPU management |
| Knowledge | OCR for scanned documents, source synchronization |
| Access | Multi-workspace membership, SCIM provisioning, direct LDAP |
| Coder | Multi-file transactions, pull requests and merge |
| Security | Alert routing, SIEM export, retention automation, SLA management, approved remediation execution |
| Studio, Bots and Agents | Branching workflow canvas, tool-call approvals on the agent queue ([design](docs/design/agent-queues.md)), external channels |
| Voice | Duplex streaming, verified Khmer model quality |
| Analytics | Exact tokenization without provider usage metadata, external audit forwarding |
| Operations | Shared-state admission control, multi-replica high availability, off-site backup export automation, recovery drills |

## Proposing changes

Open a [feature request](https://github.com/nangmrr752/virgoai-plateform/issues/new?template=feature_request.yml) describing the problem before starting large work, so the approach can be agreed first. Small fixes can go straight to a pull request; see [CONTRIBUTING.md](CONTRIBUTING.md).
