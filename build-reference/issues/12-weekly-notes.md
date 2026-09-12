# 12 — Write a Sunday-based weekly note

**What to build:** QuickAdd creates This Week or opens an existing Sunday-through-Saturday weekly record and preserves its writing.

**Blocked by:** [01 — Configure the vault and capture scheduled work](01-daily-capture.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C7 C8 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Weekly template/QuickAdd; Sunday resolver; existing-week navigation; daily-to-week navigation.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Central review is 13. Create This Week; open other periods only when present. Do not invent an arbitrary-date Periodic Notes command.

## Acceptance criteria

- [x] Add the Weekly content template and QuickAdd choice with Wins, Lessons / adjustments, and Next week's priorities. Support ordinary links to relevant tasks, projects, and journal fragments.
- [x] Use one Sunday-based period identity across lookup, navigation, and the displayed date range. Verify December/January boundaries explicitly.
- [x] Opening an existing week preserves all writing and metadata; concurrent creation produces one note and one content initialization.
- [x] Keep creation-day metadata distinct from the week being reviewed. Daily navigation can open its matching weekly note without another template pipeline.
- [x] The central review dashboard comes in 13; do not copy it into every weekly note.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Reopen This Week without changing writing, overlap creation requests, test Sunday/Saturday and New Year using an injected clock, and verify current-week creation with real plugins. Existing old weeks open unchanged; missing ones return unavailable.

Use the C9 test seam: focused `npm run test:ticket -- 12`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Open this week, write a win and a priority, reopen it, and navigate an example crossing New Year.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi session demo-12 dispatched in wC:p5 with opencode-go/deepseek-flash; ticket01 accepted at d78136e. Isolated worktree branch demo-ticket-12 based on 68feed7. Live Obsidian access remains gated on Codex integration and explicit exclusive lease.

### Codex acceptance — 2026-09-11

[Acceptance](../reviews/12-acceptance.md) and [live evidence](../research/ticket-12-verification.md): 88/88 tests, clean checkJs, native weekly creation/navigation, safe retry, preservation, actual keyboard/writing review, mobile check and fixture cleanup. Hunter final product review remains pending.
