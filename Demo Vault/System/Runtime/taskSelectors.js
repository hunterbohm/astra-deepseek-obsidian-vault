"use strict";

/**
 * Global task-view selectors (contract C5).
 *
 * Pure rules over the normalized task rows produced by the shared workflow.
 * The daily Overdue/Today selectors stay in workflow.js so this module never
 * redefines daily membership; it only adds the named working lists:
 * next-actions, inbox, upcoming, waiting, someday, all, archived.
 *
 * Project eligibility reads the row's resolved project state (annotated by
 * the workflow): a task with project links is only a Next Action when those
 * links resolve to a valid Active project. Unresolved links fail closed.
 */

const NEXT_ACTION_STATUSES = Object.freeze(["ready", "in-progress"]);
const GLOBAL_VIEWS = Object.freeze([
  "next-actions",
  "inbox",
  "upcoming",
  "waiting",
  "someday",
  "all",
  "archived",
]);
const ARCHIVED_STATUS_VALUES = Object.freeze(["completed", "cancelled"]);
const FILTER_KINDS = Object.freeze(["areas", "clients", "projects"]);

/** @param {string} view */
function isGlobalView(view) {
  return GLOBAL_VIEWS.includes(view);
}

/**
 * Normalize one wikilink value to its comparable link text: brackets, alias,
 * and subpath are removed, so `[[Projects/Health|Health]]` and
 * `Projects/Health` compare equal.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeLink(value) {
  if (value == null) return "";
  let text = String(value).trim();
  const wrapped = text.match(/^\[\[([\s\S]*)\]\]$/);
  if (wrapped) text = wrapped[1];
  text = text.split("|")[0];
  text = text.split("#")[0];
  return text.trim();
}

/**
 * Normalize a link field while preserving evidence of malformed entries.
 * Entries that are present as non-empty strings but normalize to no link are
 * returned separately, so callers never treat a malformed ownership field as
 * "no project" or as standalone work.
 * @param {unknown} value
 * @returns {{ links: string[], malformed: string[] }}
 */
function normalizeLinkEntries(value) {
  if (value == null) return { links: [], malformed: [] };
  const list = Array.isArray(value) ? value : [value];
  /** @type {string[]} */
  const links = [];
  /** @type {string[]} */
  const malformed = [];
  for (const entry of list) {
    if (entry == null) continue;
    const raw = String(entry);
    const link = normalizeLink(raw);
    if (link) links.push(link);
    else if (raw.length > 0) malformed.push(raw);
  }
  return { links, malformed };
}

/**
 * Normalize a single link or a list of links to comparable link text.
 * Malformed entries are dropped here; the task read model keeps them as
 * integrity evidence through `normalizeLinkEntries`.
 * @param {unknown} value
 * @returns {string[]}
 */
function normalizeLinkList(value) {
  return normalizeLinkEntries(value).links;
}

/**
 * Archived sub-filter. Absent input means both terminal statuses; an explicit
 * list keeps only the known statuses.
 * @param {unknown} value
 * @returns {string[]}
 */
function normalizeArchived(value) {
  if (value == null) return ARCHIVED_STATUS_VALUES.slice();
  const requested = normalizeLinkList(value);
  return ARCHIVED_STATUS_VALUES.filter((status) => requested.includes(status));
}

/**
 * @param {string} view
 * @param {Record<string, any>} row normalized task row
 * @param {string} day
 * @param {string[]} archivedStatuses
 */
function matchesGlobalView(view, row, day, archivedStatuses) {
  const terminal = !!row.terminal;
  switch (view) {
    case "next-actions": {
      if (terminal) return false;
      if (!NEXT_ACTION_STATUSES.includes(String(row.status))) return false;
      if (row.recurring) return false;
      if (row.scheduled && String(row.scheduled) > day) return false;
      const malformed = Array.isArray(row.malformedProjectLinks)
        ? row.malformedProjectLinks
        : [];
      const projects = Array.isArray(row.projects) ? row.projects : [];
      // Fail closed: malformed ownership evidence, unresolved links, and
      // non-Active projects never make the task actionable as standalone work.
      if (malformed.length > 0) return false;
      if (row.projectStatus === "unresolved" || row.projectStatus === "inactive") return false;
      if (projects.length === 0) return true;
      return row.projectStatus === "active";
    }
    case "inbox":
      return !terminal && String(row.status) === "inbox";
    case "waiting":
      return !terminal && String(row.status) === "waiting";
    case "someday":
      return !terminal && String(row.status) === "someday";
    case "upcoming":
      return (
        !terminal &&
        ((!!row.scheduled && String(row.scheduled) > day) ||
          (!!row.due && String(row.due) > day))
      );
    case "all":
      return !terminal;
    case "archived":
      return terminal && archivedStatuses.includes(String(row.status));
    default:
      throw new Error("Unknown task view: " + view);
  }
}

