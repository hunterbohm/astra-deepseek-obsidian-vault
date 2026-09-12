"use strict";

/**
 * Native occurrence helpers (contract C4).
 *
 * TaskNotes owns recurrence: `complete_instances`/`skipped_instances` store
 * occurrence dates, the parent's `scheduled`/`due` fields carry the
 * outstanding occurrence, and `api.recurring.*` performs the native toggle.
 * This module only normalizes the stored values, derives the observable
 * outcome transitions, and labels occurrence identity. It never expands a
 * recurrence rule, so it cannot diverge from the native series.
 */

const dates = require("./dates.js");

const ACTIONS = Object.freeze(["complete", "skip", "undo"]);

/**
 * Normalize one stored instance entry to an occurrence date when it is a
 * usable calendar day. Datetime-prefixed values keep their calendar day;
 * values that do not begin with a valid day are returned as undated, so an
 * imported outcome is never silently dropped or invented as a date.
 * @param {unknown} value
 * @returns {{ date: string | null, raw: string }}
 */
function instanceDate(value) {
  const raw = value == null ? "" : String(value);
  const candidate = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate) && dates.parseDay(candidate)) {
    return { date: candidate, raw };
  }
  return { date: null, raw };
}

/**
 * Split a stored instance list into sorted occurrence dates and undated
 * entries. Duplicate dates collapse to one occurrence; undated entries are
 * preserved verbatim so imported evidence stays distinguishable.
 * @param {unknown} value
 * @returns {{ dates: string[], undated: string[] }}
 */
function instanceDates(value) {
  const list = Array.isArray(value) ? value : value == null ? [] : [value];
  /** @type {string[]} */
  const days = [];
  /** @type {string[]} */
  const undated = [];
  for (const entry of list) {
    const normalized = instanceDate(entry);
    if (normalized.date) days.push(normalized.date);
    else if (normalized.raw.length > 0) undated.push(normalized.raw);
  }
  return { dates: uniqueSorted(days), undated: uniqueSorted(undated) };
}

/**
 * @param {string[]} values
 * @returns {string[]}
 */
function uniqueSorted(values) {
  return Array.from(new Set(values)).sort();
}

/**
 * Outcome state of one task record from its native frontmatter fields.
 * @param {Record<string, unknown> | null | undefined} record frontmatter/task info
 * @returns {{ complete: string[], skipped: string[], undated: { complete: string[], skipped: string[] } }}
 */
function outcomeInstances(record) {
  const source = record || {};
  const complete = instanceDates(source.complete_instances);
  const skipped = instanceDates(source.skipped_instances);
  return {
    complete: complete.dates,
    skipped: skipped.dates,
    undated: { complete: complete.undated, skipped: skipped.undated },
  };
}

/**
 * Observable outcome transitions between two normalized outcome states.
 * Native toggles are single actions: a completion may also clear the same
 * date from skipped, and a skip may also clear it from complete. That paired
 * removal is folded into the single added action instead of recording a
 * second undo transition.
 * @param {{ complete: string[], skipped: string[], undated?: { complete: string[], skipped: string[] } }} before
 * @param {{ complete: string[], skipped: string[], undated?: { complete: string[], skipped: string[] } }} after
 * @returns {Array<{ action: "complete" | "skip" | "undo", occurrenceDate: string | null, undone: "complete" | "skip" | null }>}
 */
