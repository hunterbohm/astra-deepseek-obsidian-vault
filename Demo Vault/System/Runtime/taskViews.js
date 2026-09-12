"use strict";

/**
 * Tasks dashboard composition (contracts C5/C7).
 *
 * One native TaskNotes Base file per working list keeps task rows and their
 * edit/status/date/completion controls native. The dashboard page holds one
 * generated embed region; the shared control view selects a tab by replacing
 * only that marked region, so the selected view is remembered in the page
 * while context filters reset on open.
 *
 * The Today tab shows the daily Overdue and Today native sections together
 * (there is no separate Overdue tab); selecting either daily Base maps back to
 * that tab. This module is pure: no vault access. The workflow owns
 * reading/writing the dashboard page.
 */

const TASKS_PAGE_PATH = "Tasks.md";
const REGION_START = "<!-- demo:tasks-view:start -->";
const REGION_END = "<!-- demo:tasks-view:end -->";
const REGION_PATTERN =
  /<!-- demo:tasks-view:start -->[\s\S]*?<!-- demo:tasks-view:end -->/;
const UNAVAILABLE_MESSAGE = "Task views are unavailable.";
const EMPTY_ARCHIVED_MESSAGE = "No archived work is selected.";

// Approved C3/C7 recurring-row exception: the ordered list is rendered by the
// shared task-list view from the shared query, and the persisted selection is
// the same base-path set as before, carried in a marker the parser reads.
const TASK_LIST_VIEW = "System/Views/task-list.js";
const TASK_LIST_VIEW_REFERENCE = "System/Views/task-list";
const TASKS_STATE_PREFIX = "<!-- demo:tasks-view-state:";
const TASKS_STATE_PATTERN = /<!-- demo:tasks-view-state:([\s\S]*?) -->/;

/** @returns {string} the shared list block for the Tasks dashboard */
function tasksListBlock() {
  return [
    "```dataviewjs",
    'await dv.view("System/Views/task-list", { surface: "tasks" });',
    "```",
  ].join("\n");
}

/** @returns {string} the shared list block for a record page's Tasks tab */
function recordTasksListBlock() {
  return [
    "```dataviewjs",
    'await dv.view("System/Views/task-list", { surface: "record" });',
    "```",
  ].join("\n");
}

const DAILY_TASKS_REGION_START = "<!-- demo:daily-tasks:start -->";
const DAILY_TASKS_REGION_END = "<!-- demo:daily-tasks:end -->";
const DAILY_LEGACY_EMBEDS = [
  "![[System/Views/Daily Overdue.base]]",
  "![[System/Views/Daily Today.base]]",
];
// The exact legacy generated region shape (blank-line tolerant): only this is
// replaced. Any extra authored line, missing heading, or duplicate marker is
// an unrecognized structure, never permission to regenerate.
const LEGACY_DAILY_REGION_LINES = [
  DAILY_TASKS_REGION_START,
  "## Overdue",
  DAILY_LEGACY_EMBEDS[0],
  "## Today",
  DAILY_LEGACY_EMBEDS[1],
  DAILY_TASKS_REGION_END,
];

/**
 * @param {string} region
 * @returns {boolean} true when the region is exactly the recognized legacy shape
 */
function isLegacyDailyTasksRegion(region) {
  const lines = String(region)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    lines.length === LEGACY_DAILY_REGION_LINES.length &&
    lines.every((line, index) => line === LEGACY_DAILY_REGION_LINES[index])
  );
}

/** @param {string} region */
function containsLegacyDailyTasksEmbeds(region) {
  return DAILY_LEGACY_EMBEDS.some((embed) => String(region).includes(embed));
}

/** @param {string} content */
function hasSharedTaskListBlock(content) {
  return String(content).includes(TASK_LIST_VIEW_REFERENCE);
}

/** @returns {string} the shared daily task region (Overdue and Today) */
function dailyTasksRegion() {
  return [
    DAILY_TASKS_REGION_START,
    "",
    "## Overdue",
    "",
    "```dataviewjs",
    'await dv.view("System/Views/task-list", { surface: "daily", section: "overdue" });',
    "```",
    "",
    "## Today",
    "",
    "```dataviewjs",
    'await dv.view("System/Views/task-list", { surface: "daily", section: "today" });',
    "```",
    "",
    DAILY_TASKS_REGION_END,
  ].join("\n");
}

