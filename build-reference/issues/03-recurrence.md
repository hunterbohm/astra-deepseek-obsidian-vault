# 03 — Handle recurring work in the daily list

**What to build:** A recurring task appears alongside ordinary daily work, carrying one unresolved occurrence forward until completed or skipped.

**Blocked by:** [02 — Clarify tasks and choose work](02-task-management.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C1 C2 C3 C4 C5 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Recurring capture/edit; serialized complete/skip/series-cancel operations; native event observation and durable outcome evidence for actual completion-week queries.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

No frozen snapshots until 04; no forecast copies, Routines view, or substitute recurrence engine.

## Acceptance criteria

- [x] Extend the same task capture/edit flow with supported recurrence fields. Use the recurring parent and native occurrence history, without a pile of missed task files or a separate Routines view.
- [x] A scheduled occurrence appears in the regular daily list; every recurring task remains outside Next Actions.
- [x] Resolve an old occurrence first. Completing Monday on Friday can expose Friday separately; it does not silently complete both.
- [x] Persist C4 actual/observed outcome evidence. Preserve completion versus skip and occurrence identity. Intervening dates receive no invented completion/skip evidence. Completing an occurrence leaves its parent active.
- [x] Verify daily and weekly recurrences, overdue carry-forward, cancellation/skip operations, and stale recurring deadline advancement against the installed TaskNotes release.
- [x] If native behavior cannot satisfy the contract, return the concrete incompatibility for architectural review before inventing a competing recurrence engine.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Complete Monday on Friday, retain Friday separately, and retry without toggling Monday back. Skip separately from cancelling the series. Verify actual/observed action evidence and date-unavailable imported occurrence outcomes.

Use the C9 test seam: focused `npm run test:ticket -- 03`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Miss an occurrence, resolve it later, and distinguish the current day's remaining occurrence.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-03, wC:p6, session 01a0902c-04a3-7780-b58b-68275e545cac, opencode-go/deepseek-flash. Isolated branch demo-ticket-03 from accepted02 e57a9c5. Source-only until integration and exclusive app lease.

### Native UI blocker

Real Codex computer-use click completed today instead of the displayed overdue occurrence. See execution.md and proposed-c3-c7-recurrence-rendering-amendment.md. Source/native API verification is not UI acceptance. Awaiting Hunter decision on the narrow rendering exception.

### Resumed after approval

Hunter instructed continuation of the full build after the separate recurrence approval dependency was explained. The documented C3/C7 recurring-row exception is applied; original Pi03 resumes on the current accepted source. Prior native API evidence remains valid; new rendered occurrence controls require verification across all current task surfaces.

### Codex acceptance — 2026-09-11

Accepted through d5c1058 after111/111focused,416/416full,checkJs and required native/actualCUA checks. See [acceptance](../reviews/03-acceptance.md). Fixtures retained deliberately for04/13/15 with exact manifest; no cleanup/reset. Hunter final product review pending.
