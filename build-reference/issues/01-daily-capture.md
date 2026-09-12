# 01 — Configure the vault and capture scheduled work

**What to build:** Configure the agreed task/creation stack, then open today, capture scheduled work, see complete Overdue/Today behavior, and complete a TaskNote.

**Blocked by:** None — first implementation slice.

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C1 C2 C3 C4 C5 C7 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Pinned plugin/core/theme configuration; all eight task statuses; common metadata and ID lookup; shared runtime/vault/clock adapters; operation journal; Daily/Task templates; startup resolver; Overdue/Today embeds; test harness.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Global task dashboard is 02; recurrence/outcome evidence 03; frozen history 04; other capture types later. The status configuration and full one-off Overdue/Today behavior are delivered here.

## Acceptance criteria

- [x] Before capture, apply exact C1 pins, core settings and all eight statuses. Use the C9 baseline; introduce common C2 metadata/identity and prove C3 initialization and C4 startup.
- [x] Daily creation/reopen uses Periodic Notes and Templater once. Repeated or concurrent opens produce one note and preserve writing. Starting the vault resolves today's daily note without overwriting another day's content.
- [x] QuickAdd Task captures through TaskNotes. A supplied schedule defaults to Ready; an explicit status wins. Untimed capture can remain Inbox even before the fuller task dashboard arrives.
- [x] Render real Overdue and Today task embeds with native edit/completion actions, date/navigation and capture controls, lowercase scratch, and Created Today last. Later content sections arrive with their working features; no fake buttons or data.
- [x] New records have stable creation metadata and a creation-day link; ensuring a daily note does not recurse. Completed task files remain in place.
- [x] Repeated submission, cancellation, failed initialization, and intentional same-title tasks behave distinctly. Implement the exact C9 test scripts and verify the complete C3 plugin chain live, including non-reentrant startup initialization.
- [x] Before the history feature exists, past daily task regions show missing history; they never show current data disguised as a past snapshot.
- [x] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [x] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Before UI work, prove one fully initialized TaskNote and daily note through the pinned real plugins. Then test scheduled today/yesterday, future schedule with deadline today, Waiting today, explicit Planned, completion/cancellation, same-title intentional captures, double-submit, template failure, safe retry, reopen, and restart with one runtime instance.

Use the C9 test seam: focused `npm run test:ticket -- 01`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Open today, capture a task scheduled today, edit it, complete it, write in scratch, and reopen the day.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### 2026-09-11 — pinned bootstrap + live initialization proof (blocked on C3)

**State:** plugins/config installed and verified; no runtime or UI built; no authored vault notes.
Blocked on the confirmed C3 navigation/error-propagation mismatch before further implementation.

**Changed paths so far**

- `.obsidian/community-plugins.json` (5 pinned plugins), `.obsidian/core-plugins.json`
  (core Templates disabled, Bases/Workspaces enabled, Sync off), `.obsidian/app.json`,
  `.obsidian/appearance.json` (Minimal dark), `.obsidian/daily-notes.json`, `.obsidian/snippets/`
- `.obsidian/plugins/{tasknotes,quickadd,templater-obsidian,periodic-notes,dataview}/` from exact
  release assets (versions + sha256 in the evidence record), `.obsidian/themes/Minimal/` (9.0.2)
- vault folder skeleton (`Planning/…`, `Projects`, `Areas`, `Relationships/…`, `Journal`, `Inbox`,
  `Resources`, `Archive`, `System/…`)
- `System/Probe/enable-plugins.js`, `System/Probe/probe-periodic.js`, `System/Probe/probe-tasknotes.js`,
  `System/Templates/probe-daily.md`, `System/Templates/probe-daily-throw.md`, `System/Templates/probe-task.md`
- `.scratch/demo-vault/research/ticket-01-initialization-probe.md`, `research/probe-runs/*`,
  `research/upstream/*` (pinned source excerpts used for the probes)

**Live evidence (Obsidian 1.13.7, installer 1.12.4; Node 26.8.2)**

