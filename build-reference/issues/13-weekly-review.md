# 13 — Complete a guided weekly review

**What to build:** A central Weekly Review dashboard walks through Clear, Review, Reflect, and Plan with independent saved progress for each selected week.

**Blocked by:** [03 — Handle recurring work in the daily list](03-recurrence.md), [05 — Capture journal fragments and loose notes](05-journal-inbox.md), [11 — Work from reusable area dashboards](11-area-dashboards.md), [12 — Write a Sunday-based weekly note](12-weekly-notes.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C4 C5 C6 C7 C8 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Central weekly tabs; eight-key per-week checklist; reflection/plan queries; the three approved note-processing buttons and operations.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Use 03 outcome evidence, not daily snapshots. Note disposition uses existing vault move adapter/archive predicate; entity Archive UI is 14.

## Acceptance criteria

- [ ] Clear exposes task and note inboxes plus the approved C8 Put with work, Keep as Resource, and Archive buttons/operations. Review exposes Overdue, Waiting, project next actions, areas, and clients.
- [ ] Reflect exposes completed work and journal fragments; recurrence completion and skipping remain distinct. Plan exposes upcoming work, deadlines, and Someday/Maybe.
- [ ] The eight C8 checklist keys persist per week. Switching weeks or restarting preserves the right progress and written reflection; current TaskNotes remain the authority for task state and schedule.
- [ ] Write reflections and priorities into the selected weekly note. Use the same Sunday-through-Saturday range throughout.
- [ ] Run actions through existing task/project/capture behavior, preserving their invariant checks and context. Validate week isolation, cancelled changes, reload, and keyboard tab navigation.
- [ ] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [ ] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Complete an old occurrence this week and place its date-confirmed result in this week. Keep skipped/cancelled and undated outcomes separate. Process three Inbox notes with Put with work, Keep as Resource, Archive and preserve identity/body/origin/daily links. Switch weeks/restart and verify independent checklist/writing plus current-versus-selected-week ranges.

Use the C9 test seam: focused `npm run test:ticket -- 13`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Complete part of a review, leave and return, compare another week, and schedule a next-week task from the plan stage.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-13, wC:pG, session 01a0924d-55d0-7720-ace4-2073fe4bbc8a, verified opencode-go/deepseek-flash, baseline72226a3. Blockers accepted. Isolated worktree 13; source-only until exclusive app lease. Ownership follows [parallel plan](../parallel-04-13.md). Root owns integration and review; Hunter final review pending.

### Codex acceptance

Accepted through a5f44fb; see [review](../reviews/13-acceptance.md). Main530/530 and checkJs; final native recovery92/92. Hunter final review pending.
