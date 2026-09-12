# 09 — Survey projects with cards, table, and board

**What to build:** One Projects dashboard offers visual, dense, and action-oriented views of the same work.

**Blocked by:** [07 — Manage client companies and contacts](07-clients-contacts.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Projects cards/charts/table/board; shared filter UI; attention indicators; board/menu callers of the existing project lifecycle.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Reuse lifecycle from 06 and shared archive/query rules. No new status engine or recurring forecast.

## Acceptance criteria

- [x] Add project cards, table, and status board, Area/Client filters, and New Project. Working views distinguish active work, with Planned, On Hold, and Someday/Maybe accessible; Completed/Cancelled are separately accessible.
- [x] Cards chart open task counts by status and scheduled counts for seven days. Provide readable numeric/text alternatives; no effort estimates or completion percentages.
- [x] Show projects without a Ready action. Keep that signal distinguishable from current Next Actions eligibility where a Ready task has a future schedule.
- [x] Board/menu changes invoke the existing lifecycle rules, including unfinished-task review on closure. Supply a keyboard/menu alternative to dragging.
- [x] Validate identical filtered record membership across views, exact chart counts, empty/error states, and compact layouts.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Compare record membership across cards/table/board under Area/Client filters. Check chart counts against current outstanding schedules including one recurring parent. Distinguish future Ready from available Next Actions and apply closure guards through board/menu/keyboard actions.

Use the C9 test seam: focused `npm run test:ticket -- 09`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Compare the same project as a card, table row, and board item; filter to a client and identify work needing a Ready action.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-09, panewC:pA, session01a090ac-6d42-71bd-b6f5-f866069ae93e, opencode-go/deepseek-flash. Isolated branch demo-ticket-09 from accepted07 commit e15f767. Source-only; no main/app lease. Parallel08/09/10 scopes are feature-specific, shared hooks integrated serially by Codex.

### Codex acceptance — 2026-09-11

See [acceptance](../reviews/09-acceptance.md). Source through4e591d4,316/316 integrated suite/checkJs, exact native counts/persistence and actual keyboard/mobile/closure checks pass. Exact fixture cleanup in progress; Hunter final review pending.