- Periodic Notes 0.0.17 → Templater 2.25.0, valid template: command 6 ms → `vault:create` 24 ms →
  `file-open` 46 ms → `templater:overwrite-file` 339 ms → persisted marker 411 ms. Content at first
  open was still unrendered.
- Same chain, throwing template: create 28 ms → open 53 ms; no `vault:modify`, no
  `templater:overwrite-file`; marker still absent at 15 s; file left raw with `<%` tokens. Command
  dispatch reports no error.
- TaskNotes 4.12.5 `api.tasks.create` (after `api.lifecycle.ready()`, API v1): create 8 ms → create
  returned 61 ms → Templater render 316 ms → marker 373 ms; a UUID repeat persisted the exact
  `crypto.randomUUID()` value in frontmatter `id` and rendered the marker at 366 ms. `await
  api.tasks.get(path)` then returns the task, but its native `id` field equals the file path, not the
  persistent frontmatter UUID (preserved as an adapter finding).
- Full record, fixture IDs, expected/actual, versions, cleanup state:
  [research/ticket-01-initialization-probe.md](../research/ticket-01-initialization-probe.md).

**Confirmed C3 mismatch (needs Codex decision)**

1. The native Periodic Notes current-day command opens the file before Templater initialization
  completes (open at ~50 ms, ready at ~340 ms). C3 forbids navigation before ready, but the pinned
  owner command provides no supported creation-without-open route and monkeypatching is forbidden
  (C3). Our `openPeriod` cannot prevent the native open; it can only withhold its own success until
  the persisted marker exists.
2. On template failure, the command still appears to succeed, Templater swallows the error, and the
  incomplete file is left open with unrendered tokens. C3 requires `initialization-incomplete` after
  the 15 s timeout with the original record exposed for repair and no suffixed replacement; that is
  implementable, but the silent native failure must be acknowledged in the contract/UX.
3. TaskNotes' runtime `TaskInfo.id` being path-based means persistent UUID identity must come from
  frontmatter; the shared adapter must resolve it explicitly (no assumption of equality).

**Blocked-state config left in place (no placeholder templates created)**

- Periodic Notes daily creation route disabled (`enabled: false`, `template: ""`); intended resumption
  values recorded: `folder: "Planning/Daily"`, `format: "YYYY-MM-DD"`, `enabled: true`,
  `template: "System/Templates/Daily.md"`.
- Templater `startup_templates: []`, mode `none`, device-local `trigger_on_file_creation: true`,
  `enable_startup_templates: true`.
- TaskNotes body template disabled (`bodyTemplate: ""`, `useBodyTemplate: false`); QuickAdd choices 0.
- Probe notes deleted; probe event subscriptions removed from their owning emitters; settings restored
  via `finally`.

Execution remains blocked pending Codex's C3 decision; no further implementation was started.

### C3 amendment approved — 2026-09-11

Hunter explicitly approved the narrow native-period navigation exception now applied in contracts.md. Resume the original demo-01 session. Prior probe evidence remains valid; provisional period activation is expected, but all shared success, dependency, readiness and retry gates remain mandatory. No acceptance is implied.

### Ticket 01 implementation complete — 2026-09-11 (ready for Codex review)

Implementation and live verification are complete. Execution moved to **review**; Hunter's product
review remains pending until final delivery. Full record:
[research/ticket-01-verification.md](../research/ticket-01-verification.md); raw initialization chain:
[research/ticket-01-initialization-probe.md](../research/ticket-01-initialization-probe.md).

**Implemented (owned scope)**

- `System/Runtime/`: shared workflow (`openPeriod`, `createRecord`, `changeTask`, `query`,
  `subscribe`, `sweepPastDailyRegions`, `refreshTaskViews`) with injected vault/clock/plugin
  adapters; durable copy-on-write operation journal (rejects unsupported versions/schemas, never
  publishes a failed write); C2 UUID identity and creation metadata captured once before any
  dependency work; native rename to `timestamp-shortID` task filenames before success; complete
  readiness predicate (marker kind/id, UUID, title, creation metadata, daily link, valid status,
  kind body sections, TaskNotes cache) used by every consumer; generated allowlist `.base` views;
  event-driven coalesced/serialized view refresh with disposal.
