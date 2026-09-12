# Demo vault design

Status: design decisions recorded. The user requires to-spec followed by reviewed to-tickets output before implementation. Build Proposal is superseded as an execution plan and remains design input. No implementation has started.

## Confirmed brief

- Build inside `<vault-folder>` for a recorded video.
- Develop this vault independently. Do not read, copy, or reuse notes, templates, settings, CSS, or other assets from the current vault at `~/vault`.
- Use PARA for organization and GTD for project and client management.
- Include tasks, daily and weekly notes, a stream-of-consciousness journal, areas, projects, clients, contacts, meetings, and resources.
- Use TaskNotes, QuickAdd, Templater, Periodic Notes, and Dataview. Consider Bases and other core plugins together.
- Design Tasks.md, a projects dashboard, a Clients dashboard, reusable area dashboards, and a custom weekly review dashboard. AGENTS.md is the agent entry point for rules and current records; CONTEXT.md contains architecture and language.
- Keep the interface simple. Use useful tabs, filters, and creation buttons; dashboard pages may use the full available width.
- No meta commentary or explanatory subtitles on vault pages. Use functional titles, labels, controls, and actual note content. Do not add dashboard-purpose statements or instructional taglines. Design explanations belong in these design documents.
- Prefer scheduled dates for planned work. Reserve deadlines for commitments that actually have them.
- Support recurrence without a separate Routines view. Recurring tasks appear in the regular daily task list on their scheduled day. The original requirement to keep them out of Next Actions remains in effect; future occurrences must not clutter available work.
- Codex owns architecture, the interview, documentation, and review. Herdr, the terminal agent multiplexer, runs the user's Pi setup with DeepSeek V4.1 Flash. The user corrected the initial Hermes name; Herdr is the requested implementation route.
- Use one implementation worker at a time by default. Parallel work must have independent responsibilities.
- Review each increment together so the vault remains understandable. Agree and document the design before building.

## Working process

1. Discuss a small set of related decisions with concrete examples and trade-offs.
2. Record accepted decisions here and resolved vocabulary in [[CONTEXT]]. Leave unresolved items explicit.
3. Review the relevant page behavior and a bounded implementation brief together.
4. Dispatch only the agreed increment to the requested worker route.
5. Codex reviews the result, then Hunter tries it before the next increment.

## Design tree

- Everyday workflow: daily-note starting page, ready-now Next Actions, separate journal fragments, AGENTS.md agent entry point and CONTEXT.md architecture/language.
- Organization and relationships: PARA boundaries, project outcomes, areas, clients versus contacts, meetings, resources, archive.
- Task behavior: capture and clarification, statuses, scheduled dates, genuine deadlines, missed work, recurrence, waiting, someday/maybe, contexts.
- Page design: Tasks.md, projects index and project detail, area dashboard, clients and contacts, meetings, resources, daily notes, weekly notes and weekly review.
- Interaction and presentation: creation paths, property editing, useful filters and tabs, empty states, full width, desktop and mobile needs.
- Plugin responsibilities: native TaskNotes views, Bases, Dataview, QuickAdd, Templater, Periodic Notes, core plugin review, minimal CSS and any justified JavaScript.
- Delivery: verified worker route, first increment, fictional demonstration data, review criteria, and recovery between increments.

## Round 1: accepted decisions

1. The daily note is the starting page, showing today's scheduled work, quick capture, journal entry links, and navigation to deeper dashboards.
2. Next Actions uses the ready-now rule: actionable one-off tasks that are undated or scheduled today or earlier. Future scheduled tasks appear in Upcoming. Round 6 establishes manual promotion from Planned to Ready, and excludes Waiting tasks.
3. Recurring tasks appear alongside ordinary tasks on their scheduled day. There is no separate Routines view. Whether the plugin creates a new file at that point or exposes an occurrence is an implementation detail to verify, not an accepted promise of physical file creation.
4. Journal capture creates separate timestamped fragments with free linking. The daily note surfaces that day's entries.
5. The initial agent-briefing interpretation is superseded by Round 15: AGENTS.md owns rules and current-record entry points; CONTEXT.md contains architecture and language. There is no separate agent-briefing dashboard or GTD contexts page.

## Round 2: accepted decisions

1. The daily note contains a custom embedded TaskNotes dashboard. Its **Overdue** section includes unfinished one-off tasks scheduled before today. Keep that exact section name; a past scheduled date does not become a deadline. Round 6 also includes past actual deadlines, with clear deadline labels.
2. Missed recurring work carries forward as one outstanding item until completed or skipped. Avoid a pile of missed copies. Completion and skipping must not silently mark missed occurrences as completed. Round 7 accepts resolving the old occurrence first, with today's occurrence potentially still outstanding; this remains to be verified in the app.
3. Quick task capture without a selected project or date starts in **Inbox**, outside Next Actions, until clarified. Round 14 defines the full status set and defaults tasks with a date or project to Ready unless an explicit status is chosen.