function diffInstances(before, after) {
  const beforeComplete = before.complete || [];
  const beforeSkipped = before.skipped || [];
  const afterComplete = after.complete || [];
  const afterSkipped = after.skipped || [];
  const addedComplete = afterComplete.filter((day) => !beforeComplete.includes(day));
  const addedSkipped = afterSkipped.filter((day) => !beforeSkipped.includes(day));
  const removedComplete = beforeComplete.filter((day) => !afterComplete.includes(day));
  const removedSkipped = beforeSkipped.filter((day) => !afterSkipped.includes(day));

  /** @type {Array<{ action: "complete" | "skip" | "undo", occurrenceDate: string | null, undone: "complete" | "skip" | null }>} */
  const transitions = [];
  for (const day of addedComplete) {
    transitions.push({ action: "complete", occurrenceDate: day, undone: null });
  }
  for (const day of addedSkipped) {
    transitions.push({ action: "skip", occurrenceDate: day, undone: null });
  }
  for (const day of removedComplete) {
    if (addedSkipped.includes(day)) continue;
    transitions.push({ action: "undo", occurrenceDate: day, undone: "complete" });
  }
  for (const day of removedSkipped) {
    if (addedComplete.includes(day)) continue;
    transitions.push({ action: "undo", occurrenceDate: day, undone: "skip" });
  }

  const beforeUndated = (before.undated || { complete: [], skipped: [] });
  const afterUndated = (after.undated || { complete: [], skipped: [] });
  for (const raw of afterUndated.complete || []) {
    if ((beforeUndated.complete || []).includes(raw)) continue;
    transitions.push({ action: "complete", occurrenceDate: null, undone: null });
  }
  for (const raw of afterUndated.skipped || []) {
    if ((beforeUndated.skipped || []).includes(raw)) continue;
    transitions.push({ action: "skip", occurrenceDate: null, undone: null });
  }
  for (const raw of beforeUndated.complete || []) {
    if ((afterUndated.complete || []).includes(raw)) continue;
    transitions.push({ action: "undo", occurrenceDate: null, undone: "complete" });
  }
  for (const raw of beforeUndated.skipped || []) {
    if ((afterUndated.skipped || []).includes(raw)) continue;
    transitions.push({ action: "undo", occurrenceDate: null, undone: "skip" });
  }
  return transitions;
}

/**
 * Whether an occurrence date currently carries an outcome in one state.
 * @param {{ complete: string[], skipped: string[] }} state
 * @param {string} occurrenceDate
 * @returns {{ complete: boolean, skipped: boolean }}
 */
function occurrenceOutcome(state, occurrenceDate) {
  const day = String(occurrenceDate);
  return {
    complete: (state.complete || []).includes(day),
    skipped: (state.skipped || []).includes(day),
  };
}

/**
 * Occurrence identity for one task record. `date` is the parent's stored
 * outstanding occurrence (its `scheduled` day); no series expansion happens
 * here, so a row only advertises what TaskNotes actually persists.
 * @param {Record<string, unknown> | null | undefined} record
 * @param {{ dayOf?: (value: string) => string | null } | null} [clock]
 * @returns {{ date: string | null, complete: boolean, skipped: boolean, anchor: "scheduled" | "completion", undated: { complete: string[], skipped: string[] } } | null}
 */
function occurrenceIdentity(record, clock) {
  const source = record || {};
  if (source.recurrence == null || source.recurrence === "") return null;
  const state = outcomeInstances(source);
  let day = null;
  const scheduled = source.scheduled;
  if (scheduled != null && String(scheduled) !== "") {
    const text = String(scheduled);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) day = text;
    else if (clock && typeof clock.dayOf === "function") {
      const converted = clock.dayOf(text);
      if (converted) day = String(converted).slice(0, 10);
    }
    if (!day) day = text.slice(0, 10);
  }
  const outcome = occurrenceOutcome(state, day || "");
  return {
    date: day,
    complete: !!day && outcome.complete,
    skipped: !!day && outcome.skipped,
    anchor: source.recurrence_anchor === "completion" ? "completion" : "scheduled",
    undated: state.undated,
  };
}

/**
 * A usable RRULE string for capture/edit input. Empty input means "no
 * recurrence"; anything else must be an RRULE that TaskNotes can parse
 * (the presence of FREQ is the supported minimum check).
 * @param {unknown} value
 * @returns {{ ok: boolean, value: string | null, message?: string }}
 */
function normalizeRecurrenceInput(value) {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, value: null, message: "Recurrence must be an RRULE string." };
  }
  const text = value.trim();
  if (!text) return { ok: false, value: null, message: "Recurrence cannot be empty." };
  if (!/FREQ=/i.test(text)) {
    return {
      ok: false,
      value: null,
      message: "Recurrence must be an RRULE containing FREQ.",
    };
  }
  return { ok: true, value: text };
}

module.exports = {
  ACTIONS,
  instanceDate,
  instanceDates,
  outcomeInstances,
  diffInstances,
  occurrenceOutcome,
  occurrenceIdentity,
  normalizeRecurrenceInput,
};
