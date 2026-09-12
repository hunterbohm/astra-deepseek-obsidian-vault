# 08 — Turn meetings into linked follow-ups

**What to build:** A meeting records decisions and creates linked TaskNotes for follow-up.

**Blocked by:** [07 — Manage client companies and contacts](07-clients-contacts.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Meeting template/QuickAdd and contextual buttons; follow-up TaskNotes; meeting lists on existing daily/project/client/contact pages.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

No independent task checkbox source. Meeting event date is not task schedule or note creation day.

## Acceptance criteria

- [x] Add a Meeting template and QuickAdd choice with date/time, participants, optional client/project, Agenda, Notes, Decisions, and Follow-ups.
- [x] Client/project/contact creation actions carry their origin and compatible relationships. Apply the same zero/one/multiple company-contact rule.
- [x] New Follow-up creates a TaskNote linked to its meeting and relevant project/client/people. Its creation date and schedule remain independent of the meeting's event date.
- [x] Meetings surface on the relevant daily, project, client, and contact pages. The meeting's task view reads canonical TaskNotes, not duplicated checkbox state.
- [x] Verify multi-person meetings, future meetings created today, cancelled capture, status changes from either surface, and inherited client-task deduplication.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Create tomorrow's meeting today and verify daily meeting versus Created Today membership. Create a multi-person follow-up and change its task from another surface. Test old and new project/company/contact pages.

Use the C9 test seam: focused `npm run test:ticket -- 08`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Prepare a fictional client meeting, record a decision, create a follow-up, and find it from the meeting and task dashboard.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-08, panewC:p9, session01a090ac-4fac-71a5-81ca-c547a1520fd1, opencode-go/deepseek-flash. Isolated branch demo-ticket-08 from accepted07 commit e15f767. Source-only; no main/app lease. Parallel08/09/10 scopes are feature-specific, shared hooks integrated serially by Codex.

Source90b7018 rebased onto7ae8946 passes342/342 independent full tests/checkJs. Source review underway; no native08 lease or acceptance yet.

Source integratedd05c186/6842d68;345/345 independent full tests/checkJs and explicit/source meeting-readiness repros pass. Pi08 now holds sole native verification lease; acceptance and Hunter review remain pending.

Accepted by Codex after345/345/checkJs, native chain and actual computer-use/mobile checks; see ../reviews/08-acceptance.md. Exact24-record cleanup completed; Hunter final review pending.
