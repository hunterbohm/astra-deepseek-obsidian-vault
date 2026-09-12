# Demo vault architecture and language

Agreed architecture and terms for the demo vault. Unresolved decisions remain in [[Design]].

## Architecture

- PARA organizes Projects, Areas, Resources, and Archive. Inbox, Planning, Relationships, Journal, and System support capture, task and periodic records, people and companies, journal fragments, and shared utilities.
- TaskNotes holds task state. Dashboards present those records; completing a task does not move its file. Recurrence uses distinct occurrences without accumulating duplicate missed-task notes.
- Projects have one area and at most one client. Project tasks inherit those relationships. Standalone tasks can link directly to an area or client; reusable resources can link to multiple areas, projects, and clients.
- Shared dashboard layouts adapt to their containing area, project, or client. Creation actions carry that context and preserve links back to the originating page.
- Daily notes are the working entry point. Created Today uses stable creation metadata and backlinks. Weekly Review is a central dashboard with per-week progress; weekly notes retain written reviews and plans for Sunday-through-Saturday weeks.
- Daily task history is recorded automatically while the recorder runs and frozen when the day changes. It retains the day's task roster and final observed status/dates, including completed and rescheduled tasks, with the last observation timestamp. Unobserved activity is not reconstructed. Historical views are distinct from editable TaskNotes.
- QuickAdd provides the creation entry point for each template; Templater supplies dynamic content without separate launchers. Periodic Notes owns daily/weekly files and TaskNotes owns task files behind those commands. Coordinated creation avoids duplicate files and repeated template application.
- Codex owns architecture and review; Herdr runs the Pi implementation workers using DeepSeek V4.1 Flash, one at a time by default.
- AGENTS.md is the entry point for agent rules and current records. CONTEXT.md defines architecture and language. Neither replaces the task, project, or weekly source records.
- The [implementation contracts](../.scratch/demo-vault/contracts.md) define persistent fields, creation/runtime ownership, date queries, and verification. Read the sections named by the [current ticket](../.scratch/demo-vault/breakdown.md); a contract mismatch returns to Codex.
- Desktop is the primary layout, with usable stacked layouts and accessible controls on mobile. User-facing pages contain no meta commentary or explanatory subtitles.
- The public Minimal theme provides the foundation for custom dashboard CSS. Dark mode is designed first. Community plugins are TaskNotes, QuickAdd, Templater, Periodic Notes, and Dataview; core tools include Bases, Graph, Canvas, and Workspaces.

## Language

**Project**:
A finite outcome requiring multiple actions, including small outcomes represented by lightweight project notes. It has one primary area and at most one client; client projects belong to Clients. An ongoing client relationship is not itself a project.

**Project status**:
Planned, Active, On Hold, Someday/Maybe, Completed, or Cancelled. Planned is committed work not yet started; Someday/Maybe is uncommitted. On Hold pauses a project without erasing its task dates.

**Area**:
An ongoing responsibility. The demo areas are Health, Home, Finances, Learning, Business, and Clients.

**Projects dashboard**:
One surface offering visual project cards with work-mix and seven-day schedule charts, a dense table, and a status board. All views present the same project records for different uses.

**Area dashboard**:
A reusable layout with Overview, Projects, Tasks, and Resources tabs and area-aware creation actions. Clients additionally includes its client directory. No explanatory subtitle or purpose statement is part of the layout.

**Clients area**:
The ongoing responsibility for all client work, including service delivery, invoicing, and other client administration. Clients.md combines its area dashboard and client index.

**Business area**:
The ongoing responsibility for the user's own internal business operations and administration. Work for a specific client belongs in Clients instead.

**Client**:
A company for which work is managed. People are separate contacts, not client records.

**Contact**:
A person recorded separately from a client company, with optional company, role, and contact details. A contact may be personal or unrelated to a client; its page also shows notes, related tasks, and meetings.

**Creation context**:
The originating page and relevant relationships carried into a newly created item. Client-page creation links back to that company/page: no contacts allows company-only creation, one is selected automatically, and several require choosing one or more people.