- `System/Templates/Daily.md`, `Task body.md`, `startup.md`; `System/Views/` shared capture and
  Created Today views plus generated Overdue/Today bases; `System/Scripts/demo.js`,
  `quickadd-task.js`; QuickAdd Task choice; scoped `demo-dashboards` CSS snippet.
- Test harness: `npm test` / `npm run test:ticket -- 01` / `npm run check` on Node's built-in
  runner plus TypeScript 5.9.3 checkJs; QA automation uses the shared workflow seam.

**Evidence**

- Focused 52/52, full 52/52, `npm run check` clean.
- Live: fresh boot with layout/plugin readiness and one runtime instance; daily note reused with
  unchanged content hash; every capture ends at `<timestamp>-<shortID>.md` with UUID/created_day/
  daily/origin; native Bases membership and order match the shared overdue/today query exactly;
  native rename/corruption/repair updates membership through watched events; timed-offset instant
  converts to the injected local day in both engines; Waiting/Planned status labels and both
  date labels render on task rows while native actions remain; native Add/New controls and embed
  chrome computed hidden in both reading and Live Preview; QuickAdd cancellations create nothing and
  the incomplete-retry path reuses the same operation ID and captured input; a failing task
  initialization stays out of every exposed view and is repaired/removed without duplicates;
  past daily regions show the missing-history placeholder while authored text is preserved.

**Limits in scope**: weekly route deferred to 12; recurrence/history/other captures belong to later
tickets; the temporary Fixture-prefixed records are verification data (identified in the record
above), to be cleaned through supported APIs after review; final recording content is ticket 15.

Execution is now **review**. No commits were made; Codex owns the final live review and acceptance.

### Live late-initialization retry proof — 2026-09-11

Added the acceptance-critical live retry (not stubbed): TaskNotes body template temporarily pointed at
`System/Templates/probe-task-delayed.md`, which performs a real native Templater render with a 17 s
async delay and no manual rerender. Run `late-1`:

- first shared capture → `initialization-incomplete` / `initialization-timeout` at 15 101 ms
  (record `b3af192a-58fb-428e-b9f5-aba02b32afdc`, createdPath `Planning/Tasks/2026-09-11-045434.md`);
