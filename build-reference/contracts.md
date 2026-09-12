# Demo vault implementation contracts

Revision: 2, amended 2026-09-11 — corrections authorized after the ticket gap analysis; Hunter approved the narrow C3 native-period navigation exception and subsequently instructed full-build continuation with the separately documented C3/C7 recurrence rendering exception. These are Codex's implementation decisions, not claims of successful plugin integration. Workers implement these contracts; they report a mismatch instead of substituting behavior.

## C1 — Environment and task configuration

Ticket 01 owns installation and configuration before any capture/view implementation. Pin TaskNotes 4.12.5, QuickAdd 2.25.0, Templater 2.25.0, Periodic Notes 0.0.17, Dataview 0.5.68, and public Minimal 9.0.2. Require running Obsidian >=1.13.0. The last live check was 1.13.7; verify again before installation. No automatic substitution with latest releases: Minimal 9.1.0 requires 1.14.0, and Dataview's 0.5.70 release/manifest versions differ. A failed pin/capability check returns to Codex.

Enable core Bases before task embeds. Enable the agreed navigation tools, Bookmarks, Backlinks, Page Preview, Outline, File Recovery, Graph, Canvas, and Workspaces. Core Daily Notes may remain enabled with the same daily path/date format and an empty core template setting; Periodic Notes is the supported creator. Disable core Templates to avoid a second content-insertion pipeline. Do not change account or sync settings. Enable Dataview JavaScript for the trusted demo views; scope CSS to dashboard pages and use dark mode initially.

Configure TaskNotes property identification: `taskIdentificationMethod=property`, `taskPropertyName=type`, `taskPropertyValue=task`. Use native field mappings for status, scheduled, due, projects, dateCreated, dateModified, completedDate, recurrence_anchor, complete_instances, and skipped_instances. Record the exact installed configuration in the ticket evidence.

| Display status | Stored value | Terminal/isCompleted |
|---|---|---|
| Inbox | inbox | false |
| Planned | planned | false |
| Ready | ready | false |
| In Progress | in-progress | false |
| Waiting | waiting | false |
| Someday/Maybe | someday | false |
| Completed | completed | true |
| Cancelled | cancelled | true |

Keep Completed before Cancelled in configuration. Explicit one-off completion targets `completed`; cancellation targets `cancelled`. Both are terminal for working-list exclusion, but only Completed is completion evidence. The complete eight-status configuration belongs to 01, not 02. Explicit selected status wins; otherwise an explicit schedule, deadline, or project defaults to Ready, and other captures default to Inbox.

## C2 — Persistent records and identity

The common schema is defined now and introduced only for the record types a ticket creates. Every user record has `id` (UUID string, immutable), scalar `type`, `title`, `dateCreated` (ISO timestamp), `created_day` (local YYYY-MM-DD fixed at creation), `created_timezone` (IANA zone at creation), and `daily` (creation-day wikilink). The daily note itself omits a self-link. `origin` is an optional single wikilink to the source page, preserved after filing or reclassification. Preserve native TaskNotes dateModified/completedDate behavior on tasks.

TaskNotes recognizes a persistent `id`; supply additional task properties only through a whitelisted `customFrontmatter`. That whitelist cannot override native status, dates, projects, or recurrence fields supplied through their documented inputs. The common creation timestamp must agree with the task's native dateCreated.

