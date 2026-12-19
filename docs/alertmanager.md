# Alertmanager webhook

Virgo can receive Prometheus Alertmanager deliveries and turn firing alerts
into Security incidents automatically, so an incident exists (and configured
incident notifications fire) without anyone opening the Operations dashboard.

## Setup

1. Sign in as a workspace administrator and open **Operations → Monitoring**.
2. In the **Alertmanager webhook** card, choose **Generate token**. The token
   is shown once; only its SHA-256 hash is stored. Each workspace has its own
   token, and a token can only create incidents in its own workspace.
3. Add a receiver to `alertmanager.yml` (the card shows this snippet with
   your real endpoint URL) and route alerts to it:

```yaml
receivers:
  - name: virgo
    webhook_configs:
      - url: https://virgo.example.org/api/webhooks/alertmanager
        send_resolved: true
        http_config:
          authorization:
            type: Bearer
            credentials: <paste token here>
```

Keep the token in a secret file or your secret manager where possible
(`credentials_file` also works). Alertmanager must be able to reach the Virgo
endpoint over HTTPS; the token travels in the `Authorization` header, never
in the URL.

## Behaviour

- **Firing** alerts create an incident titled from the `summary` annotation
  (falling back to `alertname`), with labels, annotations and the generator
  URL stored as evidence. Severity maps from the `severity` label:
  `critical`/`high`/`medium`/`low`/`info` pass through, `warning` becomes
  `medium`, and anything else becomes `low`.
- **Deduplication** is by alert fingerprint. Repeat deliveries of the same
  episode (Alertmanager's repeat interval, or a retry) update the open
  incident's last-seen time instead of creating duplicates; the occurrence
  count tracks distinct episodes. A new episode of an alert whose incident is
  still open adds evidence to that incident and can raise its severity.
- **Resolved** alerts (`send_resolved: true`) auto-resolve the incident while
  it is still open and unassigned. Once a person owns or triages the
  incident, the resolution is recorded as evidence and the incident stays
  open for them to close. Resolving an alert Virgo never saw is ignored.
- An incident an operator resolved manually is not reopened by repeat
  deliveries of the same episode; if the alert fires again as a new episode,
  a new incident is created.

## Security notes

- Requests without a valid token get `401` and create nothing. Deliveries are
  rate-limited per source address, bodies are capped at 256 KB and 100 alerts
  per delivery, and label/annotation text is sanitized before storage.
- Every delivery is audit-logged with created/updated/resolved/ignored
  counts (never the token). Token generation, rotation and revocation are
  audit-logged too, and only workspace administrators can do them.
- **Rotate** replaces the token immediately — update `alertmanager.yml` in
  the same change window. **Revoke** disables the webhook until a new token
  is generated.

## Incident notifications

In **Operations → Monitoring → Incident notifications**, a workspace
administrator can send new-incident and auto-resolved messages to:

- **Telegram** — create a bot with [@BotFather](https://t.me/BotFather)
  (`/newbot`), add it to your group or channel, then enter the bot token and
  the chat ID (group IDs look like `-1001234567890`; public channels can use
  `@channel`). To find a group ID, add the bot and open
  `https://api.telegram.org/bot<token>/getUpdates` after sending a message in
  the group, or use a helper bot such as `@getidsbot`.
- **Webhook** — any HTTPS receiver. The JSON body carries a Slack-compatible
  `text` field (so Slack/Discord-style incoming webhooks work directly) plus
  structured fields:

  ```json
  {
    "text": "🔴 CRITICAL incident #7: Alertmanager · Disk almost full\nWorkspace General · source Alertmanager · alert DiskFull\n/ at 95%\nhttps://virgo.example.org/#Security",
    "event": "incident.created",
    "title": "🔴 CRITICAL incident #7: Alertmanager · Disk almost full",
    "url": "https://virgo.example.org/#Security",
    "data": { "incident_id": 7, "severity": "critical", "status": "open",
              "source": "Alertmanager", "team": "General",
              "alertname": "DiskFull", "fingerprint": "f00df00df00df00d" },
    "sent": "2026-12-19T07:00:00.000Z"
  }
  ```

  With an optional signing secret, deliveries carry an
  `x-virgo-signature: sha256=<HMAC-SHA256 of the body>` header. Plain HTTP is
  accepted only for `localhost` receivers during development.
- **Email** — recipients for this workspace, sent through the deployment
  SMTP setting in **Admin → Notifications → Email (SMTP)**. Until SMTP is
  configured, email is skipped and the audit log says so.

Behaviour and security:

- Notifications fire immediately when the webhook creates a **new** incident
  (every severity) and when it auto-resolves one; both can be toggled.
  Deduplicated repeat deliveries never re-notify.
- A failing destination never fails the Alertmanager delivery or the
  incident; each attempt is audit-logged with its outcome.
- Bot tokens and webhook URLs are encrypted at rest (AES-256-GCM under
  `SETTINGS_KEY`, so set it before saving), are never shown again, and never
  appear in messages or logs. Each workspace's channels only receive its own
  incidents. Use **Send test** per channel to verify setup.
- This is separate from the deployment-wide destinations in Admin, which
  announce high/critical incidents from every source; a workspace channel
  here can therefore receive a second copy if both are configured.

## On-call escalation

In **Operations → Monitoring → Incident notifications → On-call
escalation**, a workspace administrator can escalate incidents nobody has
acknowledged: if an incident stays open, unacknowledged and unassigned for
the ack timeout (default 15 minutes, 1–1440), Virgo re-notifies the same
Telegram, webhook and email channels with a clearly marked
`🚨 ESCALATION N` message (event `incident.escalated`, with
`escalation_level` and `age_minutes` in the webhook payload). Escalation
repeats every timeout until the cap (default 5, max 20).

- **Acknowledge** on the incident in Security records who and when and
  stops escalation; assigning an owner, resolving or closing also stops
  it. Reopening an incident resets acknowledgement and the escalation
  count.
- Escalation applies to every open incident in the workspace, whatever its
  source, and only to that workspace's channels. Enabling it can escalate
  existing unacknowledged incidents once their age passes the timeout.
- Deadlines are stored in the database, so escalation survives restarts;
  due incidents are claimed atomically, so replicas never send the same
  level twice. Every escalation attempt is audit-logged, and a failing
  destination never blocks the scheduler or the incident.

## Validation status

The full path in this document — firing alert → incident created →
notification → on-call escalation → auto-resolve on recovery — was
validated live end-to-end in December 2026 against real Prometheus 3.17
and Alertmanager 0.35.1, not only against mocked tests. Other Virgo
integrations (Kubernetes, Jenkins, GitLab, Grafana, log stores) remain
mock-tested only for now.
