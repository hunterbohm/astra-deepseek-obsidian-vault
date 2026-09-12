# 05 — Capture journal fragments and loose notes

**What to build:** QuickAdd creates a timestamped journal fragment or an unclassified Inbox note, ready for writing and discoverable from its creation day.

**Blocked by:** [01 — Configure the vault and capture scheduled work](01-daily-capture.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C7 C8 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Inbox Note/Journal templates and QuickAdd flows; note-inbox membership; daily journal and Created Today integration.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

06 adds area/project context; 07 company/contact context; 13 processing buttons. Preserve origin now without inventing unbuilt pickers.

## Acceptance criteria

- [x] Supply a dynamic content template and QuickAdd choice for both types. Fragments permit free writing and links without planning prompts.
- [x] Preserve originating-page links where supplied. Created Today lists both types by stored creation date; the daily journal section shows that day's fragments.
- [x] Same-minute and same-title intentional captures remain distinct. Retry protection applies only to the same pending operation.
- [x] Cancel or fail without losing source/input or claiming successful creation. Reopening, editing, or moving a note does not reset its creation date.
- [x] A note created from project/client context will gain those relationship pickers through the shared contextual creation behavior in 06/07; its origin is preserved from the outset.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Create two same-minute fragments; cancel and fail/retry capture; move/rename a completed note without changing creation metadata. A note linked to a project remains in Inbox until processed.

Use the C9 test seam: focused `npm run test:ticket -- 05`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Capture two thoughts close together, link them, save a loose note, and find all three from the daily note.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi session demo-05 dispatched in wC:p4 with opencode-go/deepseek-flash; ticket01 accepted at d78136e. Isolated worktree branch demo-ticket-05 based on 68feed7. Live Obsidian access remains gated on Codex integration and explicit exclusive lease.

### Codex acceptance — 2026-09-11

Accepted after native pipeline/failure checks, independent155-test/checkJs run and actual computer-use capture/cancel/writing. See [acceptance](../reviews/05-acceptance.md). Hunter final review pending.