/** @param {string} content */
function hasTasksStateMarker(content) {
  return TASKS_STATE_PATTERN.test(String(content));
}

const DAILY_OVERDUE_BASE = "System/Views/Daily Overdue.base";
const DAILY_TODAY_BASE = "System/Views/Daily Today.base";
const DAILY_BASE_PATHS = Object.freeze([DAILY_OVERDUE_BASE, DAILY_TODAY_BASE]);

/** Eight dashboard tabs. */
const TASK_TABS = Object.freeze([
  { id: "today", label: "Today", selector: "today", basePath: DAILY_TODAY_BASE },
  {
    id: "next-actions",
    label: "Next Actions",
    selector: "next-actions",
    basePath: "System/Views/Tasks Next Actions.base",
  },
  { id: "inbox", label: "Inbox", selector: "inbox", basePath: "System/Views/Tasks Inbox.base" },
  {
    id: "upcoming",
    label: "Upcoming",
    selector: "upcoming",
    basePath: "System/Views/Tasks Upcoming.base",
  },
  {
    id: "waiting",
    label: "Waiting",
    selector: "waiting",
    basePath: "System/Views/Tasks Waiting.base",
  },
  {
    id: "someday",
    label: "Someday/Maybe",
    selector: "someday",
    basePath: "System/Views/Tasks Someday.base",
  },
  { id: "all", label: "All Tasks", selector: "all", basePath: "System/Views/Tasks All.base" },
  {
    id: "archived",
    label: "Archived",
    selector: "archived",
    basePath: "System/Views/Tasks Archived.base",
  },
]);

/** Separate Completed/Cancelled filters inside the Archived tab. */
const ARCHIVED_FILTERS = Object.freeze([
  {
    id: "completed",
    label: "Completed",
    status: "completed",
    basePath: "System/Views/Tasks Completed.base",
  },
  {
    id: "cancelled",
    label: "Cancelled",
    status: "cancelled",
    basePath: "System/Views/Tasks Cancelled.base",
  },
]);

/**
 * Native Base files generated from the shared selectors. The "archived" entry
 * is the union of the two archived sub-lists.
 */
const TASK_VIEW_FILES = Object.freeze([
  {
    id: "next-actions",
    path: "System/Views/Tasks Next Actions.base",
    name: "Next Actions",
  },
  { id: "inbox", path: "System/Views/Tasks Inbox.base", name: "Inbox" },
  { id: "upcoming", path: "System/Views/Tasks Upcoming.base", name: "Upcoming" },
  { id: "waiting", path: "System/Views/Tasks Waiting.base", name: "Waiting" },
  { id: "someday", path: "System/Views/Tasks Someday.base", name: "Someday/Maybe" },
  { id: "all", path: "System/Views/Tasks All.base", name: "All Tasks" },
  { id: "archived", path: "System/Views/Tasks Archived.base", name: "Archived" },
  { id: "completed", path: "System/Views/Tasks Completed.base", name: "Completed" },
  { id: "cancelled", path: "System/Views/Tasks Cancelled.base", name: "Cancelled" },
]);

const KNOWN_BASE_PATHS = Object.freeze(
  DAILY_BASE_PATHS.concat(
    TASK_TABS.map((tab) => tab.basePath),
    ARCHIVED_FILTERS.map((filter) => filter.basePath)
  )
);

/** Dashboard-scoped generated views (filters and record pages). */
const DASHBOARDS_ROOT = "System/Views/Dashboards";
const TASKS_DASHBOARD_ID = "tasks";
const RECORD_TASK_VIEW_ID = "tasks";
const TODAY_OVERDUE_VIEW_ID = "today-overdue";
const TODAY_TODAY_VIEW_ID = "today-today";
const RECORD_REGION_START = "<!-- demo:record-view:start -->";
const RECORD_REGION_END = "<!-- demo:record-view:end -->";
const RECORD_REGION_PATTERN =
  /<!-- demo:record-view:start -->[\s\S]*?<!-- demo:record-view:end -->/;