/**
 * @param {Record<string, any>} row
 * @param {string} day
 * @param {string} view
 */
function decorateGlobalRow(row, day, view) {
  const scheduled = row.scheduled ? String(row.scheduled) : null;
  const due = row.due ? String(row.due) : null;
  const dates = [scheduled, due].filter(Boolean);
  dates.sort();
  const triggerDates = dates.filter((date) => date > day);
  // Upcoming orders by its earliest triggering future date (contract C5), so
  // a past schedule does not outrank a sooner future deadline.
  const upcomingDate = triggerDates[0] || dates[0] || null;
  return Object.assign({}, row, {
    attentionDate: dates[0] || null,
    triggerDates,
    upcomingDate,
    sortDate: view === "upcoming" ? upcomingDate : dates[0] || null,
    scheduledPast: !!scheduled && scheduled < day,
    scheduledToday: scheduled === day,
    deadlinePast: !!due && due < day,
    deadlineToday: due === day,
  });
}

/** @param {Record<string, any>} a @param {Record<string, any>} b */
function compareRows(a, b) {
  const aDate = a.sortDate ? String(a.sortDate) : null;
  const bDate = b.sortDate ? String(b.sortDate) : null;
  // Native Bases ASC sorting places rows without an attention date after
  // dated rows; shared ordering matches that so native membership and order
  // agree without a second rules engine.
  if (aDate !== bDate) {
    if (aDate === null) return 1;
    if (bDate === null) return -1;
    const dated = aDate.localeCompare(bDate);
    if (dated !== 0) return dated;
  }
  return (
    String(a.title || "").localeCompare(String(b.title || "")) ||
    String(a.id || "").localeCompare(String(b.id || ""))
  );
}

/**
 * Membership plus decoration and stable ordering for one named working list.
 * @param {string} view
 * @param {{ rows: Array<Record<string, any>>, day: string, archived?: unknown }} input
 * @returns {Array<Record<string, any>>}
 */
function selectTaskView(view, input) {
  if (!isGlobalView(view)) throw new Error("Unknown task view: " + view);
  const day = String(input.day);
  const archivedStatuses = normalizeArchived(input.archived);
  const rows = (input.rows || []).filter((row) =>
    matchesGlobalView(view, row, day, archivedStatuses)
  );
  return rows.map((row) => decorateGlobalRow(row, day, view)).sort(compareRows);
}

/**
 * Effective ownership candidates for one task row: standalone values plus
 * values inherited through the resolved project (contract C6). A task that
 * declares a project (even an unresolved or malformed one) is project-owned:
 * C2 forbids reinterpreting it as standalone, so stray direct fields never
 * leak it into standalone area/client contexts. A standalone client task
 * carries the implied Clients area link so area filters and the Clients
 * dashboard agree.
 * @param {Record<string, any>} row
 * @returns {Record<"areas" | "clients" | "projects", string[]>}
 */
function effectiveOwnership(row) {
  const projectOwned = declaresProject(row);
  if (projectOwned) {
    return {
      areas: normalizeLinkList([row.projectArea]).filter(Boolean),
      clients: normalizeLinkList([row.projectClient]).filter(Boolean),
      projects: normalizeLinkList(Array.isArray(row.projects) ? row.projects : []),
    };
  }
  return {
    areas: normalizeLinkList([row.area, row.impliedArea]).filter(Boolean),
    clients: normalizeLinkList([row.client]).filter(Boolean),
    projects: [],
  };
}

/**
 * True when a row carries project ownership evidence, resolved or not: a
 * resolved project id, one or more declared project links, or malformed
 * project entries all make the project the authority for classification.
 * @param {Record<string, any>} row
 */
