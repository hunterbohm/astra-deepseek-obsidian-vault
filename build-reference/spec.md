# Demo Obsidian vault

Status: ready-for-agent

Hunter accepted the testing approach and asked to begin the implementation process on 2026-09-11. The spec is published to the agreed local tracker. The ticket breakdown is the next review checkpoint before publishing or dispatching individual tickets.

## Problem Statement

Hunter wants to build an independent Obsidian demo vault for a recorded video. It must combine PARA organization, GTD task and project management, client relationships, and freely linked journal writing without requiring him to learn a large system delivered all at once.

Planning should center on scheduled work, with genuine deadlines used only where needed. Recurrence, future project steps, waiting items, completed tasks, and inactive projects should not clutter available actions. Information should be created once, linked automatically where context is known, and shown consistently across dashboards.

The demo must be built from the interview decisions and fictional examples. The current personal vault and its assets are outside the source material. Architecture, implementation, verification, and Hunter's review must remain distinct stages.

## Solution

Build a Minimal-themed, dark-first vault with a daily working dashboard, dedicated task and project views, reusable area dashboards, company/contact/meeting records, reusable resources, journal fragments, and a guided weekly review. Support desktop first and usable mobile layouts.

QuickAdd provides one creation interface. Templater supplies dynamic content, Periodic Notes owns daily/weekly file creation, and TaskNotes owns task records and recurrence. Shared operations carry origin and relationship links, preserve existing content, and prevent accidental duplicate creation.

The community plugin set is TaskNotes, QuickAdd, Templater, Periodic Notes, and Dataview. Dataview supports custom record-derived views where appropriate; CSS handles their presentation.

Current dashboards read the same underlying records. Daily history separately preserves the tasks observed during a day and their final observed outcomes. A central weekly review guides decisions while weekly notes retain written reflections and plans.

Deliver the system through reviewed, independently demoable tickets with explicit blockers. Codex owns architecture and review; Herdr runs Pi implementation workers on DeepSeek V4.1 Flash, one at a time by default.

## User Stories

