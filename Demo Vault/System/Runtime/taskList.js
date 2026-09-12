"use strict";

/**
 * Shared task-list composition (approved C3/C7 recurring-row exception).
 *
 * The pinned native TaskNotes Base list renders every card with the view day
 * as its action date, so a recurring row cannot show or resolve its explicit
 * outstanding occurrence. Under the approved exception the affected list is
 * composed in shared order from the shared query:
 *
 * - one-off rows stay native: each contiguous native run is rendered by a
 *   generated native Base embed whose allowlist is exactly that run;
 * - recurring rows are rendered by the shared renderer with explicit
 *   Complete/Skip/native Edit controls on the displayed occurrence, plus a
 *   distinct explicit series cancel. No native status cycle is reimplemented.
 *
 * This module is pure: it maps shared query rows to render models and plans
 * the interleaved runs. It never expands a recurrence rule and never mutates
 * a record.
 */

const SEGMENTS_ROOT = "System/Views/Segments";
const reviewModule = require("./weeklyReview.js");

/** @param {unknown} value */
function statusLabel(value) {
  const status = String(value || "");
  /** @type {Record<string, string>} */
  const labels = {
    inbox: "Inbox",
    planned: "Planned",
    ready: "Ready",
    "in-progress": "In Progress",
    waiting: "Waiting",
    someday: "Someday/Maybe",
    completed: "Completed",
    cancelled: "Cancelled",
  };
  return labels[status] || status || "Unknown";
}

/**
 * Resolve the shared query descriptor for one rendered surface.
 * @param {{ surface?: unknown, section?: unknown, day?: unknown }} input
 * @returns {{ ok: boolean, reason?: string, queries?: Array<{ view: string, options: Record<string, unknown> }> }}
 */
function surfaceQueries(input) {
  const surface = String((input && input.surface) || "");
  const day = input && input.day ? String(input.day) : null;
  if (surface === "daily") {
    const section = String((input && input.section) || "");
    if (section !== "overdue" && section !== "today") {
      return { ok: false, reason: "unknown-section" };
    }
    return { ok: true, queries: [{ view: section, options: { day } }] };
  }
  if (surface === "tasks" || surface === "record") {
    // The renderer reads the live dashboard/record state rather than baking
    // it into the region.
    return { ok: true, queries: [] };
  }
  if (surface === "review") {
    // Ticket 13 review lists: the selection is one named section; the shared
    // review module owns the section's query view and pure row filter.
    const section = String((input && input.section) || "");
    const found =
      reviewModule.TAB_IDS.map((tab) => reviewModule.taskSection(tab, section)).find(Boolean) ||
      null;
    if (!found || found.kind !== "task-list") {
      return { ok: false, reason: "unknown-section" };
    }
    return { ok: true, queries: [{ view: String(found.view), options: { day } }] };
  }
  return { ok: false, reason: "unknown-surface" };
}

/**
 * Query descriptors for the Tasks dashboard's current selection.
 * @param {{ activeTab?: unknown, filters?: unknown, archived?: { activeFilterIds?: unknown } | null } | null} dashboard
 * @param {string} day
 * @returns {Array<{ view: string, options: Record<string, unknown> }>}
 */
function tasksQueries(dashboard, day) {
  const state = dashboard || {};
  const filters = state.filters && typeof state.filters === "object" ? state.filters : {};
  const archived = state.archived && typeof state.archived === "object" ? state.archived : {};
  const activeFilterIds = Array.isArray(archived.activeFilterIds)
    ? archived.activeFilterIds.map(String)
    : [];
  const tab = String(state.activeTab || "today");
  if (tab === "today") {
    return [
      { view: "overdue", options: { day, filters } },
      { view: "today", options: { day, filters } },
    ];
  }
  if (tab === "archived") {
    return [{ view: "archived", options: { day, filters, archived: activeFilterIds } }];
  }
  return [{ view: tab, options: { day, filters } }];
}

/**
 * The explicit occurrence controls for a recurring row. A recurring parent
 * without a stored outstanding occurrence has no date to resolve, and a
 * terminal series (completed or cancelled) exposes no working occurrence or
 * series controls at all (native Edit remains available).
 * @param {Record<string, any>} row
 * @returns {string[]} actions in order
 */
function occurrenceActions(row) {
  if (!row || !row.recurring) return [];
  if (row.terminal) return [];
  const occurrence = row.occurrence && typeof row.occurrence === "object" ? row.occurrence : null;
  const date = occurrence && occurrence.date ? String(occurrence.date) : null;
  if (!date) return [];
  return ["complete", "skip"];
}

/**
 * Series cancel is an explicit action for an active recurring parent only.
 * @param {Record<string, any>} row
 */
function seriesCancelEligible(row) {
  return !!row && !!row.recurring && !row.terminal;
}

/**
 * Render row for one shared query row. The shared row's fields (ordering,
 * dates, occurrence identity, immutable id) are preserved; only display
 * labels are added. `due` is labelled Deadline by the caller.
 * @param {Record<string, any>} row
 * @returns {Record<string, any>}
 */