| Record type | Relationships and specific fields |
|---|---|
| task | `projects`: zero/one wikilink in a list. For standalone tasks only, optional singular `area` and `client`. `contacts`: wikilink list; optional `meeting` link. Native status/scheduled/due/recurrence fields. |
| project | Required singular `area`; nullable singular `client`; `contacts` list; `outcome`, `completion_criteria`, and `status`. Stored statuses: planned, active, on-hold, someday, completed, cancelled. Creation defaults to active, with an explicit selector. |
| area | Unique `area_key`; seed health, home, finances, learning, business, clients. Other areas use a unique slug. Relationships resolve IDs, not display titles. |
| client | Organization details; optional website; `primary_contacts` list. No person is a client record. |
| contact | Optional singular `company` link to a client; role, email, phone; freeform body. Personal contacts need no company. |
| meeting | `starts_at` ISO datetime with offset; `participants` list; zero/one `projects` list; optional `client`; Agenda, Notes, Decisions, Follow-ups body sections. |
| resource | `resource_type`: book/article/video/document/reference; `topics` string list; optional `url`; `areas`, `projects`, `clients`, `contacts` wikilink lists. |
| note / journal | `areas`, `projects`, `clients`, `contacts` wikilink lists where context is supplied; ordinary body content. Journal title/time is independent of classification. |
| daily | `date` YYYY-MM-DD; body includes navigation/capture, task view, available meeting/journal sections, lowercase scratch, Created Today last. |
| weekly | `week_start` Sunday YYYY-MM-DD; written prompts and the review progress fields introduced in 13. |

Storage: tasks in Planning/Tasks; daily notes in Planning/Daily; weekly notes in Planning/Weekly; projects in Projects; areas in Areas; companies/contacts/meetings in Relationships/Clients, Relationships/Contacts, Relationships/Meetings; journal fragments in Journal; loose notes in Inbox; resources and filed reference notes in Resources. Templates, scripts, views, and observation data live under System. Non-task archive paths are under Archive. Planning/tracker material remains under .scratch and docs.

Daily filenames are their date. Weekly filenames are the week's Sunday date. Entity filenames use their title, with explicit existing-record selection on a collision; deliberately distinct entities receive a short ID suffix. Task/fragment filenames use timestamp plus a short ID so intentional same-title/same-minute captures remain distinct. Renaming never changes identity or creation metadata.

Resolve wikilinks to records and then IDs. A missing, ambiguous, or duplicate identity is an integrity error, not an empty relationship. A task with an unresolved project is excluded from Next Actions and shown as needing review in dated alerts/All Tasks; never reinterpret it as standalone. A current source-link resolver uses ID→current path. Frozen values never rely on path strings being rewritten automatically.

Archive meaning is defined with the first archivable entities in 06: a non-task record is archived exactly when its normalized path is within Archive. No second archived boolean or status is maintained. Working entity directories exclude that path; relationship resolution still searches archived records. Task eligibility still uses task/project status and dates, so moving an entity does not silently hide commitments.

## C3 — Shared workflow and creation

Use one shared workflow module with injected vault, clock, and plugin adapters. Public operations are initialize/dispose; createRecord; openPeriod; changeTask; resolveOccurrence; changeProject; query; and subscribe. Filing and archive commands are added by their owning tickets. Callers pass explicit input and source context, never a presumed active file. Query results contain normalized records plus integrity errors. No view implements a separate copy of lifecycle or date rules.

| Operation | Caller supplies | Observable result |
|---|---|---|
| createRecord | Operation ID, type, validated fields, explicit source ID/context | Result state, record ID/current path, initialization state; no workflow-requested navigation on failure; native daily/weekly activation is subject to the exception below |
| openPeriod | Daily/weekly kind and calendar period date | Existing or newly initialized record, or non-current-period-unavailable |
| changeTask | Operation ID, task ID, explicit status/date/relationship changes | Persisted TaskNotes result and refreshed normalized row; validation/conflict instead of silent coercion |
| resolveOccurrence | Operation ID, task ID, occurrence date, complete/skip/undo action | Confirmed occurrence state and outcome evidence; idempotent retry |
| changeProject | Operation ID, project ID, requested status | Saved project or unresolved-task IDs/conflict |
| query | Named view, reference day/selected week, visible context filters | Rows, source IDs, attention dates, and integrity/coverage state |
| subscribe | Consumer callback | Change notifications and a disposer; no copied task authority |
| fileNote / archiveRecord | Operation ID, record ID, explicit destination/action | Same ID at verified resulting path, or conflict/error preserving prior usable state |

The vault adapter's read/write/frontmatter/native-move primitives are supplied by 01. File-note behavior is introduced by 13, entity archive behavior by 14; those callers share the move adapter and the archive predicate from 06.

