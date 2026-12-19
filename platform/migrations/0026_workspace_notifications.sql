-- Per-workspace incident notification destinations (Telegram, generic
-- webhook, email recipients). Non-secret choices live in config; the bot
-- token, webhook URL (Slack/Discord URLs are credentials) and optional
-- signing secret are sealed with AES-256-GCM under SETTINGS_KEY, the same
-- scheme as the settings table. Email itself is sent through the
-- deployment-wide SMTP setting in Admin.
create table workspace_notifications (
  team text primary key references teams(name),
  config jsonb not null default '{}'::jsonb,
  secrets text,
  key_id text,
  updated_by int references people(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
