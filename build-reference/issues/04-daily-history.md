# 04 — Preserve observed daily task history

**What to build:** An old daily note shows the day's observed task roster and final observed outcomes, with a real last-observed timestamp.

**Blocked by:** [03 — Handle recurring work in the daily list](03-recurrence.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C4 C5 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Daily recorder and coverage store; immutable historical read model; historical renderer extending the existing startup runtime and ID resolver.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

01 already owns startup/identity and 03 owns outcomes. Do not select a replacement host or reconstruct unobserved changes.

## Acceptance criteria

- [ ] Extend 01's startup host and ID resolver with C4 recording. Prove off-page operation before completing the renderer. A failed host contract or need for another plugin returns to Codex, not worker substitution.
- [ ] Track cumulative membership: once an occurrence was seen that day, continue updating its final observed state after completion, cancellation, or rescheduling removes it from the working list.
- [ ] Distinguish the recurring parent from each observed occurrence. Monday and Friday may both appear in Friday's history when acted on that day.
- [ ] Persist observed values separately from current TaskNotes. At rollover freeze the previous day's last observation; restart after downtime preserves what was actually seen without fabricating activity.
- [ ] Distinguish missing history, partial observation, and an observed empty day. Past rows are read-only; current-record links remain usable after rename/move.
- [ ] Exercise controlled-clock rollover, delayed events, restart/reload, duplicate listener prevention, missing source notes, and mobile suspension limits. Do not change the computer's clock.
- [ ] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [ ] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Observe while another page is active; reschedule/complete a row; cross midnight with an injected clock; restart after downtime. Verify cumulative history, two occurrences of one parent, subscription cleanup, and unchanged frozen values with ID-based links after rename.

Use the C9 test seam: focused `npm run test:ticket -- 04`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Observe a task, reschedule or complete it, then inspect a frozen sample day and follow its link to current task state.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-04, wC:pF, session 01a0924d-55e4-7542-8e46-b1ee5500ce7e, verified opencode-go/deepseek-flash, baseline72226a3. Blockers accepted. Isolated worktree 04; source-only until exclusive app lease. Ownership follows [parallel plan](../parallel-04-13.md). Root owns integration and review; Hunter final review pending.

### Codex acceptance

Accepted after source, native recorder/migration/rendering and keyboard/compact review. See [acceptance](../reviews/04-acceptance.md). Hunter final review pending.