Operation results distinguish ready/success, cancelled, validation-error, dependency-unavailable, initialization-incomplete, and conflict. A pending operation has a stable operation ID. Repeated submission of that operation returns its existing result; a new intentional capture gets a new operation ID and record ID. Serialize operations per period path and task/occurrence identity.

Creation order:

1. Collect input, capture source context, and validate. Cancellation here creates nothing.
2. Allocate identity and creation metadata once. Persist the operation's input/target identity in the local operation journal before file creation; journal data is not a user note.
3. Ensure the creation-day daily note through the same period operation, except for that daily note itself. Acquire period locks without holding an inverse entity lock.
4. Invoke the designated creation owner with complete initial metadata and its trusted template. Do not evaluate captured user text as template code.
5. Await the file-specific initialization condition below and TaskNotes cache readiness where relevant. Only then request workflow navigation, report success, and expose the initialized record to views, subject to the native-period exception below.

**Approved native-period navigation exception (2026-09-11):** For daily and weekly records only, the designated Periodic Notes command may provisionally activate its target before Templater finishes, including when the period is ensured during another capture. This native activation does not establish readiness or success. The shared workflow must still wait for the file-specific persisted marker, valid metadata and body, and absence of unrendered source-template tokens before reporting success, starting dependent creation, exposing the record in shared views, or requesting its own navigation. On initialization failure, the provisionally opened record may remain active for repair; return initialization-incomplete, retain the same operation and target identity, preserve user input, and apply the existing safe-retry rules. This exception does not permit manual rendering, another creator, native-plugin patching, or relaxed readiness for tasks and other records.

For Periodic Notes' fixed template paths, the template helper reads initialization values from the pending operation journal keyed by its exact target path. It never generates a second identity or derives context from the active editor. Task creation already supplies those values in native/custom frontmatter. Missing operation context on an unsupported native creation route yields an explicit initialization error.

| Route | File owner | Dynamic content owner |
|---|---|---|
| Task | TaskNotes runtime API v1, after `api.lifecycle.ready()` | TaskNotes body-template setting supplies Templater-bearing body content; Templater's native creation event performs the single selected render. No extra manual render. |
| Daily/weekly | Periodic Notes current-day/current-week commands for new records; direct native open for an existing requested period | Complete configured period template, rendered by Templater's native creation event. Existing notes are opened unchanged. |
| Other record | QuickAdd Template choice with supplied variables | QuickAdd's own Templater integration, including its suppression of auto-create processing. No additional render. |

Templater: enable device-local trigger_on_file_creation and startup-template execution; use trigger_on_file_creation_mode `none` so it processes existing tags without inserting another folder/regex template. Exclude template source files from creation processing. Core template insertion stays disabled. Templates contain no creation, task transition, or other external side effects, so accidental re-evaluation cannot duplicate actions.

Subscribe before dispatch. The last trusted template expression emits a marker containing its template kind/version and the target record ID. Ready requires that persisted marker, valid required fields, expected body sections, and no unrendered tokens from the source template. File/Templater events are wake-ups to reread that target, not global success signals. QuickAdd command completion and the TaskNotes create return alone are insufficient.

Use a 15-second initialization timeout. Timeout/error preserves the operation's input and target ID, exposes the existing incomplete record for repair, and never creates a suffixed replacement. Retry first inspects the original target. It may return success if initialization has since completed; otherwise return initialization-incomplete for Codex repair. Do not blindly run Templater again or remove a file containing user edits. Existing malformed period records are repair cases, not new-note requests. An automatically created valid daily note may remain after another record's creation fails.

The initial period UI creates Today and This Week and opens already-existing other periods. Periodic Notes' previous/next commands navigate existing notes; they do not create arbitrary missing periods. A missing non-current period is reported as unavailable, not silently created through another owner. The weekly selector lists existing weeks plus This Week. Sunday/year-boundary resolver tests use an injected clock; live integration verifies the actual current period without changing the computer clock.

