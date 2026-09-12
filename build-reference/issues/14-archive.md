# 14 — Archive reference and relationship records explicitly

**What to build:** An explicit Archive action moves a chosen project, client, or resource while links and remaining commitments stay discoverable.

**Blocked by:** [10 — Reuse resources across the vault](10-resources.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Project/Client/Resource Archive actions; conflict/error handling; archive browsing. Reuse existing archive meaning and native move adapter.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Combined frozen-history/full-area verification belongs to 15. No conditional acceptance based on incidental order. Do not move task files or change task status.

## Acceptance criteria

- [x] Use native link-preserving vault movement. Merely completing a project does not move it; completing a TaskNote still changes its filtered view only.
- [x] Keep an archive browse/open path for moved records and make archived records distinguishable from working records. Movement is separate from task completion or cancellation.
- [x] Preserve incoming links, creation metadata, resource multi-associations, and project/client inheritance after movement. Existing source links continue to resolve.
- [x] Archiving a client or reference must not silently complete or hide an unfinished task's scheduled/deadline alerts. Confirm the selected record before the explicit move and report failures accurately.
- [x] Verify ordinary source links and task filters after the move. 15 owns the combined frozen-history/full-area scenario; it is not conditional acceptance here.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Move each supported entity and follow ordinary incoming links/derived task relationships. Preserve IDs and creation metadata, outstanding scheduled/deadline alerts, and show collision/failure without false success.

Use the C9 test seam: focused `npm run test:ticket -- 14`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Archive an old resource and finished project, follow existing links to them, and confirm that outstanding client commitments remain visible.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-14, panewC:pD, session01a090e1-5024-74fc-98b3-f2364febfe8e, opencode-go/deepseek-flash verified. Isolated branch demo-ticket-14 from accepted10 commit105f8f8. Feature ownership assigned by Codex; source-only, no main/app lease. Shared hooks integrate serially; root owns index/ledger.

Reviewed source5b20e26 integrateddb79e0e after independent360/360 full tests/checkJs and retry/identity regressions. Native verification lease granted to original Pi14; not accepted yet.

Codex accepted at source80a8474 after final CUA and exact cleanup. See [acceptance](../reviews/14-acceptance.md). Hunter final review pending.