- the original native render emitted its marker at 17 377 ms while the operation waited;
- retry with the same operation ID and input → `success`, `recovered: true`, original UUID, final path
  `Planning/Tasks/2026-09-11-045434-b3af192a.md` (the journal's intended path), duplicate count 1,
  marker present, no unrendered tokens;
- config restored in `finally` (`System/Templates/Task body.md`, `useBodyTemplate: true`), verified live.

Native Base and shared membership after the retry: Today 4 rows, Overdue 2 rows, integrity errors 0;
both engines agree at the path level. This closes the live-retry part of acceptance; actual QuickAdd
clicks, keyboard focus and compact-layout checks are handed to the final live review.

### Root UI capture and cancellation fix — 2026-09-11

Root's actual QuickAdd UI capture succeeded: `d852bb26-ea76-4e56-aa18-f72f32dd0282` at
`Planning/Tasks/2026-09-11-045559-d852bb26.md`, scheduled today (Auto → Ready) with correct `origin`
and `daily` links.

Source fix (repo only; takes effect after the next reload): real Escape at a prompt throws QuickAdd's
`UserCancelError` (name `MacroAbortError`, message `Input cancelled by user`); `quickadd-task.js` now
treats that thrown shape as a normal cancellation — no record, no "capture failed" notice — while
genuine errors keep their notice. Regressions: predicate cases for `MacroAbortError` /
`UserCancelError` / abort message, thrown cancellation at the title and status prompts with no record
and no failure notice, and a real-failure case that still reports. The live harness gained
`cancel-title-thrown` and `cancel-suggester-thrown` cases for the next run. Focused suite 56/56,
`npm run check` clean; no app mutation or fixture change was made.

### Scoped dashboard hierarchy for mobile — 2026-09-11

Root's 390 px mobile review found the top-level property panel and the inline filename title (duplicate
of the template's date heading) dominating the first screen. Source-only fix in
`.obsidian/snippets/demo-dashboards.css`: inside `.demo-daily`, `.metadata-container`,
`.frontmatter-container`, and `.inline-title` are hidden; ordinary notes and all other views are
untouched, and properties stay reachable in source mode, the Properties sidebar, and note controls.
Capture buttons already wrap cleanly at 390 px. Root's actual native keyboard completion succeeded and
the task file was retained. Takes effect on the next reload; root retains the live lease.

### Created Today compact layout — supported setting change — 2026-09-11

Root's 390 px review found TaskNotes' optional task-link overlay replacing the Created Today links
with inline task widgets that clipped date text. Codex selected the supported TaskNotes setting
`enableTaskLinkOverlay: false` (Features → Overlays → "Task link overlay"; verified against the pinned
4.12.5 settings source). Created Today remains a simple list of links per C5, native Base task actions
are untouched, and no competing renderer was added. Config file updated; takes effect on the next
reload. No app mutation was performed.

### Created Today link labels — 2026-09-11

With the TaskNotes link overlay disabled, the shared `Created Today` view renders each row with its
actual title via `dv.fileLink(row.path, false, row.title || basename)` instead of the timestamp
filename, while still using the shared initialized-record query and native links. Source-only change;
takes effect on the next reload. No app mutation.

### Final core configuration and fixture cleanup — 2026-09-11

Core reconciliation: Workspaces enabled via the supported Obsidian command
(`obsidian vault=Demo plugin:enable id=workspaces filter=core`); live and `.obsidian/core-plugins.json`
now agree. Final core state: Workspaces enabled, Bases enabled, Sync enabled (baseline preserved — no
account/sync change), core Templates disabled, core Daily Notes aligned to `Planning/Daily`
`YYYY-MM-DD` with an empty template, and Graph/Canvas/Bookmarks/Backlinks/Page Preview/Outline/File
Recovery enabled. Correction: the earlier bootstrap comment's "Sync off / Workspaces enabled" line was
superseded when the app rewrote the core file; the state above is the recorded final one.

Cleanup (run `cleanup-final-1`): all 12 owned Fixture tasks including root's UI capture
`d852bb26-ea76-4e56-aa18-f72f32dd0282` deleted through `api.tasks.delete`, and the owned synthetic
`Planning/Daily/2026-09-10.md` sweep fixture deleted through the vault API. Verified: `Planning/Tasks`
empty; shared Overdue/Today/Created Today 0 rows with zero integrity errors; native Base Today/Overdue
0 rows; generated views count 0 with maintenance `error: null`; today's daily note preserved
byte-for-byte (hash and length unchanged) with scratch and marker intact. Raw result in
`research/probe-runs/cleanup-final.json`.

### Codex acceptance — 2026-09-11

Accepted after final source/contract review and actual UI, keyboard, native completion, scratch/navigation and compact-layout checks. See [acceptance](../reviews/01-acceptance.md). Final focused/full suites: 56/56; type check clean. All owned fixtures cleaned; today daily retained. Hunter final product review pending.

### C7 Daily entry follow-up — 2026-09-11

Integrated configuration review found no Daily QuickAdd choice, although Daily is one of C7's eleven content types. Previously verified daily/task/runtime behavior remains evidenced above; ticket execution is reopened to review for this missing entry. Original Pi demo-01 (wC:p2, same session) owns only the Daily QuickAdd macro/script and its checks in isolated worktree `.scratch/demo-vault/worktrees/01-followup`, branch demo-ticket-01-followup from3a95fd9. No main/app lease; Pi07 holds the live lease. Preserve native Periodic Notes ownership and shared readiness/retry; no new template or creator. Codex will integrate and verify the actual choice before restoring acceptance.

### Daily entry follow-up accepted — 2026-09-11

Source b70f104, independent282/282 integrated tests/checkJs, actual keyboard command registration/invocation and unchanged daily identity/body. See [follow-up acceptance](../reviews/01-daily-entry-acceptance.md). Hunter final review pending.