## Round 3: accepted decisions

1. A project is any outcome requiring multiple actions. Use lightweight project notes even for small outcomes; an ongoing client relationship is not itself a finite project.
2. A standalone task may link directly to a client without belonging to a project. Do not require an ongoing administration project merely to hold such tasks.
3. Demo areas are Health, Home, Finances, Learning, Business, and Clients. The user added Clients to the suggested starting set.
4. A Clients area and dashboard are explicitly required. Round 4 refines the boundary: Clients includes delivery and client administration, while Business covers the user's own internal operations.

## Round 4: accepted decisions

1. Clients.md is one combined Clients area dashboard and index of individual client records. Use tabs or filters as needed; do not create a separate client-directory dashboard.
2. Keep all work for a client in the Clients area, including invoicing and other client administration. Business covers the user's own internal operations and administration, not client-specific administration.
3. Clients are companies only. People are separate contact records linked to their company.

## Round 5: accepted decisions

1. Use PARA plus supporting folders: Projects, Areas, Resources, Archive, Inbox, Planning, Relationships, Journal, and System. Planning holds tasks and daily/weekly notes; Relationships holds client companies, contacts, and meetings. Areas holds Clients.md and the other area dashboards. Exact subfolder paths and any numbering are still to be finalized.
2. Each project has one primary area and at most one client. Client projects belong to the Clients area.
3. A task belongs to at most one project and derives its area/client from that project. Avoid independently maintained duplicate classifications.
4. A standalone task selects an area or client directly; selecting a client implies Clients. Inbox capture does not require those links.

## Round 6: accepted decisions

1. Capture later project steps as TaskNotes in Planned. Manually promote currently doable steps to Ready. Do not implement automatic task dependencies or silently promote later steps.
2. Schedule a Waiting task itself for the follow-up date. Show it in that day's regular task list with a Waiting label, outside Next Actions. A separate chase task is not required.
3. A real deadline today surfaces an unfinished task in Today; a past deadline surfaces it in Overdue, even if its scheduled date is later or blank. Clearly distinguish deadline labels from scheduled dates. Surfacing does not itself change a task's status.

## Round 7: accepted decisions

1. Tasks.md has Today, Next Actions, Inbox, Upcoming, Waiting, and Someday/Maybe tabs, with Area, Client, and Project filters. All Tasks includes unfinished work, including Planned, but must not expose completed tasks. Completed work belongs in an Archived section. Round 8 confirms files remain in place; the section's exact placement remains to be designed.
2. The daily note has navigation, capture buttons, the embedded task dashboard with Overdue and Today, meetings, journal fragment links, and a heading named **scratch** for writing. Do not add an unrequested Focus section.
3. Add **Created Today** at the bottom of the daily note, linking all notes created on that day. Round 8 confirms a stable creation date plus a daily-note backlink on each newly created note.
4. Resolve the old recurring occurrence first. Completing Monday's outstanding occurrence on Friday does not automatically satisfy Friday's occurrence; Friday may still require its own action. Preserve distinct occurrence history without creating a pile of missed task notes.

## Round 8: accepted decisions

1. Archived is a filtered section over completed TaskNotes. Keep the files in place; completion does not physically move them into Archive. Completing one recurring occurrence keeps the recurring task active.
2. Each new note stores a stable creation date and a link to that date's daily note. Created Today lists notes by that stored date, not mutable filesystem timestamps. Exact property names and handling of the daily note's self-link remain implementation details to review.
3. Weekly Review is a separate central dashboard for reviewing current work. Weekly notes store the written review and plan. Do not place the full review dashboard inside every weekly note.

## Round 9: accepted decisions

1. Weekly Review uses guided tabs: Clear (task and note inboxes), Review (Overdue, Waiting, project next actions, areas and clients), Reflect (completed work and journal fragments), and Plan (upcoming work, deadlines, Someday/Maybe). A small checklist saves progress for the selected week.
2. Weekly notes use the prompts **Wins**, **Lessons / adjustments**, and **Next week's priorities**, with links to relevant tasks, projects, and journal entries. Written conclusions remain in the weekly note; task status and scheduling remain in TaskNotes.
3. Weeks run Sunday through Saturday. Weekly notes, review progress, navigation, and date ranges must agree on these boundaries. Do not use ISO Monday-based week boundaries. A week-start date is a proposed unambiguous identifier; exact filenames remain to be finalized.

