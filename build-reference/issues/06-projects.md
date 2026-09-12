# 06 — Manage a project and its next steps

**What to build:** A lightweight project goes from defined outcome to staged actions to explicit closure.

**Blocked by:** [02 — Clarify tasks and choose work](02-task-management.md), [05 — Capture journal fragments and loose notes](05-journal-inbox.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Area/Project records and templates; archive predicate; reusable guarded project lifecycle; inheritance; Area/Project task filters; existing Task/Inbox/Journal context upgrades.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Reserve a nullable client slot without a client picker. Real company selection/population is 07. Meetings/Resources and full area layout arrive in 08/10/11.

## Acceptance criteria

- [ ] Create a project with outcome, completion criteria, one primary area, and one of the six statuses. Reserve a nullable client slot; 07 owns real client selection/population. Introduce selectable records for Health, Home, Finances, Learning, Business, and Clients with the reusable area content template and QuickAdd route; richer dashboards arrive in 11.
- [ ] Show outcome, completion criteria, area, and status above Tasks/Notes. Keep the reserved client field null and its selector absent until 07. Add Task preselects the project; contextual Inbox Note capture retains both project association and origin, and the Notes tab lists those records.
- [ ] Allow one project per task and derive its area. The nullable client result is part of the schema, but real client inheritance arrives in 07. Standalone tasks may select an area. Make Area/Project task filters work with real records.
- [ ] Planned steps require manual promotion. Ready/In Progress project tasks enter Next Actions only for Active projects. Inactive projects retain dated daily alerts with their actual project status.
- [ ] Complete or cancel a project only after explicitly completing, moving, or cancelling unfinished tasks. Shared controls enforce this; detect inconsistent direct edits. Closure alone moves no file.
- [ ] Verify changing a task's project, inherited classification changes, reopening, and dates preserved across project status changes.
- [ ] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [ ] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Create an Active project with Ready/Planned/Waiting tasks; pause it and retain alerts; change ownership; block closure until children are explicitly resolved. Compare an old and new task/note. A synthetic archived project is absent from working directories but still resolves task context.

Use the C9 test seam: focused `npm run test:ticket -- 06`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Define a small outcome, create one Ready and two Planned steps, pause/activate it, and resolve remaining work before closure.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-06, wC:p7, session01a09039-fa8a-74a4-9435-2683b4aa1591, opencode-go/deepseek-flash. Isolated branch demo-ticket-06 from accepted05 cc8ce5e; accepted02 e57a9c5. Source-only until Codex integration/exclusive app lease.

### Source completion — 2026-09-11

Pi demo-06, branch `demo-ticket-06` from accepted05 `cc8ce5e`; master (integrated ticket 03 `c384416`, ledger `8316134`) merged in the isolated worktree. Source/config/test implementation is complete; live Obsidian verification and integration remain with Codex under the exclusive lease owned by Pi03.

Changed paths: `System/Runtime/archive.js`, `System/Runtime/projects.js`, `System/Runtime/workflow.js`, `System/Runtime/index.js`, `System/Runtime/views.js`, `System/Runtime/taskViews.js`, `System/Runtime/taskSelectors.js`, `System/Runtime/schemas.js`, `System/Runtime/notes.js`, `System/Runtime/adapters/obsidian.js`, `System/Scripts/demo.js`, `System/Scripts/quickadd-area.js`, `System/Scripts/quickadd-project.js`, `System/Scripts/quickadd-task.js`, `System/Scripts/quickadd-inbox-note.js`, `System/Scripts/quickadd-journal.js`, `System/Templates/Area.md`, `System/Templates/Project.md`, `System/Views/Record Dashboard.md`, `System/Views/Record Notes.md`, `System/Views/Tasks Dashboard.md`, `System/Views/Daily Capture.md`, `.obsidian/plugins/quickadd/data.json`, `test/06-projects.test.js`, `test/06-capture-context.test.js`, `test/helpers/world.js`.

Automated evidence on the merged branch: focused `npm run test:ticket -- 06` passes 59/59; `npm run check` clean; full `npm test` passes 227/227. Focused coverage includes creation/identity/area-key uniqueness, guarded closure (including re-read during journal persistence and relative-link uninitialized children), raw-edit inconsistency detection, inheritance and identity-based filters, dashboard-scoped vs global Base membership, record tabs/notes, archive context resolution, and contextual Task/Note/Journal capture scripts.

Source-review followups addressed: (a) C5 context filters now reset when the Tasks dashboard page is opened through the native leaf-open/active-leaf signal, while the selected tab is retained and Dataview redraws/filter actions never reset; (b) the Tasks filter bar compares stored normalized links with bracketed option links via the shared canonical resolver, so an active Area/Project stays selected and combined AND filters are preserved; (c) `changeProject` journals its canonical request on initially-satisfied and successful changes so identical retries are not `operation-input-changed`; (d) a successful `changeProject` replay short-circuits only after current identity/readiness/path validation and never re-applies the status after a later reopen.

Live Obsidian evidence, native membership comparison, and Hunter's final review remain pending integration and the exclusive app lease. Contract coordinates: C2/C3/C6/C7/C9 plus the C5 filter/alert rules; no new plugin, creator, or schema substitute was introduced; global Tasks/Daily Base outputs stay independent of context-scoped generated Bases under `System/Views/Dashboards/<key>/`.

### Codex acceptance — 2026-09-11

Accepted against a59b407 after235/235 independent full tests/checkJs, native integration and actual computer-use review. See ../reviews/06-acceptance.md. All06 fixtures removed; six Areas retained;03 fixture preserved. Hunter final product review pending.