// A tab-marked region represents a tab whose content is rendered by the
// shared container view (the area Overview). Areas are the only record type
// with such a tab, so an unmarked empty region keeps meaning the client
// Projects tab.
const RECORD_TAB_PATTERN = /<!-- demo:record-tab:([a-z-]+) -->/;
const RECORD_OVERVIEW_TAB = "overview";
const RECORD_OVERVIEW_MARKER = "<!-- demo:record-tab:overview -->";
const RECORD_NOTES_VIEW = "System/Views/Record Notes.md";
const RECORD_RESOURCES_VIEW = "System/Views/Record Resources.md";
const RECORD_MEETINGS_VIEW = "System/Views/Record Meetings.md";
const RECORD_UNAVAILABLE_MESSAGE = "Record views are unavailable.";

const TASKS_DASHBOARD_VIEW_IDS = Object.freeze(
  TASK_VIEW_FILES.map((definition) => definition.id).concat([
    TODAY_OVERDUE_VIEW_ID,
    TODAY_TODAY_VIEW_ID,
  ])
);

/** @param {string} dashboardId */
function dashboardDir(dashboardId) {
  return DASHBOARDS_ROOT + "/" + String(dashboardId);
}

/** @param {string} dashboardId @param {string} viewId */
function dashboardViewPath(dashboardId, viewId) {
  return dashboardDir(dashboardId) + "/" + String(viewId) + ".base";
}

/** @param {string} recordId */
function recordTaskViewPath(recordId) {
  return dashboardViewPath(recordId, RECORD_TASK_VIEW_ID);
}

/**
 * Parse a dashboard-scoped Base path into its dashboard id and view id.
 * @param {unknown} basePath
 * @returns {{ dashboardId: string, viewId: string } | null}
 */
function parseDashboardBasePath(basePath) {
  const path = String(basePath);
  const prefix = DASHBOARDS_ROOT + "/";
  if (!path.startsWith(prefix) || !path.endsWith(".base")) return null;
  const rest = path.slice(prefix.length, -5);
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) return null;
  const dashboardId = rest.slice(0, slash);
  const viewId = rest.slice(slash + 1);
  if (!/^[A-Za-z0-9-]+$/.test(dashboardId)) return null;
  if (!/^[a-z-]+$/.test(viewId)) return null;
  return { dashboardId, viewId };
}

/**
 * @param {unknown} basePath
 * @returns {boolean} true for the generated tasks-dashboard and record views
 */
function isDashboardBasePath(basePath) {
  const parsed = parseDashboardBasePath(basePath);
  if (!parsed) return false;
  if (parsed.dashboardId === TASKS_DASHBOARD_ID) {
    return TASKS_DASHBOARD_VIEW_IDS.includes(parsed.viewId);
  }
  return parsed.viewId === RECORD_TASK_VIEW_ID;
}

/** @param {string} basePath */
function isKnownBasePath(basePath) {
  return KNOWN_BASE_PATHS.includes(String(basePath)) || isDashboardBasePath(basePath);
}

/**
 * @param {string} tabId
 * @returns {{ bases: string[] } | null}
 */
function tabSelection(tabId) {
  const tab = TASK_TABS.find((entry) => entry.id === tabId);
  if (!tab) return null;
  if (tab.id === "today") return { bases: DAILY_BASE_PATHS.slice() };
  return { bases: [tab.basePath] };
}

/**
 * Page-scoped selection for the tasks dashboard: the generated Base lives
 * under the dashboard directory so context filters can alter its allowlist
 * without changing the daily notes' shared Overdue/Today views.
 * @param {string} tabId
 * @returns {{ bases: string[] } | null}
 */
function dashboardTabSelection(tabId) {
  const tab = TASK_TABS.find((entry) => entry.id === tabId);
  if (!tab) return null;
  if (tab.id === "today") {
    return {
      bases: [
        dashboardViewPath(TASKS_DASHBOARD_ID, TODAY_OVERDUE_VIEW_ID),
        dashboardViewPath(TASKS_DASHBOARD_ID, TODAY_TODAY_VIEW_ID),
      ],
    };
  }
  return { bases: [dashboardViewPath(TASKS_DASHBOARD_ID, tab.id)] };
}

/**
 * Archived sub-filter selection. Both statuses use the combined Base; one
 * status uses its own Base; none renders the empty state.
 * @param {unknown} activeFilterIds
 */
