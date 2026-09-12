# 15 — Resume the vault in a recording workspace

**What to build:** A saved desktop recording layout opens the current daily page with useful navigation, and the finished vault passes a full fictional workflow walkthrough.

**Blocked by:** [04 — Preserve observed daily task history](04-daily-history.md), [08 — Turn meetings into linked follow-ups](08-meetings.md), [09 — Survey projects with cards, table, and board](09-project-dashboard.md), [13 — Complete a guided weekly review](13-weekly-review.md), [14 — Archive reference and relationship records explicitly](14-archive.md)

**Status:** ready-for-agent

**Execution:** accepted

**Source:** [Published spec](../spec.md). Required [implementation contracts](../contracts.md): C1 C2 C3 C4 C5 C6 C7 C8 C9.

## Before starting

Read this ticket and its named contracts. Codex supplies a fresh verified Pi session and upstream completion evidence. Each blocker must have Execution: accepted; a routing label is not completion. Verify the required records/operations are present. On a missing capability, incompatible schema, failed initialization proof, or undefined behavior, report the exact mismatch to Codex. Do not substitute a new plugin, creator, schema, or UX rule.

## Ownership

Recording Workspace/Bookmarks; combined archive/history/full-area verification; integrated workflow and final evidence/entry-point updates.

You are not alone in the workspace. Preserve others' edits and change only the modules/configuration/templates/views needed for this owned scope. Codex owns architectural changes and review.

## Explicitly deferred

Reuse 01 startup/creation. Basic usability and plugin proof are already required on every earlier slice.

## Acceptance criteria

- [ ] Save a usable recording Workspace and Bookmarks for the main entry pages. Restoring/reopening resolves today's daily note without modifying old writing or replaying content templates.
- [ ] Confirm agreed core tools, including Bases, Graph, Canvas, Workspaces, Backlinks, Page Preview, Outline, and File Recovery, are available alongside the five community plugins.
- [ ] Verify the combined archive/history/full-area scenario, then run a realistic day-to-week scenario spanning task capture, recurrence, frozen observations, journal writing, client project/meeting follow-ups, reused resources, weekly review, and explicit archive.
- [ ] Verify compact layouts and keyboard paths across the finished flows, plus compatible light-mode colors. Earlier tickets already require their own usable layouts and live checks; this is the integrated acceptance pass.
- [ ] Update agent entry points to actual pages, record plugin versions and actual verification evidence, and document known limitations without claiming unobserved history or unsupported mobile behavior.
- [ ] Preserve a restorable delivered state. Hunter reviews the real vault and recording layout before it is marked accepted.
- [ ] Follow C2 identity/metadata, C3 initialization/recovery, and C7 existing-note upgrades wherever this slice introduces or changes a record/view.
- [ ] Keyboard/focus, compact-layout, empty/error and ordinary-editing checks pass; labels are functional with no explanatory subtitles.

## Concrete verification

Restore the layout on a later day without replaying templates or mistaking yesterday for today. Archive an entity linked from frozen history and a full area dashboard, retaining frozen values and current source links. Run a complete fictional day/week plus keyboard/compact/light-color checks.

Use the C9 test seam: focused `npm run test:ticket -- 15`, `npm run check`, then `npm test` once at the end. 01 creates these commands before claiming verification. Also check the actual plugin chain/rendered behavior in Obsidian. Record fixture IDs, expected/actual results, and versions; mocks are not app proof.

## Hunter walkthrough

Reopen the vault, restore the layout, then complete a short fictional workday and weekly review.

## Completion evidence

Append changed paths, focused/full check results, live Obsidian evidence, limitations, Codex review and Hunter's review under Comments. Execution advances not-started → implementing → review → accepted, or blocked with its reason. Codex marks accepted after its review and required checks. Hunter review is pending until final delivery under his 2026-09-11 authorization. The worker stops after this ticket; Codex dispatches the next fresh session.

## Comments

- Revision 2 incorporates the authorized gap-analysis corrections. No implementation has run.

### Dispatch

Fresh demo-15 in wC:pH, session01a092b8-2907-76f8-ae64-08ee0624f579, baseline7bcc45d; verified opencode-go/deepseek-flash. Source-only worktree15, root owns app/cleanup/UI. All blockers accepted.

