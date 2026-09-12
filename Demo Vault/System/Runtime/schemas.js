"use strict";

const dates = require("./dates.js");

/**
 * Task status catalog and input validation (contract C1/C2/C5).
 * Values are the stored TaskNotes status values.
 *
 * Captured user text is data, never template code: Templater evaluates
 * `<% ... %>` anywhere in a created file, so any captured string containing a
 * template delimiter is rejected before a creator is dispatched.
 */

const TEMPLATE_DELIMITERS = ["<%", "%>"];

/** @type {ReadonlyArray<{ value: string, label: string, terminal: boolean }>} */
const STATUSES = Object.freeze([
  { value: "inbox", label: "Inbox", terminal: false },
  { value: "planned", label: "Planned", terminal: false },
  { value: "ready", label: "Ready", terminal: false },
  { value: "in-progress", label: "In Progress", terminal: false },
  { value: "waiting", label: "Waiting", terminal: false },
  { value: "someday", label: "Someday/Maybe", terminal: false },
  { value: "completed", label: "Completed", terminal: true },
  { value: "cancelled", label: "Cancelled", terminal: true },
]);

const STATUS_VALUES = new Set(STATUSES.map((status) => status.value));

/** @param {string} value */
function isStatus(value) {
  return STATUS_VALUES.has(value);
}

/**
 * @param {string} value
 * @returns {boolean} true when the status excludes the task from working lists
 */
function isTerminalStatus(value) {
  const status = STATUSES.find((entry) => entry.value === value);
  return status ? status.terminal : false;
}

/**
 * Default status rule: an explicit status wins; otherwise an explicit
 * schedule, deadline, or project makes the task Ready; other captures default
 * to Inbox.
 * @param {{ status?: string | null, scheduled?: string | null, due?: string | null, projects?: string[] | null }} fields
 * @returns {string}
 */
function resolveCreationStatus(fields) {
  if (fields.status) return fields.status;
  const hasSchedule = !!(fields.scheduled || fields.due);
  const hasProject = Array.isArray(fields.projects) && fields.projects.length > 0;
  return hasSchedule || hasProject ? "ready" : "inbox";
}

/**
 * Recursively find captured strings that contain template delimiters.
 * @param {unknown} value
 * @param {string} path
 * @returns {Array<{ field: string, message: string }>}
 */
function findTemplateDelimiters(value, path) {
  /** @type {Array<{ field: string, message: string }>} */
  const found = [];
  if (typeof value === "string") {
    if (TEMPLATE_DELIMITERS.some((delimiter) => value.includes(delimiter))) {
      found.push({
        field: path,
        message: "Template delimiters are not allowed in captured text.",
      });
    }
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      found.push(...findTemplateDelimiters(entry, path + "[" + index + "]"));
    });
    return found;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      found.push(...findTemplateDelimiters(entry, path ? path + "." + key : key));
    }
  }
  return found;
}

/**
 * @param {object} input
 * @param {string} [input.title]
 * @param {string | null} [input.status]
 * @param {string | null} [input.scheduled]
 * @param {string | null} [input.due]
 * @param {string[]} [input.projects]
 * @param {string | null} [input.area]
 * @param {string | null} [input.client]
 * @param {string | null} [input.recurrence]
 * @param {{ sourcePath?: string | null, sourceId?: string | null }} [input.source]
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateTaskInput(input) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  if (!input || typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "A task title is required." });
  }
  if (input.status != null && !isStatus(String(input.status))) {
    errors.push({
      field: "status",
      message: "Unknown status: " + String(input.status),
    });
  }
  for (const field of ["scheduled", "due"]) {
    const value = input[field];
    if (value != null && value !== "" && !dates.parseDay(String(value))) {
      errors.push({
        field,
        message: "Expected a calendar date (YYYY-MM-DD): " + String(value),
      });
    }
  }
  const projects = input.projects;
  if (projects != null && (!Array.isArray(projects) || projects.some((p) => typeof p !== "string" || !p))) {
    errors.push({ field: "projects", message: "Projects must be wikilinks." });
  }
  if (Array.isArray(projects) && projects.length > 1) {
    errors.push({ field: "projects", message: "A task can belong to at most one project." });
  }
  if (input.area != null && (typeof input.area !== "string" || !input.area.trim())) {
    errors.push({ field: "area", message: "An area must be a wikilink." });
  }
  if (input.client != null && (typeof input.client !== "string" || !input.client.trim())) {
    errors.push({ field: "client", message: "A client must be a wikilink." });
  }
  if (input.recurrence != null) {
    const rule = String(input.recurrence).trim();
    if (!rule || !/FREQ=/i.test(rule)) {
      errors.push({
        field: "recurrence",
        message: "Recurrence must be an RRULE containing FREQ.",
      });
    }
  }
  errors.push(...findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

module.exports = {
  STATUSES,
  STATUS_VALUES,
  isStatus,
  isTerminalStatus,
  resolveCreationStatus,
  validateTaskInput,
  findTemplateDelimiters,
};