1. As Hunter, I want the demo built independently of my current vault, so the video uses a clean system and fictional information.
2. As Hunter, I want PARA folders with supporting homes for planning, relationships, journal writing, and utilities, so I can locate records without forcing every note into an unsuitable category.
3. As Hunter, I want Health, Home, Finances, Learning, Business, and Clients areas, so ongoing responsibilities have consistent entry points.
4. As Hunter, I want Clients to include delivery and client administration, so invoicing and work for a company stay together.
5. As Hunter, I want Business to contain my own internal operations, so it remains distinct from client work.
6. As Hunter, I want my daily note to be the starting page with date/navigation, capture controls, tasks, meetings, and journal links, so I can see and act on today's work immediately.
7. As Hunter, I want Overdue and Today sections in an embedded TaskNotes dashboard, so missed scheduled work remains visible alongside today's commitments.
8. As Hunter, I want scheduled dates to remain distinct from deadlines, so a plan to work does not become a false external commitment.
9. As Hunter, I want real deadlines to surface work even without a scheduled date, so urgent commitments are not hidden.
10. As Hunter, I want Waiting tasks scheduled for follow-up to appear with their Waiting label, so I can check back without creating a second chase record.
11. As Hunter, I want a scratch heading in the daily note, so I have temporary writing space alongside structured views.
12. As Hunter, I want Created Today at the bottom of each daily note, so I can retrace what I created that day.
13. As Hunter, I want stable creation dates and daily-note backlinks, so creation history survives edits, moves, copying, and syncing.
14. As Hunter, I want tasks in one TaskNote each, so task state is not duplicated in meeting or project checkboxes.
15. As Hunter, I want Inbox, Planned, Ready, In Progress, Waiting, Someday/Maybe, Completed, and Cancelled task statuses, so each task's situation is explicit.
16. As Hunter, I want undated tasks without a project to default to Inbox, so loose captures do not automatically become commitments.
17. As Hunter, I want a supplied scheduled date, deadline, or project to default a task to Ready, so structured capture enters working lists quickly.
18. As Hunter, I want an explicitly selected task status to override the default, so I can capture a future project step as Planned.
19. As Hunter, I want client links, origin links, and automatic creation metadata not to imply Ready, so those relationships do not falsely clarify a task.
20. As Hunter, I want Next Actions to contain only eligible Ready/In Progress one-off tasks, so the list represents work I can choose now.
21. As Hunter, I want future-scheduled tasks outside Next Actions, so my chosen schedule controls when work becomes available there.
22. As Hunter, I want project tasks in Next Actions only when their project is Active, so unstarted, paused, or uncommitted projects do not compete with current work.
23. As Hunter, I want dated alerts retained for Planned, On Hold, and Someday/Maybe projects, so pausing work does not hide a deadline or a plan that needs revision.
24. As Hunter, I want known later steps stored as Planned tasks and promoted manually, so I can plan a project without exposing every step as actionable.
25. As Hunter, I want recurring tasks in the regular daily list on their scheduled day, so I do not manage a separate Routines view.
26. As Hunter, I want recurring tasks outside Next Actions, so recurring obligations do not overwhelm my choice of one-off work.
27. As Hunter, I want missed recurring work to remain as one outstanding occurrence, so missed days do not create a pile of task files.
28. As Hunter, I want to resolve an old recurring occurrence before today's occurrence, so their outcomes remain distinct.
29. As Hunter, I want completion and skipping recorded separately, so missed or skipped occurrences are not falsely marked completed.
30. As Hunter, I want a Today, Next Actions, Inbox, Upcoming, Waiting, and Someday/Maybe task navigation, so I can choose the working list relevant to the moment.
31. As Hunter, I want Area, Client, and Project filters across task views, so I can focus the same records without copying them.
32. As Hunter, I want All Tasks to exclude completed and cancelled work, so it remains an overview of unfinished commitments.
33. As Hunter, I want Archived task views with separate Completed and Cancelled filters, so past work stays available without cluttering active lists.
34. As Hunter, I want task files to remain in place after completion, so links stay stable and reopening is straightforward.
35. As Hunter, I want any finite outcome needing multiple actions to qualify as a project, so small projects have a finish line too.
36. As Hunter, I want one area and at most one client on each project, so ownership stays clear.
37. As Hunter, I want a task to belong to at most one project and inherit its area/client, so I do not maintain conflicting classifications.
38. As Hunter, I want standalone tasks to link directly to an area or client, so routine client work does not require a permanent administration project.
39. As Hunter, I want Planned, Active, On Hold, Someday/Maybe, Completed, and Cancelled project statuses, so committed-but-unstarted work is distinct from ideas.
40. As Hunter, I want to resolve unfinished tasks before completing or cancelling a project, so closure never silently completes or strands child tasks.
41. As Hunter, I want visual project cards, a dense table, and an actionable board with Area/Client filters, New Project, attention indicators, and separately accessible finished projects, so each view supports a different way of inspecting the same work.
42. As Hunter, I want project-card charts for open task mix and seven-day scheduling, so I can see actual workload distribution without invented progress percentages.
43. As Hunter, I want project outcomes, completion criteria, area/client, and status above Tasks, Notes, Meetings, and Resources tabs, with Add Task preselecting the project, so the finish line and context remain visible while I work.
44. As Hunter, I want one reusable area-dashboard layout with Overview, Projects, Tasks, and Resources, so learning one layout transfers across areas.
45. As Hunter, I want Clients to combine its area dashboard and company directory, so I have one entry point for client management.
46. As Hunter, I want each client to be a company and each person to have a contact record, so organizations and people are not conflated.
47. As Hunter, I want client details and primary contacts above Projects, Tasks, Meetings, Notes, and Resources, so company context and work are together.
48. As Hunter, I want each item created from a client page to link to the company and originating page, so creation preserves context automatically.
49. As Hunter, I want a sole company contact selected automatically, no-contact creation allowed, and a picker for multiple contacts, so linking is fast without guessing which people are involved.
50. As Hunter, I want the contact picker to allow one or more people, so meetings and other records can involve multiple contacts.
51. As Hunter, I want personal contacts and contacts unrelated to clients, so the vault supports relationships beyond service delivery.
52. As Hunter, I want contact details, freeform notes, and related tasks/meetings on each contact page, so relationship information is useful in context.
53. As Hunter, I want meeting date/time, participants, optional company/project, Agenda, Notes, Decisions, and Follow-ups, so preparation and outcomes have consistent homes.
54. As Hunter, I want a meeting follow-up action to create a linked TaskNote with the relevant context, so commitments stay connected to their source conversation.
55. As Hunter, I want one Resources collection with Type and Topic filters, so I can browse books, articles, videos, documents, and reference notes without nested classification folders.
56. As Hunter, I want one resource associated with multiple areas, projects, or clients, so reusable knowledge is not copied.
57. As Hunter, I want separate timestamped journal fragments with free linking, so stream-of-consciousness writing can grow naturally without fitting a planning template.
58. As Hunter, I want a day's journal fragments surfaced from its daily note, so I can revisit that day's thinking.
59. As Hunter, I want several intentional fragments or tasks with similar titles to remain distinct, so duplicate prevention does not merge different captures.
60. As Hunter, I want a QuickAdd menu for tasks, Inbox notes, journal fragments, and every defined creation template, so there is one predictable creation interface.
61. As Hunter, I want page creation buttons to preserve their project/client/area context, so I do not re-enter information the page already knows.
62. As Hunter, I want QuickAdd, Templater, Periodic Notes, and TaskNotes to cooperate, so one creation applies one template and produces one intended record.
63. As Hunter, I want repeated daily/weekly opens to reuse the existing note without changing my writing, so navigation is safe.
64. As Hunter, I want cancellation and failed creation to preserve input/source content and permit safe retry, so an interrupted capture does not produce stray or partially initialized notes.
65. As Hunter, I want old daily notes to preserve the tasks observed during that day and their final observed status/dates, so later edits do not rewrite my task history.
66. As Hunter, I want completed and rescheduled tasks retained in that history, so the record shows outcomes as well as outstanding work.
67. As Hunter, I want history recorded automatically and frozen as the day changes, so I do not depend on remembering a Finish Day action.
68. As Hunter, I want a last-observed timestamp and missing-history state, so an unobserved period is not mistaken for a complete or empty day.
69. As Hunter, I want historical rows to be read-only while linking to current records, so reviewing the past does not change today's task state.
70. As Hunter, I want a separate Weekly Review dashboard with Clear for task/note inboxes, Review for Overdue/Waiting/project next actions/areas/clients, Reflect for completed work/journal fragments, and Plan for upcoming work/deadlines/Someday/Maybe, so review has a repeatable sequence.
71. As Hunter, I want review-checklist progress saved for the selected week, so I can return to an unfinished review without affecting another week.
72. As Hunter, I want weekly notes with Wins, Lessons / adjustments, and Next week's priorities, so written reflection and plans remain available after the dashboard changes.
73. As Hunter, I want Sunday-through-Saturday week boundaries everywhere, so periodic creation, review selection, and charts agree.
74. As Hunter, I want explicit archive actions for old projects, clients, and resources, so file movement happens when I choose and preserves links.
75. As Hunter, I want Minimal in dark mode first with custom full-width dashboards, so the demo has a consistent visual foundation.
76. As Hunter, I want usable mobile layouts and keyboard-accessible controls, so wide tables and drag interactions are not the only ways to act.
77. As Hunter, I want functional titles and content without meta commentary or explanatory subtitles, so dashboards stay focused.
78. As Hunter, I want Bases, Graph, Canvas, Workspaces, and the agreed core navigation tools available, so I can use native Obsidian capabilities alongside the custom views.
79. As Hunter, I want agent rules/current-record entry points separate from architecture/language, so agents know both how to work and what the system means.
80. As Hunter, I want reviewed specs and dependency-linked tickets before implementation, so the build follows the decisions rather than an improvised sequence.
81. As Hunter, I want one Herdr/Pi worker per approved ticket by default, so implementation is bounded and independently reviewable.
82. As Hunter, I want to try each completed ticket before progressing, so I learn the vault as it grows rather than receiving an unexplained system.