function archivedSelection(activeFilterIds) {
  const requested = Array.isArray(activeFilterIds) ? activeFilterIds.map(String) : [];
  const active = ARCHIVED_FILTERS.filter((filter) => requested.includes(filter.id));
  if (active.length === ARCHIVED_FILTERS.length) {
    return { bases: [TASK_TABS.find((tab) => tab.id === "archived").basePath] };
  }
  if (active.length === 1) return { bases: [active[0].basePath] };
  return { empty: true };
}

/** @param {string} filterId @param {string[]} activeFilterIds */
function toggleArchivedFilter(filterId, activeFilterIds) {
  const requested = Array.isArray(activeFilterIds) ? activeFilterIds.map(String) : [];
  const next = requested.includes(filterId)
    ? requested.filter((entry) => entry !== filterId)
    : requested.concat(filterId);
  return ARCHIVED_FILTERS.map((filter) => filter.id).filter((id) => next.includes(id));
}

/**
 * Page-scoped archived selection for the tasks dashboard, mirroring
 * archivedSelection with generated Base paths.
 * @param {unknown} activeFilterIds
 */
function dashboardArchivedSelection(activeFilterIds) {
  const requested = Array.isArray(activeFilterIds) ? activeFilterIds.map(String) : [];
  const active = ARCHIVED_FILTERS.filter((filter) => requested.includes(filter.id));
  if (active.length === ARCHIVED_FILTERS.length) {
    return { bases: [dashboardViewPath(TASKS_DASHBOARD_ID, "archived")] };
  }
  if (active.length === 1) {
    return { bases: [dashboardViewPath(TASKS_DASHBOARD_ID, active[0].id)] };
  }
  return { empty: true };
}

/**
 * @typedef {{ bases: string[] } | { empty: boolean }} TaskViewSelection
 */

/**
 * Accepts the region selection shape only: `{ bases: [...] }` or
 * `{ empty: true }`. Every referenced Base must be a known generated file.
 * @param {unknown} selection
 * @returns {{ ok: boolean, reason?: string, selection?: TaskViewSelection }}
 */
function validateSelection(selection) {
  if (!selection || typeof selection !== "object") return { ok: false, reason: "invalid-selection" };
  const candidate = /** @type {{ bases?: unknown, empty?: unknown }} */ (selection);
  if (candidate.empty === true) return { ok: true, selection: { empty: true } };
  const bases = Array.isArray(candidate.bases)
    ? candidate.bases.map(String)
    : typeof candidate.bases === "string"
      ? [candidate.bases]
      : null;
  if (!bases || bases.length === 0) return { ok: false, reason: "invalid-selection" };
  if (!bases.every((basePath) => isKnownBasePath(basePath))) {
    return { ok: false, reason: "unknown-base" };
  }
  return { ok: true, selection: { bases } };
}

/** @param {{ bases?: string[], empty?: boolean } | null} selection */
function renderRegion(selection) {
  const lines = [REGION_START];
  if (selection && selection.empty !== true && Array.isArray(selection.bases) && selection.bases.length > 0) {
    lines.push(TASKS_STATE_PREFIX + JSON.stringify({ bases: selection.bases }) + " -->");
    lines.push(tasksListBlock());
  } else {
    lines.push(EMPTY_ARCHIVED_MESSAGE);
  }
  lines.push(REGION_END);
  return lines.join("\n");
}

/**
 * Replace only the marked embed region. Missing regions are a conflict, not a
 * reason to regenerate the page.
 * @param {string} content
 * @param {unknown} selection
 */
function replaceRegion(content, selection) {
  const validated = validateSelection(selection);
  if (!validated.ok) return { ok: false, reason: validated.reason || "invalid-selection" };
  if (!REGION_PATTERN.test(content)) return { ok: false, reason: "missing-region" };
  const normalized = validated.selection || { empty: true };
  return {
    ok: true,
    content: content.replace(REGION_PATTERN, renderRegion(normalized)),
    selection: normalized,
  };
}

/** @param {string} region content of the marked region */
function regionBasePaths(region) {
  /** @type {string[]} */
  const paths = [];
  const pattern = /!\[\[([^\]]+)\]\]/g;
  let match = pattern.exec(region);
  while (match) {
    paths.push(match[1].split("|")[0].trim());
    match = pattern.exec(region);
  }
  return paths;
}

