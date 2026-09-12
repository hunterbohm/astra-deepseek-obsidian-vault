# 07 — Manage client companies and contacts

**What to build:** A company and its people become usable context for new projects, standalone tasks, and other introduced note types.

**Blocked by:** [06 — Manage a project and its next steps](06-projects.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C2 C3 C5 C6 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Company/Contact records and views; initial Clients directory; Client filters; client selection in existing Project/Task/Inbox/Journal flows and page buttons.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Meetings and Resources tabs arrive with 08/10; no dead buttons. Combined Clients layout is 11.

## Acceptance criteria

- [ ] Add client/company and contact templates and QuickAdd choices. Client means organization; contacts may have an optional company or be personal.
- [ ] Clients holds delivery plus client administration. Business holds internal operations. A direct client on a standalone task implies Clients; project tasks inherit their client and area.
- [ ] Client details/primary contacts sit above Projects/Tasks/Notes, with Meetings/Resources added by 08/10. Tasks combine inherited project work and standalone work once each. The initial Clients directory later joins the shared area layout in 11.
- [ ] Client-origin creation preserves company and origin. Zero contacts allows company-only; one is selected automatically; multiple require choosing one or more. Cancelling the picker cancels cleanly.
- [ ] Contact pages show details, freeform notes, and related tasks, with meetings added in 08. Related people are not task assignees.
- [ ] Add the Client filter to global task views. Return validation-error for incompatible project/client selection under C6; preserve provenance without creating competing ownership fields.
- [ ] Publish origin/contact defaults through the shared creation flow so subsequently introduced templates inherit the same rule. Existing project-area workflows remain valid.
- [ ] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [ ] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Exercise zero/one/many contacts for each existing contextual capture route and cancel cleanly. Reject incompatible client/project selection. Verify personal contacts, no duplicate company tasks, and context upgrades on old project/note pages.

Use the C9 test seam: focused `npm run test:ticket -- 07`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Create company work with zero, one, and several contacts; create an invoice task without a project; inspect the company and person task lists.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch — 2026-09-11

Fresh Pi demo-07 in wC:p8, session01a09077-2cd0-7265-aa39-9ade9a66ab1b, opencode-go/deepseek-flash. Isolated branch demo-ticket-07 from accepted06 commit93ec75e. Source-only until reviewed integration and explicit live lease.

### Codex acceptance — 2026-09-11

[Acceptance](../reviews/07-acceptance.md), [native report](../research/ticket-07-verification.md), and [computer use](../reviews/07-computer-use.md). Source271e1a2+1a9beee;282/282 integrated tests/checkJs with Daily follow-up.39 exact fixtures removed; six Areas and03 fixture retained. Hunter final review pending.