## Implementation Decisions

### Authority and record relationships

- Use PARA plus supporting capture, planning, relationship, journal, and system collections. Clients includes all work for a client company; Business covers Hunter's internal operations.
- TaskNotes is the sole current task-state authority. Project, client, meeting, area, and contact views derive their task lists from these records.
- Project ownership is one primary area and zero/one client. Task ownership is zero/one project; project tasks derive area/client from that project. Standalone tasks can select an area/client directly, and a direct client implies Clients.
- Resource associations may be multiple. Source-page provenance, creation-day links, involved contacts, and ownership are distinct relationships. A contact link does not automatically assign responsibility for a task.
- Every created user record carries stable creation metadata and a daily-note link. Creation dates are distinct from scheduled dates, deadlines, and meeting dates. Persist identity independently of mutable titles where history needs it.
- Native file movement must preserve links. Task archiving is a filtered view; non-task archiving is an explicit file move. Project closure alone does not move its record.

### A shared vault workflow boundary

- Put creation, period resolution, task transitions, project closure, archive actions, task selection, and history observation behind one shared application boundary. Dashboards, QuickAdd choices, and the recorder consume the same behavior instead of reimplementing rules.
- Keep adapters to the vault, clock, TaskNotes, QuickAdd, Templater, and Periodic Notes thin. Prefer supported plugin APIs and native task menus/embeds. Probe incompatible or unsupported behavior before building around it.
- A workflow operation either succeeds with the intended persistent records and links, or returns a recoverable error without claiming success. Preserve source context before navigation, and prevent repeated submission of the same pending operation.
- Existing entity/date records are opened without silently reapplying templates. Distinct intentional captures remain possible. A title match alone is not a universal duplicate key.

