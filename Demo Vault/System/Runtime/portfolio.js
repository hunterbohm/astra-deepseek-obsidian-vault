"use strict";

/**
 * Projects portfolio presentation rules (ticket 09, contracts C2/C5/C6/C7).
 *
 * The shared project read model (`projects.projectRows`) supplies one row per
 * working project with its resolved Area/Client identity, open-task counts by
 * status, seven-day schedule counts, and attention flags. This module holds
 * only the pure portfolio rules over those rows: Area/Client AND filters, the
 * four unfinished board columns with terminal work kept separate, deterministic
 * table sorting, chart ordering, and the page marker that remembers the
 * selected layout.
 *
 * Nothing here re-derives task or project lifecycle rules; a single shared
 * query result feeds every layout so cards, table, and board cannot diverge.
 */

const dates = require("./dates.js");
const taskSelectors = require("./taskSelectors.js");

/** Shared query name and entry page (C7). */
const PORTFOLIO_VIEW = "project-portfolio";
const PORTFOLIO_PAGE = "Projects.md";

/** Three layouts over one record set; the selected one is remembered. */
const PORTFOLIO_LAYOUTS = Object.freeze([
  { id: "cards", label: "Cards" },
  { id: "table", label: "Table" },
  { id: "board", label: "Board" },
]);
const DEFAULT_PORTFOLIO_LAYOUT = "cards";

/** The four unfinished project statuses, in lifecycle order. */
const BOARD_COLUMNS = Object.freeze([
  { value: "planned", label: "Planned" },
  { value: "active", label: "Active" },
  { value: "on-hold", label: "On Hold" },
  { value: "someday", label: "Someday/Maybe" },
]);

/**
 * Terminal project statuses stay out of the working columns and are shown
 * through a separate Completed/Cancelled list (terminal work is not finished
 * work mixed back into the board).
 */
const TERMINAL_STATUSES = Object.freeze(["completed", "cancelled"]);

/** Open-task mix order and labels (never effort or completion percentage). */
const OPEN_STATUS_ORDER = Object.freeze([
  { value: "inbox", label: "Inbox" },
  { value: "planned", label: "Planned" },
  { value: "ready", label: "Ready" },
  { value: "in-progress", label: "In Progress" },
  { value: "waiting", label: "Waiting" },
  { value: "someday", label: "Someday/Maybe" },
]);

/** Schedule chart horizon: today plus six days (contract C5). */
const SCHEDULE_DAYS = 7;

/** Portfolio filter kinds combine with AND; values within a kind are OR. */
const FILTER_KINDS = Object.freeze(["areas", "clients"]);

/** Sortable table columns. */
const TABLE_COLUMNS = Object.freeze([
  { key: "title", label: "Project" },
  { key: "status", label: "Status" },
  { key: "area", label: "Area" },
  { key: "client", label: "Client" },
  { key: "open", label: "Open tasks" },
  { key: "nextActions", label: "Next Actions" },
  { key: "schedule", label: "Next 7 days" },
  { key: "attention", label: "Attention" },
]);

const VIEW_MARKER_PATTERN = /<!--\s*demo-projects-view:\s*(cards|table|board)\s*-->/;
const VIEW_MARKER_TEMPLATE = "<!-- demo-projects-view: %s -->";

/** @param {unknown} value */
function isPortfolioLayout(value) {
  return PORTFOLIO_LAYOUTS.some((layout) => layout.id === String(value));
}

/**
 * Visible Area/Client filters. Unknown/empty kinds are ignored; values are
 * normalized link text so a shorthand link compares with a stored canonical
 * one (identity resolution still happens in the shared workflow).
 * @param {unknown} filters
 * @returns {{ areas: string[], clients: string[] }}
 */
function normalizePortfolioFilters(filters) {
  /** @type {{ areas: string[], clients: string[] }} */
  const normalized = { areas: [], clients: [] };
  if (!filters || typeof filters !== "object") return normalized;
  for (const kind of FILTER_KINDS) {
    const values = taskSelectors.normalizeLinkList(/** @type {any} */ (filters)[kind]);
    if (values.length > 0) normalized[String(kind)] = values;
  }
  return normalized;
}

/** @param {unknown} filters @returns {boolean} */
function hasPortfolioFilters(filters) {
  const normalized = normalizePortfolioFilters(filters);
  return normalized.areas.length > 0 || normalized.clients.length > 0;
}

/**
 * Functional labels for the active filters. Titles are supplied by the caller
 * (resolved records), with the link text as the fallback.
 * @param {unknown} filters
 * @param {Record<string, string>} [titleByLink]
 */
