# Claude Code assignment — Studio run recovery and history

**Owner** Claude Code · **Priority** High · **Status** Ready to start

Start from the latest `main` in `nangmrr752/virgoai-plateform`. Create
`feature/studio-run-recovery`. Implement and test this task. The older
`codex-task.md` describes a completed assignment.

## Problem to reproduce

In Studio → Manage → Automations, queue a run and pause the automation
before a worker claims it. The worker skips paused configurations, while
replacement refuses active runs. The owner has no way to cancel that queued
run without resuming execution. The dashboard also caps results at 40, so
older pending approvals can become inaccessible.

Read `platform/automations.mjs`, `platform/migrations/0010_automations.sql`,
`platform/src/automation.jsx`, its CSS, `platform/api.mjs`, `platform/test.mjs`,
`platform/smoke.py`, `CONTRIBUTING.md` and the Studio section of the platform README.

## Deliverables

1. Allow the owner to cancel a queued or pending run, even while paused.
   Require Studio access and an atomic owner and status check. Add a terminal
   cancelled state with a new forward migration. Preserve the active-run
   uniqueness rule and previous checksums. Keep Reject distinct from Cancel.
2. Make cancellation race safely with worker claiming and approval. Once
   cancelled, neither stage may start or resume. If a worker claimed the run
   first, show its current state and explain that running stages finish.
   Never report a running stage as cancelled. Record a minimal audit event
   without request contents or secrets.
3. Add owner-scoped, cursor-paginated history with status and workflow filters.
   Preserve the initial dashboard response fields. Use stable ordering and
   calculate pending totals across all pages. Keep all pending reviews
   reachable. Do not return prompts or outputs in list responses.
4. Show the action, confirmation, status, loading and error states on desktop
   and phone. Keep the current filter, expanded review and page while polling.
   Refresh stale detail when its run changes. Preserve existing Virgo styles.
5. Document pause, cancellation and recovery behavior in the platform README
   and Unreleased changelog. Leave parallel model execution and external
   channels for separate work.

## Acceptance checks

- With a deterministic paused fixture, cancel a queued run, replace the
  configuration and resume. Verify zero model calls from the cancelled run.
- Cancel a pending follow-up and prove that its second stage never runs.
  Exercise concurrent claims and decisions with two API replicas. Verify
  only valid transitions win. Test cross-owner and disabled-user rejection.
- Seed at least 45 pending runs across distinct automations. Reach the oldest
  review and verify stable pagination, filters, totals and tenant isolation.
- Run the full PostgreSQL integration suite and production build in
  `platform/`. Use a disposable PostgreSQL database and synthetic data for
  tests. Run browser checks at 320, 390, 768 and 1440 pixels. Include results
  and representative phone and desktop screenshots in the PR.

Use signed-off commits and open a draft PR against main. Do not merge
without the owner's approval. After an approved merge, rebuild the local
review stack from `platform/` with `docker compose up -d --build --wait`.
Preserve the local environment, credentials and database volume. Verify
readiness and model connectivity. Never commit local secrets or test against
the review database.