/**
 * @param {string} content dashboard page content
 * @returns {{ state: "success", selection: { bases: string[] } | { empty: boolean }, activeTab: string, tabs: Array<Record<string, any>>, activeTabLabel: string, archived: { filters: Array<Record<string, any>>, activeFilterIds: string[], resetAvailable: boolean }, archivedBasePath: string } | { state: "conflict", error: { code: string, message: string } }}
 */
function dashboardState(content) {
  const match = String(content).match(REGION_PATTERN);
  if (!match) {
    return {
      state: "conflict",
      error: { code: "missing-region", message: UNAVAILABLE_MESSAGE },
    };
  }
  // Current regions persist their base-path selection in a JSON marker;
  // legacy regions embedded the Base files directly and are still parsed.
  const stateMarker = match[0].match(TASKS_STATE_PATTERN);
  /** @type {string[]} */
  let bases;
  if (stateMarker) {
    try {
      const parsed = JSON.parse(stateMarker[1]);
      if (!parsed || !Array.isArray(parsed.bases)) throw new Error("invalid-state");
      bases = parsed.bases.map(String);
    } catch (error) {
      return {
        state: "conflict",
        error: { code: "invalid-state", message: UNAVAILABLE_MESSAGE },
      };
    }
  } else {
    bases = regionBasePaths(match[0]);
  }
  const empty = bases.length === 0;

  /**
   * Map one embedded Base to its view id: the daily pair and the generated
   * dashboard variants resolve to the same tabs as the shared names.
   * @param {string} basePath
   * @returns {string | null}
   */
  function viewIdFor(basePath) {
    if (DAILY_BASE_PATHS.includes(basePath)) return "today";
    const parsed = parseDashboardBasePath(basePath);
    if (parsed && parsed.dashboardId === TASKS_DASHBOARD_ID) {
      if (parsed.viewId === TODAY_OVERDUE_VIEW_ID || parsed.viewId === TODAY_TODAY_VIEW_ID) {
        return "today";
      }
      return parsed.viewId;
    }
    const tab = TASK_TABS.find((candidate) => candidate.basePath === basePath);
    if (tab) return tab.id;
    const filter = ARCHIVED_FILTERS.find((candidate) => candidate.basePath === basePath);
    if (filter) return filter.id;
    return null;
  }

  /** @type {{ bases: string[] } | { empty: boolean }} */
  let selection;
  let activeTab = "";
  /** @type {string[]} */
  let activeFilterIds = [];
  if (empty) {
    selection = { empty: true };
    activeTab = "archived";
  } else {
    const viewIds = bases.map(viewIdFor);
    if (viewIds.some((id) => id === null || id === "tasks")) {
      return {
        state: "conflict",
        error: { code: "unknown-base", message: UNAVAILABLE_MESSAGE },
      };
    }
    const unique = Array.from(new Set(viewIds));
    if (unique.length === 1 && unique[0] === "today") {
      selection = {
        bases: bases.every((path) => DAILY_BASE_PATHS.includes(path))
          ? DAILY_BASE_PATHS.slice()
          : bases.slice(),
      };
      activeTab = "today";
    } else if (unique.length === 1 && unique[0] === "archived") {
      selection = { bases };
      activeTab = "archived";
      activeFilterIds = ARCHIVED_FILTERS.map((filter) => filter.id);
    } else if (unique.every((id) => id === "completed" || id === "cancelled")) {
      selection = { bases };
      activeTab = "archived";
      activeFilterIds = unique.slice();
    } else if (unique.length === 1) {
      const tab = TASK_TABS.find((candidate) => candidate.id === unique[0]);
      if (!tab) {
        return {
          state: "conflict",
          error: { code: "unknown-base", message: UNAVAILABLE_MESSAGE },
        };
      }
      selection = { bases };
      activeTab = tab.id;
    } else {
      return {
        state: "conflict",
        error: { code: "unknown-base", message: UNAVAILABLE_MESSAGE },
      };
    }
  }

  const archivedTab = /** @type {any} */ (TASK_TABS.find((tab) => tab.id === "archived"));
  const activeTabEntry =
    TASK_TABS.find((tab) => tab.id === activeTab) || archivedTab;

  return {
    state: "success",
    selection,
    activeTab: activeTabEntry.id,
    activeTabLabel: activeTabEntry.label,
    archivedBasePath: archivedTab.basePath,
    tabs: TASK_TABS.map((tab) =>
      Object.assign({}, tab, { active: tab.id === activeTabEntry.id })
    ),
    archived: {
      filters: ARCHIVED_FILTERS.map((filter) =>
        Object.assign({}, filter, { active: activeFilterIds.includes(filter.id) })
      ),
      activeFilterIds,
      resetAvailable:
        activeTabEntry.id === "archived" && activeFilterIds.length !== ARCHIVED_FILTERS.length,
    },
  };
}