function describePortfolioFilters(filters, titleByLink = {}) {
  const normalized = normalizePortfolioFilters(filters);
  /** @type {Array<{ kind: string, value: string, label: string }>} */
  const descriptions = [];
  for (const kind of FILTER_KINDS) {
    for (const value of normalized[String(kind)]) {
      const canonical = taskSelectors.normalizeLink(value);
      descriptions.push({
        kind: String(kind),
        value: canonical,
        label: titleByLink[canonical] || canonical,
      });
    }
  }
  return descriptions;
}

/**
 * A recurring parent is outstanding only while its stored occurrence is not
 * already completed or skipped. A day already resolved in
 * complete_instances/skipped_instances is never counted as an outstanding
 * scheduled occurrence (no future occurrence is projected either).
 * @param {Record<string, any>} task
 * @returns {boolean}
 */
function isOutstandingOccurrence(task) {
  if (!task || !task.recurring) return true;
  const occurrence = task.occurrence;
  if (!occurrence || typeof occurrence !== "object") return true;
  return !(occurrence.complete || occurrence.skipped);
}

/**
 * Today plus six days (seven calendar days), the exact schedule chart window.
 * @param {string} day
 * @returns {string[]}
 */
function scheduleWindow(day) {
  /** @type {string[]} */
  const window = [];
  for (let offset = 0; offset < SCHEDULE_DAYS; offset += 1) {
    const next = dates.addDays(day, offset);
    if (next) window.push(next);
  }
  return window;
}

/**
 * Exact per-day counts for the seven-day window. A recurring parent is one
 * stored task row with one stored scheduled day, so it is counted once on that
 * day; no future occurrences are projected (contract C5).
 * @param {string[]} window
 * @param {Array<Record<string, any>>} tasks non-terminal project tasks
 * @param {string} day
 * @returns {Array<{ day: string, count: number, isToday: boolean, label: string }>}
 */
function countSchedule(window, tasks, day) {
  /** @type {Record<string, number>} */
  const byDay = {};
  for (const value of window) byDay[value] = 0;
  for (const task of tasks || []) {
    if (!isOutstandingOccurrence(task)) continue;
    const scheduled = task && task.scheduled ? String(task.scheduled) : "";
    if (!scheduled) continue;
    if (Object.prototype.hasOwnProperty.call(byDay, scheduled)) byDay[scheduled] += 1;
  }
  return window.map((value) => {
    const parsed = dates.parseDay(value);
    const weekday = parsed
      ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][parsed.getDay()]
      : "";
    return {
      day: value,
      count: byDay[value] || 0,
      isToday: value === day,
      label: (weekday ? weekday + " " : "") + (dates.formatDay(value, false) || value),
    };
  });
}

/**
 * Open-task mix for one project row in the shared status order, with zeros
 * retained so the text alternative states the exact distribution.
 * @param {Record<string, any>} row
 * @returns {Array<{ value: string, label: string, count: number }>}
 */
function openStatusCounts(row) {
  const counts = (row && row.openByStatus) || {};
  return OPEN_STATUS_ORDER.map((status) => ({
    value: status.value,
    label: status.label,
    count: Number(counts[status.value] || 0),
  }));
}

/**
 * AND combination of the active filters, matched by resolved record identity
 * (contract C2/C6). A filter value that did not resolve to a record never
 * matches, so an unresolved relationship is not silently treated as equal.
 * @param {Array<Record<string, any>>} rows
 * @param {{ areas: string[], clients: string[] }} filters
 * @param {Record<string, string[]>} [resolvedIds]
 * @returns {Array<Record<string, any>>}
 */
function filterProjects(rows, filters, resolvedIds) {
  const normalized = normalizePortfolioFilters(filters);
  const active = FILTER_KINDS.filter((kind) => normalized[String(kind)].length > 0);
  if (active.length === 0) return (rows || []).slice();
  return (rows || []).filter((row) => {
    const rowArea = row && row.areaId ? String(row.areaId) : null;
    const rowClient = row && row.clientId ? String(row.clientId) : null;
    for (const kind of active) {
      const ids =
        resolvedIds && Array.isArray(resolvedIds[String(kind)])
          ? resolvedIds[String(kind)].map(String)
          : [];
      if (ids.length === 0) return false;
      const value = kind === "areas" ? rowArea : rowClient;
      if (!value || !ids.includes(value)) return false;
    }
    return true;
  });
}

/** @param {Record<string, any>} row */
function isTerminalProject(row) {
  return TERMINAL_STATUSES.includes(String(row && row.status));
}