Use native TaskNotes edit controls and supported runtime operations. Dashboard Add buttons call QuickAdd. Hide native embedded Add controls within the scoped dashboard surface when they bypass this route; verify the selectors against the pinned release. No monkeypatching. Native command-palette/file editing can bypass custom controls; integrity detection reports such records instead of claiming universal enforcement.

**Approved recurring-row rendering exception (2026-09-11):**

Where the pinned native TaskNotes list cannot display or act on the shared query's explicit outstanding recurring occurrence, permit the shared dashboard renderer to render that recurring row and its explicit Complete, Skip, and native Edit controls within the existing task list. Use the same shared query result, ordering, dates, context, and immutable task ID. Complete and Skip call the existing serialized `resolveOccurrence` operation with the displayed occurrence date; native TaskNotes remains the sole task/recurrence authority. Whole-series cancellation remains a distinct explicit action.

Keep native TaskNotes rows/menus for one-off work where supported. Do not show a second copy of a recurring task, a separate Routines view, forecast instances, a second selection engine, or a competing completion history. Recurring rows must occupy the same ordered Today/Overdue/other task-list membership, including future consumers, and display the outstanding occurrence independently of another date's completion. Do not patch vendor code, intercept native mutation internals, or misrepresent a native date control as contract-correct.

All creation, initialization, identity, retry, actual-versus-observed evidence, and frozen-history contracts remain unchanged. Existing native API proof remains valid; acceptance additionally requires actual mouse/keyboard Complete/Skip, Monday-to-Friday separation, retry, full list ordering/membership, compact layout, existing views, and unchanged writing.

## C4 — Startup, observations, and recurrence

Ticket 01 installs one Templater startup template invoking a demo user script that loads the shared runtime through vault APIs. Runtime code must not require Node filesystem APIs. Initialize after layout and required plugins are ready; maintain one instance per vault with dispose/reinitialize cleanup. The startup template registers/schedules the daily opener and then returns; it must not wait for a newly created note's Templater render while holding startup-template execution. Opening today's note and later recorder initialization use that same instance. Verify device-local startup settings and this non-reentrant startup behavior explicitly.

Ticket 03 extends the runtime with occurrence operations and outcome evidence. `tasks.complete` is only for one-off/whole-task status changes. Resolve a recurring occurrence through `api.recurring.toggleCompleteInstance(path, occurrenceDate)` or the separate toggleSkippedInstance operation. Before toggling, inspect the intended outcome, serialize the operation, and return the existing success when already satisfied. Retry must never toggle it back. Cancelling the parent series is a separate explicit status action; skipping does not cancel it.

Native complete_instances/skipped_instances store occurrence dates, not actual action timestamps. Outcome evidence therefore records task ID, occurrence date if any, action, operation ID, performed_at when known from a confirmed shared command/native completion timestamp, observed_at, and evidence source. Live native transitions without an actual timestamp retain observation time as observation time; pre-existing undated outcomes remain date-unavailable. Do not infer completion time from the schedule or latest dateModified. Persist this evidence from 03 so 13 does not depend on the daily snapshot feature.

The current recurring task has one outstanding occurrence. Resolving Monday on Friday can expose Friday next. Intervening missed dates are not manufactured as completed/skipped. No future occurrence forecast or duplicate task files are generated by the demo.

Ticket 04 extends the same runtime with the daily recorder. It observes the shared daily selection even when its page is closed; records cumulative membership keyed by task ID + occurrence date (or one-off identity); and keeps final observed values after a row leaves the current filter. Consume successful task changes and native events. At midnight freeze the previous day's last persisted observations. On restart, preserve their actual timestamps; do not backfill unseen changes. Mobile suspension is downtime, not continuous coverage.

History contains copied display values, source ID, occurrence identity, last-observed time, and coverage state. It is stored outside current task state. Read-only historical rows resolve current source links by ID. Missing history, partial observation, and an observed empty day remain distinct. A source deleted or duplicated later is an unresolved link, never grounds for rewriting the frozen row.

## C5 — Dates and query rules