## Round 10: accepted decisions

1. Projects.md is a multi-view dashboard: visual cards with charts, a data-dense table, and a status board for action. Each view presents information suited to that format, using the same project records. Retain Area/Client filters, New Project, and attention indicators. Round 11 defines chart measures and project statuses.
2. Individual project pages keep outcome, completion criteria, area/client, and status visible above Tasks, Notes, Meetings, and Resources tabs. Add Task starts with the project selected. Task views preserve the Planned/Ready/Waiting distinction.
3. Reuse one area-dashboard layout across all six areas: Overview, Projects, Tasks, and Resources, with creation actions carrying the area and an additional client directory for Clients.
4. Remove the proposed area-purpose statement. No meta commentary or subtitles on any user-facing vault pages. Actual project outcomes and user-authored content remain part of the accepted project summary.

## Round 11: accepted decisions

1. Project cards show both open task counts by status and scheduled task counts over the next seven days. These describe task distribution and scheduling, not estimated effort or project completion percentage.
2. Project statuses are Planned, Active, On Hold, Someday/Maybe, Completed, and Cancelled. Planned distinguishes committed work not yet started from uncommitted Someday/Maybe ideas. Completed/cancelled projects remain separately accessible from working views; exact board closure controls remain to be designed.
3. Tasks belonging to On Hold projects stay outside global Next Actions. Scheduled work and actual deadlines still appear in the daily dashboard, with the project marked On Hold, so the user can replan. Preserve task records, statuses, and dates; do not silently rewrite them when a project is paused.

## Round 12: accepted decisions

1. Client pages show company details and primary contacts above Projects, Tasks, Meetings, Notes, and Resources tabs. Client task views include inherited project tasks and standalone client tasks once each.
2. Any item created from a client/company page automatically links to that company and back to the page it was created from. If exactly one related contact is available, select it automatically. If multiple contacts are available, the user must choose. Round 13 permits one or more selected people and allows creation without a person when none exists.
3. Creation context applies to all creation actions offered under the client, not only tasks. For project tasks, retain the agreed inheritance model; a source-page backlink records origin without creating conflicting independently maintained area/client ownership. Related contacts do not automatically become task assignees.
4. Contact pages have name, optional company/role/email/phone, freeform notes, and related Tasks and Meetings views. Contacts may be personal or unrelated to a client.
5. Meeting pages have date/time, participants, optional client/project links, and Agenda, Notes, Decisions, and Follow-ups. Follow-ups are linked TaskNotes; New Follow-up carries meeting and relevant project/client links. Do not maintain a competing checkbox task list.

## Round 13: accepted decisions

1. Client-page creation proceeds with only the company linked when no contacts exist. One related contact is selected automatically; several require choosing one or more relevant people.
2. Resources is one collection with Type and Topic filters, covering books, articles, videos, documents, and the user's reference notes. Do not require nested type/topic folders.
3. One resource can link to multiple areas, projects, and clients and appear in each relevant dashboard without copying the note. Resource associations differ from the single-owner task/project model.

## Round 14: accepted decisions

1. Task statuses are Inbox, Planned, Ready, In Progress, Waiting, Someday/Maybe, Completed, and Cancelled. In Progress follows Ready's Next Actions eligibility rules. Archived has separate Completed and Cancelled filters; cancellation does not count as completion.
2. A supplied date or project defaults a new task to Ready. Without either, default to Inbox; a client link alone does not trigger Ready. An explicitly chosen status takes precedence. Capturing later project steps as Planned remains an explicit choice.
3. Before marking a project Completed or Cancelled, review unfinished tasks and explicitly complete, move, or cancel them. Do not close the project with unresolved tasks, and never automatically complete its children.

## Round 15: accepted decisions

1. Next Actions includes eligible standalone tasks and tasks in Active projects only. Planned, Someday/Maybe, and On Hold projects retain scheduled/deadline alerts in daily views, without making their tasks Next Actions.
2. AGENTS.md inside the vault contains agent rules and current-record entry points. CONTEXT.md contains architecture and language. This replaces the separate agent-briefing page proposed earlier. Task state remains in its source records, not a manually duplicated list of task statuses in the rules file.
3. Design desktop first, with usable mobile layouts: stack rich desktop views and provide accessible controls on a phone. Mobile must not depend on dragging wide desktop boards.

## Round 16: accepted decisions

