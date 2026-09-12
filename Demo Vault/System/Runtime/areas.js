"use strict";

/**
 * Reusable area dashboards (ticket 11, contracts C2/C3/C5/C6/C7).
 *
 * Every area record shares one layout: Overview, Projects, Tasks, and
 * Resources. This module owns only the presentation rules over records that
 * other flows already produced — the four fixed tabs, the in-area project
 * filters (status + client), the at-a-glance counts derived from the shared
 * task/project read models, and the content-preserving migration of area pages
 * created before this layout. It does not re-derive task, project, or
 * relationship rules, and the Clients directory stays the ticket-07 view.
 */

const { normalizeLink, normalizeLinkList } = require("./taskSelectors.js");
const taskViews = require("./taskViews.js");
const {
  PROJECT_STATUSES,
  PROJECT_STATUS_VALUES,
} = require("./projects.js");

/** Shared area page view (C7). */
const AREA_DASHBOARD_VIEW = "System/Views/Area Dashboard.md";

/** The one reusable area layout; Clients adds its company directory. */
const AREA_TABS = Object.freeze([
  { id: "overview", label: "Overview" },
  { id: "projects", label: "Projects" },
  { id: "tasks", label: "Tasks" },
  { id: "resources", label: "Resources" },
]);
const AREA_TAB_IDS = Object.freeze(AREA_TABS.map((tab) => tab.id));

/** Filter kinds on the area Projects tab; they combine with AND. */
const FILTER_KINDS = Object.freeze(["status", "clients"]);

const SYSTEM_PATH_PREFIXES = ["System/", ".scratch/", ".obsidian/", "build docs/"];
const AREA_MARKER_PATTERN =
  /<!-- demo-template kind=area version=1 record=([0-9a-fA-F-]{8,}) -->/;

/** @param {unknown} tabId */
function isAreaTab(tabId) {
  return AREA_TAB_IDS.includes(String(tabId));
}

/** @param {unknown} status */
function isAreaStatus(status) {
  return PROJECT_STATUS_VALUES.has(String(status));
}

/**
 * Visible area project filters. Unknown/empty status values are ignored here;
 * the shared workflow reports an invalid selection instead of storing it.
 * Values are normalized link text so shorthand links compare with canonical
 * stored ones; identity resolution still happens in the shared workflow.
 * @param {unknown} filters
 * @returns {{ status: string | null, clients: string[] }}
 */
function normalizeAreaFilters(filters) {
  /** @type {{ status: string | null, clients: string[] }} */
  const normalized = { status: null, clients: [] };
  if (!filters || typeof filters !== "object") return normalized;
  const input = /** @type {Record<string, unknown>} */ (filters);
  const status = input.status == null || input.status === "" ? null : String(input.status);
  if (status && isAreaStatus(status)) normalized.status = status;
  const clients = normalizeLinkList(input.clients);
  if (clients.length > 0) normalized.clients = clients;
  return normalized;
}

/** @param {unknown} filters */
function hasAreaFilters(filters) {
  const normalized = normalizeAreaFilters(filters);
  return normalized.status !== null || normalized.clients.length > 0;
}

/**
 * Functional labels for the active filters. Titles are supplied by the caller
 * (resolved records), with the link text as the fallback.
 * @param {unknown} filters
 * @param {Record<string, string>} [titleByLink]
 */
function describeAreaFilters(filters, titleByLink = {}) {
  const normalized = normalizeAreaFilters(filters);
  /** @type {Array<{ kind: string, value: string, label: string }>} */
  const descriptions = [];
  if (normalized.status) {
    const match = PROJECT_STATUSES.find((status) => status.value === normalized.status);
    descriptions.push({
      kind: "status",
      value: normalized.status,
      label: match ? match.label : normalized.status,
    });
  }
  for (const value of normalized.clients) {
    const canonical = normalizeLink(value);
    descriptions.push({
      kind: "clients",
      value: canonical,
      label: titleByLink[canonical] || canonical,
    });
  }
  return descriptions;
}