- Revision 3 (source ready, root review pending). Root's source review superseded the
  first retarget approach: selecting a stale dated Daily leaf among all open tabs could
  replace a deliberately opened historical note, and a startup-only opener cannot cover
  `Workspaces.loadWorkspace` in an already-running app. The delivered slice therefore
  uses one explicit stable entry, owned by this ticket, that invokes the existing shared
  current-period resolver. No shared runtime, template, or view file was modified.

## Comments

### Correction after root review of 6c8a40e (Pi15)

- Bookmark duplication removed: the applier aliased `bookmarksPlugin.items` and pushed again after
  the native `addItem` had already pushed. It now reads the plugin's own list at each step and
  inserts nothing itself. `test/15-workspace.test.js` now drives the applier against a plugin
  double whose `addItem` mutates its own list, where the previous code produced 14 items.
- The saved workspace's Daily pane is no longer captured from the live layout, because the entry
  navigates as soon as it renders. After `saveWorkspace(name)`, the applier rewrites the state of
  the single saved pane whose file is the shared runtime's current-day daily path to `Today.md`
  with `mode: preview`, persists it with the plugin's own `saveData()`, and leaves every other pane
  and container as arranged. No candidate, several candidates, or a historical dated pane is
  reported as a warning and never changed.
- The embedded-`Today` render branch makes no runtime call at all (it reports the day only), so it
  can never create or navigate.
- A missing or unusable runtime renders a concise `Today's note is unavailable.` line instead of an
  empty block.

- A saved pane is a page pane only when its leaf state is a markdown view. Backlinks,
  outgoing links, and outline sidebars carry the same `file` in their own state, so counting them
  made a layout with one Daily pane and three bound sidebars look like four candidates. Only
  markdown panes are collected, retargeted, or reported now; auxiliary views keep their view type
  and binding. `test/15-workspace.test.js` covers that arrangement directly (the previous code
  reported four candidates and changed nothing).

Re-verified after the corrections: `npm run test:ticket -- 15` 65/65, `npm run check` clean,
`npm test` 546/546. The worktree's gitignored `node_modules` symlink target
(`<development-folder>/node_modules`) was empty when this work resumed, so the shared
install was repopulated locally from the sibling worktree 04 to run the checks; no committed source
file changed for that.

### Source deliverable (Pi15, baseline 7bcc45d + source work)

Changed paths:
- `Today.md` — stable Daily entry page (system entry, no record identity, no properties).
- `System/Views/Today Nav.md` — dataviewjs partial that loads the shared view.
- `System/Views/today-nav.js` — resolves the current day through `runtime.openPeriod("daily", day, …)`
  and opens the resolved note in the entry's **own** leaf. Active leaf: the shared resolver
  performs the open/creation navigation. Background render: in-place `leaf.openFile` only.
  Missing current day in a background render: waits instead of running the native creator,
  because that command navigates whichever leaf is active. Embed on another page: reports the
  day and never moves that page's record. Failure: reports the state and navigates nothing.
- `System/Workspace/recording-layout.json` — named workspace `Recording`, entry `Today.md`, and
  the bookmark set Daily, Tasks, Projects, Resources, Clients, Weekly Review, Archive. No dated
  path is stored anywhere in the definition.
- `System/Probe/live-recording-layout.js` — bounded, idempotent lease applier: reads the
  definition, adds only missing bookmarks through the core Bookmarks plugin (`addItem`), saves
  the current desktop layout through the core Workspaces plugin (`saveWorkspace`), and reports
  warnings (a missing entry page, a saved layout without `Today.md`, a saved layout containing a
  dated `Planning/Daily/<date>.md` leaf). It never deletes, moves, writes, opens, or creates.
- `System/Probe/live-workspace-state.js` — read-only proof reader: app version surface, core tool
  and community plugin availability/versions, open leaf paths, saved workspace names, bookmark
  items, current Daily digest, last runtime log entries.
- `test/15-workspace.test.js`, `test/15-integration.test.js` — focused tests (names prefixed `[15]`).

### Checks (this worktree, source only)

- `npm run test:ticket -- 15` — 60/60 pass (9 `[15]` cases plus the suite files the pattern selects).
- `npm run check` (checkJs, TypeScript 5.9.3) — clean, no output.
- `npm test` (full suite, run once) — 541/541 pass, 0 fail.