### Creation ownership

- QuickAdd is the user-facing creation interface for every creation template. Templater supplies dynamic content, not separate launchers. Page buttons invoke the same contextual QuickAdd workflows.
- Periodic Notes owns daily/weekly file creation and reuse; TaskNotes owns task creation; ordinary note creation uses QuickAdd's template pipeline.
- Process dynamic content once. QuickAdd's own Templater integration must not be followed by a second explicit pass. Periodic content is processed without a competing folder/regex template owner.
- Await the relevant initialization completion before downstream operations depend on created properties. Command invocation alone is not proof that asynchronous template processing has finished.
- Creating a record can ensure its creation-day daily note exists, without recursion, duplicate creation, or a daily self-link. Created Today uses stored creation dates rather than filesystem timestamps.
- Client-page creation always preserves the client/origin links. With no related contacts, allow company-only creation; with one, preselect it; with several, require one or more choices. Cancelling this choice cancels creation cleanly.
- General capture includes Task, Inbox Note, Journal Fragment, and each defined record template. Loose notes go to Inbox. Entity and periodic templates, reusable area templates, and specialized resource templates must each have corresponding QuickAdd choices when introduced.

### Task lifecycle and selection

- Use the eight agreed task statuses. Automatic creation timestamps and origin/client links do not trigger Ready; an explicit scheduled date, deadline, or project does. Explicitly chosen status takes precedence.
- Next Actions selects non-recurring Ready/In Progress tasks with no scheduled date or a date on/before today, either standalone or belonging to an Active project. A deadline alert does not itself change readiness or status.
- Inactive projects retain scheduled/deadline alerts. Task status and dates are not rewritten when a project is paused.
- Later project steps are manually promoted from Planned. There is no automatic dependency scheduler.
- Scheduled Waiting work appears in the regular daily list with its label and stays outside Next Actions.
- Overdue includes past scheduled dates or past actual deadlines on unfinished work. Today includes scheduled work or deadlines for today. Clearly show which date triggered attention. A task satisfying both date categories remains one authoritative record; final cross-section presentation will be checked in the UI review without hiding a deadline.
- Current All Tasks excludes Completed/Cancelled. Archived distinguishes both, and cancellation is not completion. Historical daily rows may include completed/cancelled outcomes independently of current working-list filters.
- Before a supported project-close action succeeds, unfinished tasks must be explicitly completed, moved, or cancelled. Do not silently complete them. Detect inconsistent closure caused by direct Markdown/property edits and surface it for review; Obsidian permits edits outside the custom controls.

### Recurrence

- Use one recurring parent record and occurrence history, without generating a backlog of task files. Separate occurrence notes are not required for the agreed experience.
- Recurring tasks appear in the regular daily task list at their scheduled occurrence, with no separate Routines view and no Next Actions membership.
- Preserve one outstanding scheduled occurrence until completed/skipped. Resolving an older occurrence may expose today's occurrence next, requiring its own action.
- Preserve occurrence identity and completion versus skip evidence. Do not fabricate completion or skipped status for intervening unobserved dates. Exact supported plugin behavior must be exercised with missed daily and weekly examples before acceptance.

### Daily history