function declaresProject(row) {
  if (row.projectId) return true;
  if (Array.isArray(row.projects) && row.projects.length > 0) return true;
  if (Array.isArray(row.malformedProjectLinks) && row.malformedProjectLinks.length > 0) {
    return true;
  }
  return false;
}

/**
 * Resolved relationship ids for one task row (project identity and effective
 * area/client identities). Filter values resolve to ids so relationships
 * compare by identity, not display title (contract C2). The project's
 * inherited classification is authoritative whenever a project is declared.
 * @param {Record<string, any>} row
 * @returns {Record<"areas" | "clients" | "projects", string[]>}
 */
function effectiveOwnershipIds(row) {
  if (declaresProject(row)) {
    return {
      areas: [row.projectAreaId].filter(Boolean).map(String),
      clients: [row.projectClientId].filter(Boolean).map(String),
      projects: [row.projectId].filter(Boolean).map(String),
    };
  }
  return {
    areas: [row.effectiveAreaId].filter(Boolean).map(String),
    clients: [row.effectiveClientId].filter(Boolean).map(String),
    projects: [],
  };
}

/**
 * Visible context filters. Unknown/empty categories are ignored; values
 * within one category are alternatives (OR); categories combine with AND.
 * @param {unknown} filters
 * @returns {Record<string, string[]>}
 */
function normalizeFilters(filters) {
  /** @type {Record<string, string[]>} */
  const normalized = {};
  if (!filters || typeof filters !== "object") return normalized;
  for (const kind of FILTER_KINDS) {
    const values = normalizeLinkList(/** @type {any} */ (filters)[kind]);
    if (values.length > 0) normalized[kind] = values;
  }
  return normalized;
}

/**
 * @param {Record<string, any>} row
 * @param {Record<string, string[]>} filters normalized filters
 * @param {Record<string, string[]>} [resolvedIds] filter values resolved to record ids
 */
function matchesFilters(row, filters, resolvedIds) {
  const ownershipIds = effectiveOwnershipIds(row);
  for (const kind of FILTER_KINDS) {
    const active = filters[kind];
    if (!active || active.length === 0) continue;
    const activeIds =
      resolvedIds && Array.isArray(resolvedIds[kind])
        ? resolvedIds[kind].map(String)
        : [];
    // Identity is authoritative: a raw display-text fallback could silently
    // match a row whose relationship failed identity resolution (missing,
    // ambiguous, duplicate, or uninitialized). Filter values that resolve to
    // real records match by id only, and unresolvable values never establish
    // membership. Shorthand links still work because the filter resolves to
    // the record id first.
    if (activeIds.length === 0) return false;
    const candidateIds = ownershipIds[kind];
    if (!candidateIds.some((id) => activeIds.includes(String(id)))) return false;
  }
  return true;
}

/**
 * @param {Array<Record<string, any>>} rows
 * @param {Record<string, string[]>} filters normalized filters
 * @param {Record<string, string[]>} [resolvedIds] filter values resolved to record ids
 */
function applyFilters(rows, filters, resolvedIds) {
  if (!filters || Object.keys(filters).length === 0) return rows;
  return rows.filter((row) => matchesFilters(row, filters, resolvedIds));
}

/**
 * Functional labels for the active filters, used by the dashboard filter bar.
 * @param {Record<string, string[]>} filters
 */
function describeFilters(filters) {
  /** @type {Array<{ kind: string, value: string }>} */
  const descriptions = [];
  for (const kind of FILTER_KINDS) {
    for (const value of filters[kind] || []) descriptions.push({ kind, value });
  }
  return descriptions;
}

module.exports = {
  GLOBAL_VIEWS,
  NEXT_ACTION_STATUSES,
  ARCHIVED_STATUS_VALUES,
  FILTER_KINDS,
  isGlobalView,
  normalizeLink,
  normalizeLinkEntries,
  normalizeLinkList,
  normalizeArchived,
  matchesGlobalView,
  selectTaskView,
  normalizeFilters,
  matchesFilters,
  applyFilters,
  describeFilters,
  declaresProject,
  effectiveOwnership,
  effectiveOwnershipIds,
  decorateGlobalRow,
  compareRows,
};