Use the device's local calendar consistently; tests inject both the clock and zone. Store date-only schedules as calendar dates, not UTC instants. Timed values retain offsets; compare their local calendar day for day membership. Creation-day metadata is never recalculated after travel, move, or sync. Sunday begins a week, and the range is Sunday inclusive through the following Sunday exclusive. Do not rely on an unspecified Moment locale; configure and verify Sunday lookup explicitly.

Ticket 01 implements both Today and Overdue completely for one-off tasks. A task qualifies when unfinished and either scheduled or genuinely due for the relevant day. Overdue means either date is before today. Today means either date is today. If both qualify, show one row in Overdue with both date labels, including Deadline today when applicable. Deadline alerts never change readiness. Waiting and inactive-project statuses remain visible in dated alerts.

| View | Membership |
|---|---|
| Next Actions | One-off; status ready/in-progress; no schedule or scheduled day <= today; standalone or valid Active project. A future deadline alone does not exclude an otherwise ready undated task. |
| Inbox | Task status inbox. |
| Waiting | Task status waiting, regardless of schedule; daily alerts remain separate. |
| Someday/Maybe | Task status someday. |
| Upcoming | Unfinished tasks with a future scheduled date or deadline; no fixed horizon. Show the triggering future dates and sort by the earliest. |
| All Tasks | Every unfinished task, including Planned; recurring parent once. |
| Archived tasks | Completed or Cancelled, with separate filters; file stays in place. |

Filters combine with AND; relationships are derived through C6. Within dated groups sort by earliest attention date, then title and ID. Default to no context filters on opening a dashboard; show active filters and Reset. Remember only the selected view per dashboard, not hidden context filters.

Project cards count current unfinished task records by status. The schedule chart counts each currently outstanding scheduled task/recurring occurrence on its actual stored scheduled day across today plus six days. Do not project future recurring instances. Show counts, not effort or completion percentage. The no-Ready-action indicator means exactly no task with status Ready; distinguish it from an available-Next-Action count.

Daily selector examples: Ready scheduled yesterday appears once in Overdue and in Next Actions; Ready scheduled tomorrow but due today appears in Today and not Next Actions; Waiting scheduled today appears in Today and Waiting but not Next Actions; Ready scheduled yesterday and due today appears once in Overdue with both labels; a Completed/Cancelled task appears in neither current daily section. A recurring occurrence never enters Next Actions. These cases are shared acceptance fixtures, not separately implemented view rules.

Daily meetings use starts_at's local event day. Journal/Created Today use created_day. Created Today includes newly created user records and excludes its own daily note, templates, scripts, configuration, tracking documents, base definitions, and recorder/operation data. This exclusion was accepted by Hunter.

## C6 — Relationships, lifecycle, and archive

Project tasks store at most one project link and derive area/client from it; clear standalone area/client fields when assigning a project. Standalone client work implies the Clients area. When removing a project, ask for the resulting standalone area/client values rather than silently retaining hidden inherited classifications. Contextual project selection is restricted to the containing client/area. A conflicting selection returns validation-error; a separate explicit change of context may clear the old ownership selection while preserving origin.

Ticket 06 creates areas/projects and nullable client schema only. It shows no working client picker before 07. Ticket 07 adds the client picker and updates project creation/display, Task capture, Inbox Note capture, Journal Fragment source links, and their existing page buttons. Resource creation in 10 and meeting creation in 08 inherit the same company/contact rule: zero contacts permits company-only; one selects it; several require one or more. Contacts are involved people, not assignees. Personal contact context preserves that contact without inventing a company.

Project/client Notes tabs include note/journal records with that explicit association or origin. Areas retain the agreed four tabs; their Resources tab includes associated resources and filed reference notes, with no extra Notes tab. The global Resources collection includes type=resource and filed type=note records outside Inbox/Archive; a filed note is shown as reference material. Freeform wikilinks also remain available through core Backlinks; they do not silently establish ownership.

Project closure goes through a shared guarded operation introduced by 06. It returns the unresolved task IDs until they are explicitly completed, moved, or cancelled. Re-read immediately before committing the project status. Board/menu callers in 09 reuse it. Raw property edits can bypass it; surface inconsistent closed projects in Review without automatically changing children.

