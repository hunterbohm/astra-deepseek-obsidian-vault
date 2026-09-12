# 11 — Work from reusable area dashboards

**What to build:** All six areas share a consistent Overview/Projects/Tasks/Resources experience, and Clients combines delivery oversight with its company directory.

**Blocked by:** [10 — Reuse resources across the vault](10-resources.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Reusable area layout; area-aware creation; upgrade existing Area template and records; combined Clients directory/dashboard.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Portfolio charts are not prerequisites; reuse existing record summaries. Do not create an independent area data model.

## Acceptance criteria

- [x] Apply one layout to Health, Home, Finances, Learning, Business, and Clients. Use actual titles and content without area-purpose subtitles.
- [x] Area New Task/New Project prefill the area and retain origin. Context conflicts resolve through the shared ownership rules.
- [x] Each tab derives its records from the same sources as global dashboards. Area/project/client filters remain consistent; standalone work appears alongside inherited project work once. Respect explicit archive state wherever working records are selected, including when archive actions arrive in 14.
- [x] Clients additionally includes its company directory and all work for its companies, including invoicing/admin. Internal operations remain under Business.
- [x] The reusable area template and QuickAdd creation choice produce the same working layout without duplicating dashboard logic.
- [x] Verify a new area created from the template, empty areas, filter changes, keyboard tabs, and compact layouts.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Exercise six seeded areas and one new area. Compare old/new layouts, prefilling, shared membership and archive-aware summaries, keyboard tabs and compact layouts. Client invoicing stays in Clients; internal operations stay in Business.

Use the C9 test seam: focused `npm run test:ticket -- 11`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Move between Business, a personal area, and Clients; create work from each and verify its inherited context.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-11, panewC:pC, session01a090e1-4422-703c-ba34-61f1f433ca77, opencode-go/deepseek-flash verified. Isolated branch demo-ticket-11 from accepted10 commit105f8f8. Feature ownership assigned by Codex; source-only, no main/app lease. Shared hooks integrate serially; root owns index/ledger.

Sourcec13f2e5 independently passed357/357/checkJs and strict migration/readiness mutation reproductions. Combined11+14 branch06e1f62 independently passes372/372/checkJs; held for14 native verification before11 integration. Native Area proof pending.

Codex accepted after native, rendered and computer-use review plus exact cleanup. See [acceptance](../reviews/11-acceptance.md). Hunter final product review pending.