- Record every task occurrence observed in the day's working dashboard and keep its final observed status/dates, including later completion, cancellation, or rescheduling. Continue updating an already-observed item after it leaves the visible working filter.
- Store frozen values separately from current records. Keep stable identity, recurrence occurrence date where relevant, observed values, and last-observed timestamp. Current-record links may resolve to renamed/moved notes without rewriting frozen values.
- The recorder must run while Obsidian is open independently of whether the daily dashboard is visible. Initialize it once, handle task changes and restart safely, and remove duplicate subscriptions on reload.
- At day rollover, freeze the previous day's last observed record. After downtime, freeze retained observations without inferring unseen events. Distinguish missing coverage from an observed day with no tasks.
- Past-day task rows have no status-changing controls. Opening their source note accesses current state, not a mutable historical record.
- The recorder host remains a technical validation item. First investigate a startup-initialized shared runtime compatible with desktop and mobile. If a custom plugin is needed, bring that change back for review rather than silently adding one.

### Dashboards and periodic review

- Use shared record-based components and selection rules for task, project, area, client, contact, meeting, and resource views. Reuse one area layout across all six areas.
- Project cards display actual open-task status counts and scheduled-task counts by day across seven days. These are not effort estimates or completion percentages. Table and board views use the same records and filters.
- The Projects dashboard includes Area/Client filters, New Project, and an attention indicator for projects with no Ready action. Completed and Cancelled projects remain separately accessible from working views. Individual project summaries retain outcome, completion criteria, area/client, and status above the tabs; Add Task preselects the project.
- Client task views combine inherited project tasks and standalone client tasks without duplicate rows. Creation actions carry the containing entity's context.
- Meeting follow-ups are TaskNotes linked to their source meeting and relevant project/client. The meeting's writing sections remain distinct from actionable task state.
- Weekly Review is central; checklist state and written conclusions belong to the selected weekly record. Use Sunday-based boundaries consistently through period creation, selection, and review queries, including year transitions.
- Weekly Review's Clear tab exposes task and note inboxes; Review exposes Overdue, Waiting, project next actions, areas, and clients; Reflect exposes completed work and journal fragments; Plan exposes upcoming work, deadlines, and Someday/Maybe.
- The daily note includes date/navigation, capture controls, embedded Overdue and Today, meetings, journal-fragment links, the lowercase scratch heading, and Created Today as the final section. It has no additional Focus section. Journal fragments are separate timestamped, freely linked notes.
- Minimal is the theme foundation. Scope custom styling to dashboard surfaces; preserve normal editing. Use dark mode as the first review target, usable light colors, responsive layouts, text alternatives for charts, visible keyboard focus, and menu alternatives to dragging.
- Core tools include Bases, Graph, Canvas, Workspaces, navigation/editing tools, Bookmarks, Backlinks, Page Preview, Outline, and File Recovery. Align core daily-note settings with Periodic Notes and avoid a competing core template pipeline.

### Delivery and worker control

- The interview and this spec define the system; the earlier build proposal is background design/preflight evidence, not an execution plan.
- Run to-tickets after spec review. Each published ticket must be a complete, narrow, demoable path through record behavior, operations, UI, and verification, with explicit blockers. Do not create horizontal tickets such as all schema, then all templates, then all UI.
- Use a fresh worker context for each approved ticket. Herdr runs Pi using the verified DeepSeek V4.1 Flash provider/model route. Hunter explicitly permits controlling Herdr from this external Codex session using returned identities.
- Codex reviews each ticket against standards and the accepted spec; Hunter reviews the result before the next increment. Work requiring a runnable answer may use a separately scoped prototype and handoff, with conclusions returned to the spec.
- Preserve a restorable demo baseline and unrelated edits. Configuration and content use only public dependencies and fictional demo records; no assets from the existing personal vault.

## Testing Decisions

### Accepted highest test seam

Use the shared vault workflow boundary as the primary integration seam: submit the same creation and state-change commands the UI uses, advance an injected clock, and inspect persisted records plus the resulting view/history data. Test the externally observable result rather than private helper calls, DOM structure, or implementation-specific object shapes.

The seam should cover complete behaviors such as capture -> correctly linked record -> correct working list, complete occurrence -> distinct history -> next scheduled occurrence, and observe -> reschedule -> rollover -> unchanged past-day record. Use a controlled filesystem/vault adapter, fake clock, and narrow plugin adapters. Keep the actual Obsidian integration as a second layer of live compatibility evidence, not a second independent implementation of the rules.

### Modules and behaviors exercised