Ticket 14 adds explicit non-task Archive actions and an archive browse surface. Move through Obsidian's link-preserving file manager, preserve the original filename unless a collision requires an explicit resolution, and verify the ID at the resulting path. A move changes the archive predicate only; it does not change task or project status. Outstanding task alerts and relationship resolution continue to work through archived parents. Current task files are never moved by completion.

## C7 — Templates, views, and existing notes

There are eleven content templates/QuickAdd types: Daily, Task, Inbox Note, Journal Fragment, Project, Area, Client, Contact, Meeting, Resource, Weekly. Resource is one template with a five-value Type picker, not five competing templates. Each appears only when its owning ticket delivers a working route. Templater provides content, with no separate creation launchers.

Dashboard content uses shared views resolved from the containing record ID, not copied data or a baked-in project/client name. Adding a new tab upgrades old and new records through the same view. If a note-body update is unavoidable, change only the known generated embed/marker region; preserve authored text and headings. An unrecognized existing structure is a conflict, not permission to regenerate the note.

Use a consistent full-width structure: functional title/navigation, contextual creation buttons, tabs, visible filters, then view content. Reuse Minimal/Obsidian typography, spacing, control states and color variables. Entity summaries stay above tabs. On narrow layouts stack controls and cards; tables may scroll within their own region. Project Cards are the default portfolio view, Table supports sortable dense rows, and Board shows the four unfinished project statuses with terminal work separately accessible. All views share record membership. Task/area lists use native TaskNotes where the contract can be expressed; shared query results and native embed membership must be compared in live verification. The approved C3 recurring-row exception governs the reproduced native occurrence-control limitation. Other unsupported membership remains a mismatch to report before substitution. No second rules engine is permitted.

06 upgrades existing Task/Inbox/Journal context for areas/projects. 07 upgrades those routes plus Project for clients/contacts. 08 adds Meetings to existing daily/project/client/contact views. 10 adds Resources to existing project/client/area records. 11 upgrades all existing area records and the Area template. Each integration tests at least one record created before the change and one after it.

## C8 — Weekly review and note processing

Weekly Review's selector chooses the written weekly record and its saved checklist. Clear and Review show current commitments using today's clock, even when an older written week is selected. Reflect uses the selected Sunday-through-Saturday range. Plan shows tasks dated in the following week plus the live Someday/Maybe list. Functional date labels identify these ranges; no explanatory subtitles are added.

Hunter chose actual completion week. Reflect uses performed_at evidence when known, including a late old occurrence in the week it was actually completed. Observed-only outcomes are labelled as observed, and date-unavailable outcomes are shown separately from date-confirmed results; they are not assigned to a week by their occurrence date. Skip and cancellation are not completions. A later reopened task can show its current status alongside its recorded completion.

The checklist has eight stable keys on the selected weekly record: clear_tasks, clear_notes, review_dates_waiting, review_projects_areas_clients, reflect_wins, reflect_lessons, plan_priorities, plan_dates. They correspond to two short checklist items per tab. Ticking one changes only that week's review progress. Written Wins, Lessons / adjustments, and Next week's priorities stay in the weekly note.

Labels, in that order: Clarify task Inbox; Process note Inbox; Review Overdue and Waiting; Review projects, areas, and clients; Record wins; Record lessons / adjustments; Choose next week's priorities; Review next week's dates. Store these booleans under a single `review_progress` mapping; missing keys mean unchecked and are initialized without overwriting writing or existing progress.

Note-inbox membership is type=note and location within Inbox, not the absence of a project link. Origin/creation metadata never changes when a note is processed. Hunter selected buttons to put a note with related work, keep it as a Resource, or archive it. Ticket 13 owns those working controls and their resulting state changes.

Put with work moves the same note into Resources as a reference note while setting the selected area/project/client associations; it appears on the relevant Notes tab. Keep as Resource changes that same record to type=resource, collects Type/Topic, and moves it into Resources. Archive moves that same note into Archive/Notes. These operations use the vault move adapter and archive predicate already defined; they do not require the later entity Archive UI. Identity, daily link, origin, and authored body survive. The controls describe what the user sees, not the metadata operation.

