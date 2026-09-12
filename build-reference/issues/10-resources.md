# 10 — Reuse resources across the vault

**What to build:** One resource is created once and appears wherever it is relevant.

**Blocked by:** [07 — Manage client companies and contacts](07-clients-contacts.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

One Resource template with Type picker; QuickAdd choice; collection filters; association queries; Resources panels on existing project/client/area records.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Complete area dashboard is 11 and entity Archive UI 14. Archive-aware selection exists from 06. Do not introduce five competing Resource templates.

## Acceptance criteria

- [x] Add one Resource template/QuickAdd choice with a book/article/video/document/reference Type picker and Topic filters.
- [x] Browse and filter the Resources collection by Type and Topic; preserve normal freeform note content.
- [x] Permit multiple area/project/client associations with no duplicate note copies. Preserve creation origin and company-contact selection where applicable.
- [x] Add Resources panels to existing project/client/area records; 11 incorporates the area panel into the complete shared layout.
- [x] Verify one resource linked to several entities, relation edits, type/topic filtering, and unchanged creation metadata when edited or moved.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Link one guide to Business and multiple client projects and verify every entry opens the same ID. Change Type/Topic/associations, cancel capture, and inspect old/new context panels and archive-aware collection membership.

Use the C9 test seam: focused `npm run test:ticket -- 10`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Save one proposal guide, associate it with Business and multiple client projects, then open that same note from each context.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-10, panewC:pB, session01a090ac-791c-7422-b780-b6cffa0624fd, opencode-go/deepseek-flash. Isolated branch demo-ticket-10 from accepted07 commit e15f767. Source-only; no main/app lease. Parallel08/09/10 scopes are feature-specific, shared hooks integrated serially by Codex.

### Codex acceptance — 2026-09-11

See [acceptance](../reviews/10-acceptance.md):316/316 independent integrated tests/checkJs, native pipeline, actual keyboard/Properties/mobile checks. Final sourcef379f4b; exact fixture cleanup in progress underPi10 lease. Hunter final review pending.
