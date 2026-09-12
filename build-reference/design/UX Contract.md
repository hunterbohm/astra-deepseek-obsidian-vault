# Demo vault UX contract

Status: agreed workflow decisions with proposed implementation behavior. No interactive prototype or usability pass yet.

## Scope

Use the [published spec](.scratch/demo-vault/spec.md) and the reviewed ticket breakdown to sequence the daily page and capture flows. Domain rules are in [[CONTEXT]] and decisions in [[Design]]. The target user and reviewer is Hunter. Evidence consists of the design interview and plugin documentation; no working UI has been accepted. Build Proposal is superseded execution input.

## Jobs and first screen

| Trigger | Job | Visible outcome | Failure cost |
|---|---|---|---|
| Start the day | See scheduled work and missed commitments | Date, Overdue/Today, clear status/date labels | Missed work or false urgency |
| A thought or commitment arrives | Capture it once in the correct place | Created/opened note with origin and date links | Duplicate or lost information |
| Open a previous date, later increment | Revisit observed task outcomes and writing | Frozen task values and observation timestamp | Mistaking present state for past evidence |

Daily hierarchy: date/navigation, Capture action, Overdue/Today task regions, meetings and journal links, scratch, Created Today last. Additional direct capture choices remain secondary. No explanatory subtitle.

## Paths

| Job | Entry | Main path | Recovery |
|---|---|---|---|
| Open date note | QuickAdd Daily/Weekly | Resolve period, open existing or create once, finish dynamic content | Existing content unchanged; retry a failed create safely |
| Capture task | Capture > Task | Gather input, apply explicit/default status, create through TaskNotes | Cancel without a record; keep input available after failure |
| Capture journal fragment | Capture > Journal Fragment | Create unique fragment, link creation day and origin, open editor | Same-minute captures remain distinct |
| Capture loose note | Capture > Inbox Note | Create one note without requiring classification | Cancel preserves source content |

## Mature patterns to reuse

| Source | Applicable convention | Limit |
|---|---|---|
| [Periodic Notes](https://github.com/liamcain/obsidian-periodic-notes/blob/0.0.17/src/commands.ts) | Open existing daily/weekly note instead of recreating | Sunday boundary and concurrent invocation need verification |
| [QuickAdd](https://github.com/chhoumann/quickadd/blob/2.25.0/docs/src/content/docs/docs/Choices/TemplateChoice.md) | Explicit capture/template choices and existing-file policy | Repeated submission and cancellation still need walkthrough |
| [TaskNotes](https://github.com/callumalpass/tasknotes/blob/4.12.5/docs/views/task-list.md) | Native task menus, status/date controls, embedded views | Shared inheritance queries and inner scrolling need live checks |
| [Kepano](https://stephango.com/vault) | Separate linked journal fragments | Our daily planning and historical task record are distinct additions |

## Interaction contract for the first increment

| Region/action | Behavior |
|---|---|
| Capture launcher | Button and command have an accessible name, visible focus, keyboard activation, and return focus on cancellation |
| Creation in progress | Prevent repeat submission for the same operation; show pending state; do not report success before initialization completes |
| Existing date note | Open it without reapplying the template or changing authored content |
| Validation/error | Identify the field or failed operation, retain entered content, allow cancel/retry, and do not leave a misleading successful state |
| Empty task region | Show an accurate empty state; a plugin/query error is an error, not zero tasks |
| Task edit | Use native menus/API, reflect the saved value, and provide a way to reopen/correct the record; failure preserves the prior visible state |
| Created Today | Link by stable creation date; updates reflect successful creation; missing metadata is surfaced in verification rather than silently reassigned |
| Mobile | Stack content and keep menus/buttons accessible; do not require horizontal dragging for the main job |
| Historical tasks, later increment | Read-only snapshot values; source links may open current notes, with recorded/current state kept distinct; missing history is not an empty day |

Hover/focus/pressed/disabled/selected states follow Minimal/Obsidian conventions. Controls must retain names and focus indicators; charts later require text labels and cannot communicate state by color alone. Loading, errors, and partial initialization must be distinguishable from success. Detailed chart, board, and weekly-review interactions belong to their later increments.

## Proof and handoff

- Current evidence level: interview and source review only. No UI proof claimed.
- First prototype: minimal native daily/capture slice, before substantial custom styling.
- Hunter walkthrough: capture, reopen a date, correct a task, cancel, find a fragment, and use a compact layout without coaching where possible.
- Codex checks: keyboard/focus, accessible controls, empty/error states, duplicate creation, Sunday boundaries, restart behavior, and relevant data invariants.
- Record actual failures and revisions. Visual approval and functional verification are separate.
- Gate: pending. Use the agreed public Minimal theme, not the current vault's assets. Expand only after the first increment is reviewed.