/** Project status options for the Projects tab filter (All + six statuses). */
function areaProjectStatusOptions() {
  return [{ value: "", label: "All projects" }].concat(
    PROJECT_STATUSES.map((status) => ({ value: status.value, label: status.label }))
  );
}

/**
 * Unique clients attached to the given project rows, for the client filter.
 * @param {Array<Record<string, any>>} rows
 */
function clientOptions(rows) {
  /** @type {Map<string, { id: string, link: string, title: string, archived: boolean }>} */
  const seen = new Map();
  for (const row of rows || []) {
    if (!row || !row.clientId) continue;
    const id = String(row.clientId);
    if (seen.has(id)) continue;
    seen.set(id, {
      id,
      link: row.client ? String(row.client) : null,
      title: row.clientTitle ? String(row.clientTitle) : String(row.client || id),
      archived: !!row.clientArchived,
    });
  }
  return Array.from(seen.values()).sort((a, b) =>
    String(a.title).localeCompare(String(b.title))
  );
}

/**
 * AND combination of the active area filters over the shared project rows.
 * A filter value that did not resolve to a record never matches, so an
 * unresolved relationship is not silently treated as equal (C2/C6).
 * @param {Array<Record<string, any>>} rows
 * @param {unknown} filters
 * @param {string[]} [resolvedClientIds]
 */
function filterAreaProjects(rows, filters, resolvedClientIds = []) {
  const normalized = normalizeAreaFilters(filters);
  return (rows || []).filter((row) => {
    if (!row) return false;
    if (normalized.status && String(row.status || "") !== normalized.status) return false;
    if (normalized.clients.length > 0) {
      const ids = (resolvedClientIds || []).map(String);
      if (ids.length === 0) return false;
      const rowClient = row.clientId ? String(row.clientId) : null;
      if (!rowClient || !ids.includes(rowClient)) return false;
    }
    return true;
  });
}

/**
 * At-a-glance task counts from the shared decorated area rows. Overdue keeps
 * C5 precedence: a task that qualifies for both categories is counted once,
 * as overdue, never in both.
 * @param {Array<Record<string, any>>} rows
 */
function summarizeAreaTasks(rows) {
  const list = rows || [];
  let overdue = 0;
  let today = 0;
  for (const row of list) {
    const isOverdue = !!(row && (row.scheduledPast || row.deadlinePast));
    if (isOverdue) {
      overdue += 1;
      continue;
    }
    if (row && (row.scheduledToday || row.deadlineToday)) today += 1;
  }
  return { open: list.length, overdue, today };
}

/**
 * At-a-glance project counts over the area's working project rows. Terminal
 * statuses stay separate from the four unfinished ones.
 * @param {Array<Record<string, any>>} rows
 */
function summarizeAreaProjects(rows) {
  const list = rows || [];
  /** @type {Record<string, number>} */
  const counts = {};
  for (const row of list) {
    const status = String((row && row.status) || "");
    counts[status] = (counts[status] || 0) + 1;
  }
  const byStatus = PROJECT_STATUSES.map((status) => ({
    value: status.value,
    label: status.label,
    closed: status.closed,
    count: counts[status.value] || 0,
  })).filter((entry) => entry.count > 0);
  return {
    total: list.length,
    open: list.filter((row) => row && !row.closed).length,
    byStatus,
  };
}

/** @param {string} value */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The recognized generated tail of a legacy area page: the record's own
 * generated task-view embed (ticket 06) and/or the ticket-10 Resources
 * section, sitting directly before the record marker. Both are exact strings
 * produced by earlier migrations, so authored lookalikes elsewhere in the
 * body are never touched and any other structure is unrecognized.
 * @param {string} id
 * @returns {RegExp}
 */
