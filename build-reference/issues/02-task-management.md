# 02 — Clarify tasks and choose work

**What to build:** The working task dashboard reusing the already-tested daily Overdue/Today behavior.

**Blocked by:** [01 — Configure the vault and capture scheduled work](01-daily-capture.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C1 C2 C3 C5 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Shared task read models; Tasks dashboard tabs; clarification/status controls; filter/reset behavior. Reuse configuration and complete daily selectors from 01.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Area/Project selectors arrive in 06 and Client in 07. No fake options. Recurrence editing arrives in 03. Do not redefine statuses or the daily selector.

## Acceptance criteria

- [x] Reuse 01 status configuration and daily selectors. Build Today, Next Actions, Inbox, Upcoming, Waiting, Someday/Maybe, All Tasks, and Archived views. All Tasks excludes Completed/Cancelled; Archived filters each separately.
- [x] Default to Ready for an explicit scheduled date, deadline, or project; explicit status wins. Client/origin links and creation metadata alone do not promote a task.
- [x] Next Actions selects one-off Ready/In Progress tasks scheduled on/before today or without a schedule. Project eligibility joins this same behavior when projects arrive in 06; future work, Planned, Waiting, and recurring work stay out.
- [x] Daily Overdue includes missed schedules or past deadlines. Today's real deadline surfaces even with no schedule or a later schedule. Scheduled Waiting appears labeled Waiting without a second chase task.
- [x] Use shared selection rules for daily and global lists. Introduce context filter controls as their records become available in 06 and 07; the full target is Area/Client/Project.
- [x] Exercise native changes, completing/cancelling/reopening, empty versus error states, and date boundaries through both the shared workflow and Obsidian.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Run all eight statuses across past/current/future schedules and deadlines. Compare daily/global membership, terminal exclusion, resettable filters, native edit refresh, and fail-closed Next Actions for a broken project link.

Use the C9 test seam: focused `npm run test:ticket -- 02`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Clarify an Inbox task, schedule it ahead, bring it back to today, follow up on Waiting work, and find completed work in Archived.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi session demo-02 dispatched in wC:p3 with opencode-go/deepseek-flash; ticket01 accepted at d78136e. Isolated worktree branch demo-ticket-02 based on 68feed7. Live Obsidian access remains gated on Codex integration and explicit exclusive lease.

### Codex acceptance — 2026-09-11

Accepted after source, 121-test/checkJs and native/computer-use checks. See [acceptance](../reviews/02-acceptance.md). Hunter final product review pending.
