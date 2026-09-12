# Demo vault implementation tickets

Revision: 2. Hunter accepted the overall structure and authorized the gap-analysis corrections. He confirmed Inbox processing buttons, actual completion week, and user-note-only Created Today. All tickets are now authorized for implementation; Hunter reviews the final product.

The [spec](spec.md) supplies requirements and [implementation contracts](contracts.md) define configuration, schema, interfaces, dates, startup, and verification. Each ticket is a separate file. The [gap analysis](gap-analysis.md) and [previous breakdown](revisions/breakdown-v1.md) preserve the review evidence.

`ready-for-agent` means specified, not already built. A blocker must have Execution: accepted, and Codex must dispatch a fresh Pi session. Codex reviews each completed behavior before the next ticket; Hunter reviews the finished product.

## Sequence

1. **[Configure the vault and capture scheduled work](issues/01-daily-capture.md)** — Blocked by: none.
2. **[Clarify tasks and choose work](issues/02-task-management.md)** — Blocked by: 01.
3. **[Handle recurring work in the daily list](issues/03-recurrence.md)** — Blocked by: 02.
4. **[Preserve observed daily task history](issues/04-daily-history.md)** — Blocked by: 03.
5. **[Capture journal fragments and loose notes](issues/05-journal-inbox.md)** — Blocked by: 01.
6. **[Manage a project and its next steps](issues/06-projects.md)** — Blocked by: 02, 05.
7. **[Manage client companies and contacts](issues/07-clients-contacts.md)** — Blocked by: 06.
8. **[Turn meetings into linked follow-ups](issues/08-meetings.md)** — Blocked by: 07.
9. **[Survey projects with cards, table, and board](issues/09-project-dashboard.md)** — Blocked by: 07.
10. **[Reuse resources across the vault](issues/10-resources.md)** — Blocked by: 07.
11. **[Work from reusable area dashboards](issues/11-area-dashboards.md)** — Blocked by: 10.
12. **[Write a Sunday-based weekly note](issues/12-weekly-notes.md)** — Blocked by: 01.
13. **[Complete a guided weekly review](issues/13-weekly-review.md)** — Blocked by: 03, 05, 11, 12.
14. **[Archive reference and relationship records explicitly](issues/14-archive.md)** — Blocked by: 10.
15. **[Resume the vault in a recording workspace](issues/15-recording-workspace.md)** — Blocked by: 04, 08, 09, 13, 14.

## Main corrections

- 01 installs/configures all prerequisites and statuses, and delivers complete daily date handling, identity, creation readiness, and startup. 02 reuses them.
- 03 produces completion-time evidence before 13 needs it; 04 extends the same startup runtime.
- 06 reserves client schema; 07 owns real selection and retrofits. Archive semantics begin in 06.
- Later integrations upgrade existing notes as well as new templates.
- 13 owns the approved Inbox processing actions and exact checklist/query behavior.
- 14 verifies its declared scope; 15 owns combined archive/history/full-area checks.
- Every ticket has explicit owned/deferred scope, contract references, prerequisite evidence, concrete tests and a stop condition for mismatches.

## Deliberate implementation defaults

These are Codex selections made in this revision, not claims about prior user answers: Overdue gets one row when Today also qualifies, retaining both date labels; charts count current outstanding schedules across today plus six days; weekly filenames use the Sunday date; context filters reset on opening a dashboard; new projects default to Active with an explicit selector. Period creation initially supports Today/This Week and opening other existing periods, rather than inventing an unsupported arbitrary-date command.

## Execution

All three user questions in this correction pass are resolved. Plugin behavior still requires 01's blocking live initialization proof and each later slice's relevant proof. Documentation is not runtime verification. Execution is now authorized under the 2026-09-11 amendment in execution.md.