/**
 * Record-page region: one static embed for the active tab. The region is the
 * only generated part of a project/area/client body; authored text is
 * preserved and an unknown structure is a conflict, not a rewrite. The client
 * Projects tab renders its list through the shared view (no native embed), so
 * an allowed empty region represents that tab.
 * @param {{ recordId: string, tab: string }} input
 * @returns {string}
 */
function renderRecordRegion(input) {
  if (input.tab === RECORD_OVERVIEW_TAB) {
    return [RECORD_REGION_START, RECORD_OVERVIEW_MARKER, RECORD_REGION_END].join("\n");
  }
  if (input.tab === "projects") return [RECORD_REGION_START, RECORD_REGION_END].join("\n");
  const lines = [RECORD_REGION_START];
  if (input.tab === "notes") {
    lines.push("![[" + RECORD_NOTES_VIEW + "]]");
  } else if (input.tab === "resources") {
    lines.push("![[" + RECORD_RESOURCES_VIEW + "]]");
  } else if (input.tab === "meetings") {
    lines.push("![[" + RECORD_MEETINGS_VIEW + "]]");
  } else {
    // Approved C3/C7 exception: the record's Tasks tab is the shared ordered
    // list, not the native Base whose card action date is the view day.
    lines.push("<!-- demo:record-tab:tasks -->");
    lines.push(recordTasksListBlock());
  }
  lines.push(RECORD_REGION_END);
  return lines.join("\n");
}

/**
 * @param {string} content
 * @param {string} recordId
 * @param {string[]} allowedTabs
 */
function recordDashboardState(content, recordId, allowedTabs) {
  const match = String(content).match(RECORD_REGION_PATTERN);
  if (!match) {
    return {
      state: "conflict",
      error: { code: "missing-record-region", message: RECORD_UNAVAILABLE_MESSAGE },
    };
  }
  const embeds = regionBasePaths(match[0]);
  const tasksPath = recordTaskViewPath(recordId);
  // A tab marker names a container-rendered tab directly; it may not be mixed
  // with an embed and must be one of the record's own tabs.
  const tabMarker = match[0].match(RECORD_TAB_PATTERN);
  if (tabMarker) {
    if (embeds.length > 0 || !allowedTabs.includes(tabMarker[1])) {
      return {
        state: "conflict",
        error: { code: "unknown-record-embed", message: RECORD_UNAVAILABLE_MESSAGE },
      };
    }
    const markerCount = (match[0].match(new RegExp(RECORD_TAB_PATTERN.source, "g")) || [])
      .length;
    if (markerCount !== 1) {
      return {
        state: "conflict",
        error: { code: "unknown-record-embed", message: RECORD_UNAVAILABLE_MESSAGE },
      };
    }
    if (tabMarker[1] === "tasks") {
      // The shared Tasks tab is the marker plus its complete generated list
      // block. A marker alone (the list deleted or edited) is not a working
      // task list and must not be reported as one.
      const canonical = renderRecordRegion({ recordId, tab: "tasks" });
      if (String(match[0]).trim() !== canonical.trim()) {
        return {
          state: "conflict",
          error: { code: "unknown-record-embed", message: RECORD_UNAVAILABLE_MESSAGE },
        };
      }
    }
    return { state: "success", activeTab: tabMarker[1], embed: match[0] };
  }
  /** @type {Set<string>} */
  const tabs = new Set();
  for (const embed of embeds) {
    if (embed === RECORD_NOTES_VIEW && allowedTabs.includes("notes")) {
      tabs.add("notes");
    } else if (embed === RECORD_RESOURCES_VIEW && allowedTabs.includes("resources")) {
      tabs.add("resources");
    } else if (embed === RECORD_MEETINGS_VIEW && allowedTabs.includes("meetings")) {
      tabs.add("meetings");
    } else if (embed === tasksPath && allowedTabs.includes("tasks")) {
      tabs.add("tasks");
    } else {
      return {
        state: "conflict",
        error: { code: "unknown-record-embed", message: RECORD_UNAVAILABLE_MESSAGE },
      };
    }
  }
  if (embeds.length === 0) {
    // A client record's Projects tab renders through the shared view; an
    // empty marked region is that tab, not an unrecognized structure.
    if (allowedTabs.includes("projects")) {
      return { state: "success", activeTab: "projects", embed: match[0] };
    }
    return {
      state: "conflict",
      error: { code: "unknown-record-embed", message: RECORD_UNAVAILABLE_MESSAGE },
    };
  }
  if (tabs.size !== 1) {
    return {
      state: "conflict",
      error: { code: "unknown-record-embed", message: RECORD_UNAVAILABLE_MESSAGE },
    };
  }
  return { state: "success", activeTab: Array.from(tabs)[0], embed: match[0] };
}