/**
 * Split the filtered records into the four unfinished board columns and the
 * separate terminal list. Every filtered non-terminal record appears in
 * exactly one column, so the layouts share one membership.
 * @param {Array<Record<string, any>>} rows
 */
function groupBoard(rows) {
  const list = rows || [];
  const columns = BOARD_COLUMNS.map((column) => ({
    value: column.value,
    label: column.label,
    rows: list.filter((row) => String(row.status) === column.value),
  }));
  return {
    columns,
    working: list.filter((row) => !isTerminalProject(row)),
    terminal: list.filter((row) => isTerminalProject(row)),
  };
}

/** @param {Record<string, any>} row @param {string} key @returns {number | string} */
function sortValue(row, key) {
  switch (key) {
    case "status": {
      const order = BOARD_COLUMNS.map((column) => column.value).concat(TERMINAL_STATUSES);
      const index = order.indexOf(String(row.status));
      return index === -1 ? order.length : index;
    }
    case "area":
      return String(row.areaTitle || row.area || "").toLowerCase();
    case "client":
      return String(row.clientTitle || row.client || "").toLowerCase();
    case "open":
      return Number(row.openTaskCount || 0);
    case "nextActions":
      return Number(row.availableNextActions || 0);
    case "schedule":
      return Number(row.scheduleTotal || 0);
    case "attention":
      return row.needsReadyAction ? 0 : 1;
    case "title":
    default:
      return String(row.title || "").toLowerCase();
  }
}

/**
 * Deterministic portfolio sort: the chosen key, then project title and id so
 * equal values never shuffle between renders.
 * @param {Array<Record<string, any>>} rows
 * @param {string} key
 * @param {"asc" | "desc"} direction
 */
function sortProjects(rows, key, direction) {
  const descending = direction === "desc";
  const selected = TABLE_COLUMNS.some((column) => column.key === key) ? key : "title";
  return (rows || []).slice().sort((a, b) => {
    const left = sortValue(a, selected);
    const right = sortValue(b, selected);
    let compared = 0;
    if (typeof left === "number" && typeof right === "number") compared = left - right;
    else compared = String(left).localeCompare(String(right));
    if (compared !== 0) return descending ? -compared : compared;
    return (
      String(a.title || "").localeCompare(String(b.title || "")) ||
      String(a.id || "").localeCompare(String(b.id || ""))
    );
  });
}

/**
 * Read the remembered layout from the page marker. A missing marker falls
 * back to the default layout without rewriting the page.
 * @param {string} content
 * @returns {{ view: string, found: boolean }}
 */
function readPortfolioLayout(content) {
  const match = String(content == null ? "" : content).match(VIEW_MARKER_PATTERN);
  return {
    view: match ? match[1] : DEFAULT_PORTFOLIO_LAYOUT,
    found: !!match,
  };
}

/**
 * Replace only the recognized layout marker (C7: an unrecognized structure is
 * a conflict, never regenerated). Returns changed=false when already current.
 * @param {string} content
 * @param {string} view
 * @returns {{ ok: boolean, content: string, changed: boolean, reason?: string }}
 */
function writePortfolioLayout(content, view) {
  if (!isPortfolioLayout(view)) {
    return { ok: false, content: String(content == null ? "" : content), changed: false, reason: "unknown-layout" };
  }
  const text = String(content == null ? "" : content);
  const match = text.match(VIEW_MARKER_PATTERN);
  if (!match) {
    return { ok: false, content: text, changed: false, reason: "marker-not-found" };
  }
  if (match[1] === view) return { ok: true, content: text, changed: false };
  return {
    ok: true,
    content: text.replace(VIEW_MARKER_PATTERN, VIEW_MARKER_TEMPLATE.replace("%s", view)),
    changed: true,
  };
}

module.exports = {
  PORTFOLIO_VIEW,
  PORTFOLIO_PAGE,
  PORTFOLIO_LAYOUTS,
  DEFAULT_PORTFOLIO_LAYOUT,
  BOARD_COLUMNS,
  TERMINAL_STATUSES,
  OPEN_STATUS_ORDER,
  SCHEDULE_DAYS,
  FILTER_KINDS,
  TABLE_COLUMNS,
  VIEW_MARKER_PATTERN,
  isPortfolioLayout,
  normalizePortfolioFilters,
  hasPortfolioFilters,
  describePortfolioFilters,
  scheduleWindow,
  countSchedule,
  openStatusCounts,
  isOutstandingOccurrence,
  filterProjects,
  isTerminalProject,
  groupBoard,
  sortProjects,
  readPortfolioLayout,
  writePortfolioLayout,
};