**Resource**:
A reusable reference note in one collection browsed by Type and Topic. It can link to multiple areas, projects, and clients without being copied into each.

**Meeting**:
A dated conversation with participants and optional client/project links. Its note contains Agenda, Notes, Decisions, and Follow-ups; follow-ups are linked TaskNotes.

**Standalone client task**:
A task linked directly to a client that does not require a project. Its area is Clients.

**Project task**:
A task belonging to one project and inheriting its area and client. These relationships are not independently maintained on the task.

**Scheduled date**:
The date a task is planned to be worked on. It is not automatically a deadline.
_Avoid_: Due date when referring only to planned work.

**Deadline**:
A date by which a task must be completed. Most tasks in this vault do not need one.

**Recurring task**:
A task that repeats according to a schedule and appears in the regular daily task list on its scheduled day. It has no separate Routines view and stays outside Next Actions. Missed work carries forward as one outstanding item until completed or skipped; resolving an old occurrence does not automatically satisfy today's occurrence.

**Next Actions**:
Ready or In Progress one-off tasks that are undated or scheduled today or earlier and either standalone or in an Active project. Other task statuses, future-scheduled work, recurring tasks, and tasks in non-Active projects are excluded.

**Task status**:
Inbox, Planned, Ready, In Progress, Waiting, Someday/Maybe, Completed, or Cancelled. Creation defaults to Ready when a date or project is supplied, otherwise Inbox; an explicitly selected status wins.

**Planned task**:
A known project step that is not yet ready to do. It remains outside Next Actions until manually promoted.

**Ready**:
A task that can currently be acted on. Its scheduled date and recurrence still determine whether it appears in Next Actions.

**Waiting**:
A task awaiting someone or something else. Its scheduled date can be used for follow-up; it appears in the daily task list on that date, labeled Waiting, but not in Next Actions.

**Daily note**:
The starting page for a day's planned work, quick capture, meetings, journal entry links, and navigation. It includes scratch and Created Today; old daily notes preserve frozen task history.

**Daily task history**:
The frozen roster of tasks observed in a day's dashboard, retaining their final observed status and dates even if completed or rescheduled. Automatic recording preserves the last observation timestamp; an unobserved day has missing history, not an invented empty list.

**Archive action**:
An explicit move of an old project, client, or resource into Archive while preserving links. It differs from the filtered Archived section for task records, whose files stay in place.

**All Tasks**:
A view of unfinished task records, including Planned tasks. Completed work is excluded.

**Archived tasks**:
Completed and Cancelled task records shown separately from working task lists, with distinct filters for each. Their files remain in place; cancellation is not completion.

**Created Today**:
The bottom section of a daily note, linking notes whose stored creation date matches that note's date. Newly created notes also link back to their creation day's daily note; creation is distinct from modification or a meeting's event date.

**Weekly Review**:
A central dashboard with Clear, Review, Reflect, and Plan tabs and checklist progress saved for the selected week. It is separate from the weekly notes that preserve written reviews and plans.

**Weekly note**:
The written record of a Sunday-through-Saturday week's review and plan, using Wins, Lessons / adjustments, and Next week's priorities. It does not contain a copy of the full Weekly Review dashboard.

**Overdue**:
The section in the daily note's embedded TaskNotes dashboard that shows unfinished work scheduled before today or with a past actual deadline. Date labels distinguish a missed scheduled date from a missed deadline.

**Inbox task**:
A captured task awaiting clarification before it becomes actionable, waiting, or someday/maybe. It is excluded from Next Actions.

**Journal fragment**:
A separate timestamped note capturing a stream of consciousness, freely linked to other notes and surfaced from its day's daily note.

**Agent entry point**:
AGENTS.md supplies agent rules and entry points to current records. CONTEXT.md separately supplies architecture and terminology.

**Inbox note**:
A loose note kept in Inbox until processed. Weekly Review offers buttons to put the same note with related work, keep it as a Resource, or archive it. Its identity, writing, creation date, origin, and daily link are preserved.

**Completion week**:
The week in which work was actually completed, not the week it was scheduled. Recurring occurrence dates alone do not prove completion time; observation-only or unavailable dates remain identified separately.