1. Creation and period workflows: open/reuse daily and weekly notes, each QuickAdd template choice, dynamic processing once, source preservation, cancellation/retry, repeated submission, implicit daily creation, and intentional same-minute captures.
2. Relationships and lifecycle: project inheritance, direct client tasks, zero/one/multiple contacts, source links, resource reuse, default versus explicit status, all statuses, inactive project eligibility, and explicit task resolution before project closure.
3. Task selection and recurrence: past/current/future scheduled dates, genuine deadlines, Waiting follow-ups, default Ready rules, completed/cancelled exclusions, overdue daily/weekly occurrences, and complete/skip through the same supported operations used in the UI.
4. Daily history: tasks observed before and after rescheduling/completion, occurrence identity, midnight, restart after downtime, renames, missing coverage, listener reinitialization, and frozen-value immutability. Advance the test clock rather than the computer clock.
5. Review and dashboards: Sunday-start weeks including New Year, independent checklist state, writing retained per week, consistent filters/data across project views, exact chart counts, no duplicate client tasks, archive link preservation, and Created Today based on immutable metadata.

### Existing prior art and live checks

- The demo has no implementation or test suite yet. Do not claim existing local test coverage. External prior art consists of documented TaskNotes runtime operations, native Bases views, Periodic Notes existing-note lookup, and QuickAdd's Templater integration.
- Source review covered TaskNotes 4.12.5, QuickAdd 2.25.0, Templater 2.25.0, and Periodic Notes 0.0.17. These establish candidate contracts; verify the exact installed versions and actual behavior. Do not assume a GitHub latest endpoint is a stable release.
- In-app tests must demonstrate the real plugin chain, all creation paths, native task editing and recurrence, reload/restart, template-once behavior, error handling, and actual rendered embeds. A mocked adapter test alone cannot prove plugin compatibility.
- Perform focused keyboard, focus, narrow-layout/mobile, empty/error/no-results, filter, and drag-alternative checks on each delivered surface. Use actual fictional workflows in Hunter's review, with no explanatory UI subtitles added to coach the test.
- Add regression tests for meaningful behavior or defects; avoid tests that merely mirror configuration, static prose, or CSS implementation. Record version checks and reversible visual adjustments as inspection evidence where appropriate.
- Keep source-verified, automated-test-passed, app-verified, and Hunter-approved states separate. No implementation has occurred and no UI proof is claimed by this spec.

## Out of Scope

- Reading, copying, importing, or adapting any assets or records from the current personal vault.
- Real client/customer data, outbound communication, publishing, live calendar integration, external transcript ingestion, and sync/account setup.
- Autonomous changes to task/project state beyond the explicitly designed local history recorder and approved user actions.
- Automatic task dependency scheduling, an extra Routines dashboard, invented effort/completion metrics, or a separate task source in project/meeting checkboxes.
- Reconstructing task activity never observed, guaranteeing a midnight observation while Obsidian is closed, or changing past snapshots when a current task changes.
- Templater creation launchers, an undisclosed additional plugin, or rewriting native plugin internals to avoid reviewing an integration limitation.
- Replacing Markdown with an external database, enforcing every invariant against arbitrary direct file edits, or silently merging records solely because their titles match.
- Dispatching the earlier first-build proposal or implementing the entire vault before spec and ticket review.

## Further Notes

- Primary requirements are the accepted interview decisions in the design record and the user's subsequent corrections. Architecture/language and the UX contract provide supporting context. Earlier proposals yield to later accepted decisions.
- Local Markdown, the default triage labels, and the shared workflow testing seam are accepted. The spec is published for to-tickets; ready-for-agent does not bypass the user's ticket and implementation review gates.
- Implementation defaults that have not been individually accepted include exact property names, filenames, week identifiers, seven-day chart range anchoring, sorting/filter persistence, handling of system-note inclusion in Created Today, and cross-section placement for tasks qualifying for both Today and Overdue. Make these explicit in the relevant ticket's proposal; preserve all agreed visible behavior.
- Validate recurring overdue/deadline advancement against the installed release. Native skipped/intervening-day behavior and stale recurring deadline adjustment need concrete examples rather than assumptions.
- Validate the history recorder host and Sunday-based Periodic Notes lookup before committing to a production implementation. A runnable investigation should be a bounded prototype if documentation and targeted tests cannot settle the question.
- The existing Herdr/Pi session completed a read-only preflight, identifying gaps in the earlier acceptance checklist. It has not implemented anything. Its prior context is not the fresh implementation context for a future ticket.