Source-level behaviour proven with an injected clock (no computer clock change):
- Active entry leaf on a later day: resolves today's note, the saved yesterday note is
  byte-identical, its templates are never re-run (`openDaily` dispatch count 0 for an existing
  note), and no journal operation is created for the stale path.
- Missing current day: created exactly once through Periodic Notes, then shown in the entry leaf.
- Historical Daily opened directly (or the entry embedded elsewhere): nothing is opened or
  retargeted, the historical note keeps its leaf and bytes.
- Frozen history: after explicit Project and Resource archive, frozen rows are unchanged,
  project/area identity still resolves for outstanding alerts, the area dashboard drops only the
  archived open project, and the archive browser lists both moved records.
- Day-to-week flow: capture with client/project/meeting links, one-off completion, two distinct
  recurring occurrences (complete and skip), off-page observation with a row that leaves the
  working list, Inbox note filed with its project, journal capture, weekly writing plus per-week
  review progress, and a rollover freeze whose rows stay final.

### Limitations (to verify or accept, not claimed as passing)

- Weekly periods keep their dated filename; the saved layout must not use a dated Weekly leaf as
  its working pane. Only Daily has a stable entry.
- The saved layout resolves the current day only when the recording workspace opens the
  `Today.md` entry (bookmark or saved pane). A layout that deliberately saves a dated Daily path
  keeps opening that historical note by design.
- Creating a missing current day always runs the designated Periodic Notes command, which
  navigates the active leaf; the entry therefore waits in a background render.
- Mobile, light-mode and compact-layout behaviour are unchanged by this slice and remain root's
  final live review items.
- Bookmark/layout state is applied by root under the exclusive lease; this session touched no
  live vault, record, or app state.

### Bounded native verification plan (root, under the lease)

Command shape for each step: `timeout 15 obsidian vault=Demo eval code="$(cat <probe>)"`, then read
the probe slot (`window.__t15State[runId]` / `window.__t15[runId]`); a slot is evidence only when
its status is `settled`.

1. Read-only baseline: run `System/Probe/live-workspace-state.js`. Confirm Obsidian ≥1.13.0, the
   agreed core tools enabled (Bases, Graph, Canvas, Workspaces, Bookmarks, Backlinks, Page Preview,
   Outline, File Recovery), and the five pinned community versions (Tasknotes 4.12.5, QuickAdd
   2.25.0, Templater 2.25.0, Periodic Notes 0.0.17, Dataview 0.5.68). Record `openPaths`,
   `workspaces`, `bookmarks`, and `dailyDigest`.
2. Arrange the panes natively with exactly one pane showing the **current day's** dated Daily note
   (today's note, the pane that plays the Daily role) plus the other entry pages, then run
   `System/Probe/live-recording-layout.js` once: expect seven bookmark rows (`added`),
   `bookmarkItemCount` 7, `warningCount` 0, and `workspace.dailyPane` equal to
   `{from: "Planning/Daily/<today>.md", to: "Today.md", mode: "preview"}` with every other saved
   pane retained. A second run must report `present` for every bookmark with `bookmarkItemCount`
   still 7. The applier rewrites only that one saved pane's `file`/`mode` and persists it with the
   plugin's own `saveData`; a historical dated pane, no candidate, or several candidates is
   reported and left unchanged.
3. Restore after startup: run `Workspaces.loadWorkspace("Recording")` through the plugin instance
   in the already-running app, wait for settle, then re-run the state probe. Expect the resolved
   today entry to be the current dated note in that pane, no duplicate dated tabs, and the prior
   day's note digest unchanged.
4. Bookmarks: click each of the seven bookmarks. Daily lands on the current dated note; the other
   six land on their entry pages. Then edit a daily note normally, confirm the writing persists and
   that merely opening the entry produced no template re-render (compare digests and the runtime
   log `today-entry-resolved` / `opener-done` entries).
5. Compact/light-mode and keyboard checks on the entry and renamed pages stay with root's final UI
   pass, per the 2026-09-11 authorization.


### Final Codex acceptance

Accepted after source review, native verification and the final external 565-test/checkJs pass. See ../reviews/15-acceptance.md. Hunter recorded final product review remains pending. Development records now live outside the human vault.