1. Include core Graph, Canvas, and Workspaces alongside Bases, navigation/editing tools, Bookmarks, Backlinks, Page Preview, Outline, and File Recovery. Keep Daily Notes consistent with Periodic Notes; avoid competing template creation paths. The five requested community plugins remain TaskNotes, QuickAdd, Templater, Periodic Notes, and Dataview.
2. Use the public Minimal theme as the visual foundation, with dashboard styling written specifically for this demo. Do not copy the current vault's theme, configuration, or snippets.
3. Design and review dark mode first, keeping the alternate mode compatible with Obsidian's theme colors. Desktop remains primary, with usable mobile layouts.

## Round 17: accepted decisions

1. Old daily notes must preserve frozen task history rather than querying current task state as if it were historical. Round 18 defines the task roster, final observed outcomes, automatic recording, and last-observed timestamp. Scratch and Created Today stay associated with the note's date.
2. Use a Capture menu with Task, Inbox Note, Journal Fragment, and named creation flows. Loose unclassified notes go to Inbox; journal/resource creation is explicit. Page-specific creation retains the agreed context links.
3. The initial request for both QuickAdd and Templater creation entry points is superseded by Round 19: QuickAdd owns user-facing creation choices; Templater supplies dynamic content only. Every creation template still needs its QuickAdd option.
4. Moving old projects, clients, or resources into Archive is an explicit action with links preserved. Changing project status alone does not move files. Task completion remains a filtered archive without file movement.

## Round 18: accepted decisions

1. Preserve the day's task roster and final observed outcomes, including tasks that appeared during the day and were then completed or rescheduled. Record their status and dates as observed. Historical rows must not change when today's TaskNotes change and must not offer controls that alter the historical record.
2. Record automatically during the day and freeze the last recorded state when the day changes. If Obsidian was closed, retain the last observed state and timestamp. Do not reconstruct unobserved activity or imply the last observation happened at midnight. Missing history is distinct from an observed empty day.
3. Completed tasks can appear in historical daily records, while the accepted current All Tasks view still excludes completed/cancelled work. Historical display does not create duplicate active task records.

## Round 19: accepted creation entry points

QuickAdd is the user-facing creation entry point for every creation template, including page buttons that invoke its choices. Templater supplies dynamic content and has no separate creation launchers. This replaces the earlier dual-entry proposal.

### Proposed implementation ownership

| Note type | File creation owner | QuickAdd route | Templater role |
|---|---|---|---|
| Daily / weekly | Periodic Notes | Invoke the period open/create command | Process dynamic content once after creation |
| Task | TaskNotes runtime API | Macro calls supported task creation API | Supply dynamic content through one verified initialization path |
| Other notes | QuickAdd Template choice | Type-specific template choice | Process content once through QuickAdd integration |

Preserve origin/context before opening another note. Keep/open an existing entity or period note rather than silently overwriting, appending, or creating a suffixed duplicate. Guard repeated concurrent requests. Separate intentional task/journal captures may have identical titles and must not be silently merged.

QuickAdd already processes Templater content and must not run a second explicit pass. Periodic Notes supplies its content template; the proposed Templater new-file trigger uses matching mode None, avoiding a second folder/regex template. Initialization must wait for template completion where required. Verify Sunday-based weekly lookup, including December/January boundaries.

These responsibilities are documentation-backed, but exact versions and integration still require an in-app test. The first increment and later review boundaries now come from the [published spec](.scratch/demo-vault/spec.md) and the [ticket breakdown](.scratch/demo-vault/breakdown.md); Build Proposal is superseded execution input.

## Worker-route clarification

The user meant Herdr, the terminal agent multiplexer, not Hermes. Hunter explicitly authorized controlling Herdr from this Codex session outside Herdr, overriding its bundled skill's inside-pane restriction. The local default server is running and supports Pi. Use returned IDs to target the dedicated Demo workspace and preserve unrelated panes. The earlier Hermes investigation is superseded. Herdr successfully launched one Pi worker, `demo-builder`, in Demo workspace `wC`, pane `wC:p1`. Session metadata confirms `opencode-go/deepseek-flash`. It completed a read-only preflight; its concrete acceptance-check findings were incorporated into [[Build Proposal]]. The worker is idle and implementation still awaits the requested first-increment review.

## Workflow correction: ask-matt

This is a multi-session build. The agreed workflow is grill-with-docs -> to-spec -> to-tickets -> implement one self-contained ticket per fresh worker context. Review the spec/test seam, then the proposed ticket granularity and blocking edges before publishing or dispatching tickets. The earlier Build Proposal is design/preflight input only; do not execute its increments. Pi remains idle after read-only preflight.