function rowModel(row) {
  const source = row || {};
  const occurrence =
    source.occurrence && typeof source.occurrence === "object" ? source.occurrence : null;
  return {
    id: source.id ? String(source.id) : null,
    path: source.path ? String(source.path) : null,
    title: source.title ? String(source.title) : "",
    status: source.status ? String(source.status) : null,
    statusLabel: statusLabel(source.status),
    terminal: !!source.terminal,
    recurring: !!source.recurring,
    occurrence: occurrence
      ? {
          date: occurrence.date ? String(occurrence.date) : null,
          complete: !!occurrence.complete,
          skipped: !!occurrence.skipped,
        }
      : null,
    occurrenceActions: occurrenceActions(source),
    scheduled: source.scheduled ? String(source.scheduled) : null,
    due: source.due ? String(source.due) : null,
    projects: Array.isArray(source.projects) ? source.projects.slice() : [],
    area: source.area ? String(source.area) : null,
    client: source.client ? String(source.client) : null,
  };
}

/**
 * @param {Array<Record<string, any>>} rows shared query rows, already ordered
 */
function rowModels(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => rowModel(row))
    .filter((row) => row.id && row.path);
}

/**
 * Stable FNV-1a key for a surface + ordered run; the same run always resolves
 * to the same generated Base file, and stale files are never referenced.
 * @param {string} surfaceKey
 * @param {string[]} paths
 */
function segmentKey(surfaceKey, paths) {
  const input = String(surfaceKey) + "\n" + (Array.isArray(paths) ? paths.join("\n") : "");
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/** @param {string} surfaceKey @param {string[]} paths @param {string[]} [ids] */
function segmentBasePath(surfaceKey, paths, ids) {
  // Obsidian filenames cannot contain / : or other reserved characters, so
  // the surface key is reduced to letters, digits, dash, and underscore.
  const safe = String(surfaceKey).replace(/[^A-Za-z0-9_-]/g, "-");
  const identity = (Array.isArray(paths) ? paths : []).map(
    (path, index) => path + "#" + ((Array.isArray(ids) ? ids[index] : "") || "")
  );
  return SEGMENTS_ROOT + "/" + safe + "-" + segmentKey(surfaceKey, identity) + ".base";
}

/**
 * Compose one ordered list into native runs and recurring runs.
 * @param {Array<Record<string, any>>} rows ordered shared query rows
 * @param {string} surfaceKey
 * @returns {Array<{ kind: "native", paths: string[], ids: string[], basePath: string } | { kind: "recurring", rows: Array<Record<string, any>> }>}
 */
function planRuns(rows, surfaceKey) {
  const models = rowModels(rows);
  /** @type {Array<{ kind: "native", paths: string[], ids: string[], basePath: string } | { kind: "recurring", rows: Array<Record<string, any>> }>} */
  const runs = [];
  /** @type {any} */
  let current = null;
  for (const model of models) {
    const kind = model.recurring ? "recurring" : "native";
    if (!current || current.kind !== kind) {
      current = { kind, rows: [] };
      runs.push(current);
    }
    current.rows.push(model);
  }
  return runs.map((run) => {
    if (run.kind === "recurring") {
      return { kind: /** @type {const} */ ("recurring"), rows: /** @type {any} */ (run).rows };
    }
    const nativeRun = /** @type {{ kind: "native", rows: Array<Record<string, any>> }} */ (
      /** @type {any} */ (run)
    );
    const paths = nativeRun.rows.map((row) => row.path);
    const ids = nativeRun.rows.map((row) => row.id);
    return {
      kind: /** @type {const} */ ("native"),
      paths,
      ids,
      basePath: segmentBasePath(surfaceKey, paths, ids),
    };
  });
}

/**
 * Generated Base files for every native run of this plan. Each entry binds
 * the admitted UUIDs and paths together so a stale file cannot expose a
 * replacement record at the same path.
 * @param {Array<Record<string, any>>} rows ordered shared query rows
 * @param {string} surfaceKey
 * @returns {Record<string, { paths: string[], ids: string[] }>}
 */
function segmentFiles(rows, surfaceKey) {
  /** @type {Record<string, { paths: string[], ids: string[] }>} */
  const files = {};
  for (const run of planRuns(rows, surfaceKey)) {
    if (run.kind === "native" && run.paths.length > 0) {
      files[run.basePath] = { paths: run.paths, ids: run.ids };
    }
  }
  return files;
}

/**
 * Occurrence action request for resolveOccurrence. The caller supplies the
 * operation id so a retry is idempotent; the row's immutable id and displayed
 * occurrence date are the target.
 * @param {{ id?: unknown, occurrence?: { date?: unknown } | null } | null} row
 * @param {"complete" | "skip"} action
 * @returns {{ ok: boolean, reason?: string, request?: { taskId: string, occurrenceDate: string, action: "complete" | "skip" } }}
 */
function occurrenceRequest(row, action) {
  const taskId = row && row.id ? String(row.id) : "";
  const occurrenceDate =
    row && row.occurrence && row.occurrence.date ? String(row.occurrence.date) : "";
  if (!taskId) return { ok: false, reason: "missing-id" };
  if (!occurrenceDate) return { ok: false, reason: "missing-occurrence" };
  if (action !== "complete" && action !== "skip") return { ok: false, reason: "unknown-action" };
  return { ok: true, request: { taskId, occurrenceDate, action } };
}

module.exports = {
  SEGMENTS_ROOT,
  surfaceQueries,
  tasksQueries,
  occurrenceActions,
  seriesCancelEligible,
  rowModel,
  rowModels,
  segmentKey,
  segmentBasePath,
  planRuns,
  segmentFiles,
  occurrenceRequest,
};