/**
 * Replace only the record region. An unknown structure is a conflict.
 * @param {string} content
 * @param {{ recordId: string, tab: string, allowedTabs: string[] }} input
 */
function replaceRecordRegion(content, input) {
  if (!RECORD_REGION_PATTERN.test(content)) {
    return { ok: false, reason: "missing-record-region" };
  }
  if (!input.allowedTabs.includes(input.tab)) {
    return { ok: false, reason: "unknown-tab" };
  }
  return {
    ok: true,
    content: content.replace(RECORD_REGION_PATTERN, renderRecordRegion(input)),
    tab: input.tab,
  };
}

module.exports = {
  TASKS_PAGE_PATH,
  REGION_START,
  REGION_END,
  REGION_PATTERN,
  UNAVAILABLE_MESSAGE,
  EMPTY_ARCHIVED_MESSAGE,
  TASK_LIST_VIEW,
  TASK_LIST_VIEW_REFERENCE,
  TASKS_STATE_PREFIX,
  TASKS_STATE_PATTERN,
  tasksListBlock,
  recordTasksListBlock,
  DAILY_TASKS_REGION_START,
  DAILY_TASKS_REGION_END,
  dailyTasksRegion,
  isLegacyDailyTasksRegion,
  containsLegacyDailyTasksEmbeds,
  hasSharedTaskListBlock,
  hasTasksStateMarker,
  DAILY_OVERDUE_BASE,
  DAILY_TODAY_BASE,
  DAILY_BASE_PATHS,
  TASK_TABS,
  ARCHIVED_FILTERS,
  TASK_VIEW_FILES,
  KNOWN_BASE_PATHS,
  DASHBOARDS_ROOT,
  TASKS_DASHBOARD_ID,
  TASKS_DASHBOARD_VIEW_IDS,
  TODAY_OVERDUE_VIEW_ID,
  TODAY_TODAY_VIEW_ID,
  RECORD_TASK_VIEW_ID,
  RECORD_REGION_START,
  RECORD_REGION_END,
  RECORD_REGION_PATTERN,
  RECORD_TAB_PATTERN,
  RECORD_OVERVIEW_TAB,
  RECORD_OVERVIEW_MARKER,
  RECORD_NOTES_VIEW,
  RECORD_RESOURCES_VIEW,
  RECORD_MEETINGS_VIEW,
  RECORD_UNAVAILABLE_MESSAGE,
  dashboardDir,
  dashboardViewPath,
  recordTaskViewPath,
  parseDashboardBasePath,
  isDashboardBasePath,
  isKnownBasePath,
  tabSelection,
  dashboardTabSelection,
  archivedSelection,
  dashboardArchivedSelection,
  toggleArchivedFilter,
  validateSelection,
  renderRegion,
  replaceRegion,
  regionBasePaths,
  dashboardState,
  renderRecordRegion,
  recordDashboardState,
  replaceRecordRegion,
};