Hunter selected Local Markdown under .scratch/demo-vault/ for the spec and one file per ticket, and accepted the default needs-triage, needs-info, ready-for-agent, ready-for-human, and wontfix labels. The reviewed tracker configuration is applied in AGENTS.md and docs/agents/.

Hunter then accepted the shared workflow testing seam and asked to start the implementation process. The spec is published at [.scratch/demo-vault/spec.md](.scratch/demo-vault/spec.md). Next, present a complete ticket breakdown with demoable outcomes and genuine blockers, then publish the reviewed tickets. Technical defaults remain proposals where identified; there is still no implementation or app verification.

## Research notes, not decisions

- The demo initially contains Welcome.md and standard Obsidian configuration. No community plugins are installed in this demo yet. Bases is enabled in its core plugin configuration.
- Kepano's public setup describes separate timestamped journal fragments, frequent links, and daily notes used solely as date links. A daily planning dashboard would be our own adaptation. Source: https://stephango.com/vault (read 2026-09-11).
- CSS handles presentation. Functional task operations, filters, tabs, and creation controls must use supported plugin features or an explicitly chosen JavaScript implementation. Plugin capability details still need verification before implementation.
- Setup inspection and the completed read-only Herdr/Pi preflight confirmed `opencode-go/deepseek-flash`, labeled DeepSeek V4.1 Flash in the model catalog. A model request and read-only worker review have run; no implementation has started. Herdr is the user-confirmed multiplexer.
- TaskNotes 4.12.5 release-pinned documentation supports native .base task views embedded in notes, custom statuses, and a supported JavaScript API for task operations and QuickAdd/Templater integration. Prefer supported embeds and API operations; exact styling and inheritance queries need an app test. Sources: https://github.com/callumalpass/tasknotes/blob/4.12.5/docs/views/task-list.md and https://github.com/callumalpass/tasknotes/blob/4.12.5/docs/javascript-api.md.
- Recurrence can use one parent task note with occurrence history; separate generated notes are optional and automatic rolling-window creation is not implemented. Source: https://github.com/callumalpass/tasknotes/blob/4.12.5/docs/features/recurring-tasks.md.
- Release-pinned recurrence source indicates that resolving an old scheduled occurrence advances from the later of today or the acted-on occurrence. Resolving Monday on Friday can therefore expose Friday's occurrence next. Intervening missed dates are not silently recorded as completed or skipped. This is source-verified, not yet tested in Obsidian. Source: https://github.com/callumalpass/tasknotes/blob/4.12.5/src/services/task-service/taskRecurringPlanning.ts.
- Creation integration sources: Periodic Notes 0.0.17 https://github.com/liamcain/obsidian-periodic-notes/blob/0.0.17/src/commands.ts; QuickAdd 2.25.0 https://github.com/chhoumann/quickadd/blob/2.25.0/docs/src/content/docs/docs/QuickAddAPI.md and https://github.com/chhoumann/quickadd/blob/2.25.0/src/engine/TemplateEngine.ts; Templater 2.25.0 https://github.com/SilentVoid13/Templater/blob/2.25.0/src/core/Templater.ts and https://github.com/SilentVoid13/Templater/blob/2.25.0/docs/src/settings.md. Sources establish entry points and trigger behavior, not successful integration in this vault.

## Ticket correction approval

Hunter accepted the overall structure and authorized the [gap-analysis](.scratch/demo-vault/gap-analysis.md) corrections. He selected buttons to put an Inbox note with related work, keep it as a Resource, or archive it; actual completion week for Weekly Review; and user notes only in Created Today. The [implementation contracts](.scratch/demo-vault/contracts.md) distinguish these answers from Codex's technical defaults. The [15 corrected tickets](.scratch/demo-vault/breakdown.md) are published with execution not started. Runtime compatibility and initialization require live proof in the implementing ticket.

## Execution authorization — 2026-09-11

Hunter requested that Codex orchestrate all Pi sessions for all tickets through completion and review the final product at the end. This supersedes intermediate Hunter review gates. Codex retains per-ticket architecture/spec/standards review and required testing; technical acceptance does not claim Hunter's final UX approval. Each ticket uses a fresh Pi instance in a new pane in the same Herdr window, with prior panes kept visible. The user's move of planning documents to build docs is preserved.

## Recurrence rendering exception — 2026-09-11

After the native occurrence-control blocker and separate approval dependency were explained, Hunter instructed continuation of the full build. Codex applies the narrow exception documented in ../.scratch/demo-vault/proposed-c3-c7-recurrence-rendering-amendment.md: shared recurring rows act on their displayed occurrence through supported TaskNotes operations, in the same ordered lists, with native task authority and all other contracts preserved.