function legacyAreaTailPattern(id) {
  const taskEmbed =
    "!\\[\\[" + escapeRegExp(taskViews.recordTaskViewPath(id)) + "\\]\\]";
  const panel =
    "## Resources\\n+!\\[\\[" +
    escapeRegExp(taskViews.RECORD_RESOURCES_VIEW) +
    "\\]\\]";
  return new RegExp(
    "(?:\\n*" + taskEmbed + "(?:\\n+" + panel + ")?|\\n*" + panel + ")\\s*$"
  );
}

/**
 * The generated block every area page carries once migrated: the shared area
 * view plus the marked region, opened on the Overview tab.
 */
function areaLayoutBlock() {
  return (
    "![[" +
    AREA_DASHBOARD_VIEW +
    "]]\n\n" +
    [
      taskViews.RECORD_REGION_START,
      taskViews.RECORD_OVERVIEW_MARKER,
      taskViews.RECORD_REGION_END,
    ].join("\n")
  );
}

/**
 * Content-preserving upgrade of existing area pages to the shared layout
 * (C7). Recognized legacy structure is the area's generated task-view embed
 * and/or the ticket-10 Resources section around the area marker; authored text
 * and the Clients directory embed stay in place. An unrecognized structure is
 * reported as a conflict and never rewritten.
 * @param {{
 *   deps: { vault: { listMarkdownFiles: () => Promise<string[]>, getFrontmatter: (p: string) => Promise<Record<string, any> | null>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void> } },
 *   emit?: (event: Record<string, unknown>) => void
 * }} env
 */
function createAreaFlow(env) {
  const { deps } = env;
  const emit = env.emit || (() => {});

  async function upgradeAreaLayouts() {
    /** @type {Array<{ path: string, reason: string }>} */
    const conflicts = [];
    let checked = 0;
    let upgraded = 0;
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || String(frontmatter.type || "") !== "area") continue;
      checked += 1;
      const content = await deps.vault.read(path);
      const id = frontmatter.id ? String(frontmatter.id) : "";
      const hasDashboard = content.includes("![[" + AREA_DASHBOARD_VIEW + "]]");
      const hasRegion = taskViews.RECORD_REGION_PATTERN.test(content);
      if (hasDashboard && hasRegion) continue;
      if (hasDashboard || hasRegion) {
        conflicts.push({ path, reason: "unrecognized-area-structure" });
        continue;
      }
      const marker = content.match(AREA_MARKER_PATTERN);
      if (!id || !marker || marker[1] !== id) {
        conflicts.push({ path, reason: "unrecognized-area-structure" });
        continue;
      }
      const markerText = marker[0];
      const markerIndex = content.indexOf(markerText);
      let before = content.slice(0, markerIndex);
      // Only the exact generated tail directly before the marker is stripped;
      // authored Resources lookalikes earlier in the body stay untouched. No
      // recognized tail at all means the page was not written by an earlier
      // migration, so it is reported instead of rewritten (C7).
      const tail = before.match(legacyAreaTailPattern(id));
      if (!tail) {
        conflicts.push({ path, reason: "unrecognized-area-structure" });
        continue;
      }
      before = before.slice(0, before.length - tail[0].length).replace(/\s+$/, "");
      const next =
        before +
        "\n\n" +
        areaLayoutBlock() +
        "\n\n" +
        markerText +
        content.slice(markerIndex + markerText.length);
      if (next === content) continue;
      await deps.vault.write(path, next);
      upgraded += 1;
      emit({ type: "area-layout-upgraded", path });
    }
    return { checked, upgraded, conflicts };
  }

  return { upgradeAreaLayouts };
}

module.exports = {
  AREA_DASHBOARD_VIEW,
  AREA_TABS,
  AREA_TAB_IDS,
  FILTER_KINDS,
  isAreaTab,
  isAreaStatus,
  normalizeAreaFilters,
  hasAreaFilters,
  describeAreaFilters,
  areaProjectStatusOptions,
  clientOptions,
  filterAreaProjects,
  summarizeAreaTasks,
  summarizeAreaProjects,
  areaLayoutBlock,
  createAreaFlow,
};