## C9 — Execution and verification

Codex prepares a restorable baseline before the first runtime edit. Use a local Git repository in Demo with no remote, a baseline commit before ticket 01, and scoped commits after reviewed tickets. Exclude volatile workspace/cache files and generated operation/test evidence as appropriate; keep source configuration and content reviewable. No worker creates a remote or publishes externally.

Runtime code uses JavaScript with JSDoc, compatible with Obsidian vault APIs and mobile. Use Node's built-in test runner, Node >=22, and TypeScript 5.9.3 as a development-only checkJs dependency. Ticket 01 creates npm scripts `test`, `test:ticket`, and `check`; check runs type/syntax checks without emitting runtime code. Focused cases are selected by ticket test-name prefixes, and the full suite runs once at each ticket's end. Real plugin integration is also checked in Obsidian; no mocked test is reported as app verification.

A worker gets one ticket, the named contract sections, exact upstream evidence, and an owned scope. It may organize private code but may not choose new persistent fields, plugin owners, UX rules, additional plugins, or substitute APIs when the contract fails. Report the exact failure to Codex and preserve the prior state. Use a fresh Pi session for each ticket; Codex verifies the new session identity and the opencode-go/deepseek-flash model route before dispatch. Hunter authorized as many independent parallel workers as practical on 2026-09-11. Codex verifies accepted blockers and assigns non-overlapping ownership; shared-file integration and live Obsidian mutations remain serialized. Every Pi runs in a separate pane in the same existing Herdr window/tab, with completed implementation panes retained.

Ticket completion records: changed paths, focused/full check results, live plugin/version evidence, known limits, Codex review, and Hunter's behavior-review state (pending until final delivery, per his 2026-09-11 authorization). A prerequisite is complete only when its execution state is accepted. A routing label alone is not completion. No feature may pass with a missing dependency represented as an empty list.

## Source basis

- [TaskNotes runtime interface](https://github.com/callumalpass/tasknotes/blob/4.12.5/docs/javascript-api.md), [runtime recurrence operations](https://github.com/callumalpass/tasknotes/blob/4.12.5/src/api/runtime-api.ts#L836), [creation/custom frontmatter](https://github.com/callumalpass/tasknotes/blob/4.12.5/src/services/task-service/TaskCreationService.ts#L253).
- [QuickAdd Template integration](https://github.com/chhoumann/quickadd/blob/2.25.0/src/engine/TemplateEngine.ts#L715), [command dispatch](https://github.com/chhoumann/quickadd/blob/2.25.0/src/engine/MacroChoiceEngine.ts#L647).
- [Templater creation/startup settings](https://github.com/SilentVoid13/Templater/blob/2.25.0/docs/src/settings.md), [device-local settings](https://github.com/SilentVoid13/Templater/blob/2.25.0/src/settings/LocalSettings.ts), [successful overwrite event](https://github.com/SilentVoid13/Templater/blob/2.25.0/src/core/Templater.ts#L404).
- [Periodic Notes creation](https://github.com/liamcain/obsidian-periodic-notes/blob/0.0.17/src/commands.ts#L84), [Minimal 9.0.2](https://github.com/kepano/obsidian-minimal/blob/9.0.2/manifest.json), [Dataview 0.5.68](https://github.com/blacksmithgu/obsidian-dataview/blob/0.5.68/manifest.json).


## Approved human-facing storage amendment — 2026-09-11

Hunter authorized removing implementation HTML comments and redundant/empty properties from human notes. Ticket16 preserves the C2/C3/C7 logical contracts through a shared serialization boundary: initialization, generated-region/tab bookkeeping and created_day/created_timezone live in System/Data/notes.json, while source UUIDs, native TaskNotes fields and meaningful relationship/content fields remain in notes. Readiness is durably recorded only after supported Templater execution and persisted-content/cache verification. Missing/corrupt sidecar never establishes readiness; restore verified evidence rather than fabricate it. This changes storage only, not task authority, observed history or workflow behavior.
