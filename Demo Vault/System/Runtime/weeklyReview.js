"use strict";

/**
 * Guided weekly review (ticket 13, contracts C2/C5/C8).
 *
 * This module is pure: it holds the eight-key checklist contract, the
 * Sunday-through-Saturday windows, the completion-week interpretation of
 * ticket 03 outcome evidence, and the ordered list/query descriptors the
 * review tabs consume. It never reads or writes the vault and never mutates a
 * task; the workflow supplies records and persists the results.
 *
 * C8 fixes the exact keys, labels, and tab grouping below. The checklist is
 * stored per written weekly record under one `review_progress` mapping; a
 * missing key means unchecked. Clear and Review always describe current
 * commitments (today's clock) even when an older written week is selected;
 * Reflect uses the selected week; Plan describes the following week plus live
 * Someday/Maybe work.
 */

const dates = require("./dates.js");
const schemas = require("./schemas.js");

const REVIEW_PROGRESS_FIELD = "review_progress";
const REVIEW_PAGE_PATH = "Weekly Review.md";
const REVIEW_VIEW_REFERENCE = "System/Views/weekly-review";

/**
 * @typedef {{ key: string, label: string, tab: string }} ChecklistItem
 */

/**
 * The eight stable checklist keys, in the C8 order. Two short items belong to
 * each review tab.
 * @type {ReadonlyArray<ChecklistItem>}
 */
const CHECKLIST_ITEMS = Object.freeze([
  { key: "clear_tasks", label: "Clarify task Inbox", tab: "clear" },
  { key: "clear_notes", label: "Process note Inbox", tab: "clear" },
  { key: "review_dates_waiting", label: "Review Overdue and Waiting", tab: "review" },
  {
    key: "review_projects_areas_clients",
    label: "Review projects, areas, and clients",
    tab: "review",
  },
  { key: "reflect_wins", label: "Record wins", tab: "reflect" },
  { key: "reflect_lessons", label: "Record lessons / adjustments", tab: "reflect" },
  { key: "plan_priorities", label: "Choose next week's priorities", tab: "plan" },
  { key: "plan_dates", label: "Review next week's dates", tab: "plan" },
]);

const CHECKLIST_KEYS = Object.freeze(CHECKLIST_ITEMS.map((item) => item.key));

/**
 * The four guided tabs, with their two checklist keys each.
 * @type {ReadonlyArray<{ id: string, label: string, keys: string[] }>}
 */
const REVIEW_TABS = Object.freeze([
  { id: "clear", label: "Clear", keys: ["clear_tasks", "clear_notes"] },
  {
    id: "review",
    label: "Review",
    keys: ["review_dates_waiting", "review_projects_areas_clients"],
  },
  { id: "reflect", label: "Reflect", keys: ["reflect_wins", "reflect_lessons"] },
  { id: "plan", label: "Plan", keys: ["plan_priorities", "plan_dates"] },
]);

const TAB_IDS = Object.freeze(REVIEW_TABS.map((tab) => tab.id));

/** @param {unknown} tabId */
function isReviewTab(tabId) {
  return TAB_IDS.includes(String(tabId));
}

/** @param {unknown} key */
function checklistItem(key) {
  return CHECKLIST_ITEMS.find((item) => item.key === String(key)) || null;
}

/** @param {unknown} tabId */
function checklistItemsForTab(tabId) {
  return CHECKLIST_ITEMS.filter((item) => item.tab === String(tabId));
}

/**
 * Read one stored `review_progress` mapping. Missing or non-boolean keys are
 * unchecked; unknown keys are preserved by applyReviewProgress but not
 * interpreted here.
 * @param {unknown} value
 * @returns {{ progress: Record<string, boolean>, missing: string[], malformed: boolean }}
 */
function normalizeReviewProgress(value) {
  const malformed =
    value != null && (typeof value !== "object" || Array.isArray(value) || value instanceof Date);
  const source =
    malformed || value == null
      ? /** @type {Record<string, unknown>} */ ({})
      : /** @type {Record<string, unknown>} */ (value);
  /** @type {Record<string, boolean>} */
  const progress = {};
  /** @type {string[]} */
  const missing = [];
  for (const key of CHECKLIST_KEYS) {
    const has = Object.prototype.hasOwnProperty.call(source, key);
    if (!has || typeof source[key] !== "boolean") {
      progress[key] = false;
      missing.push(key);
    } else {
      progress[key] = source[key] === true;
    }
  }
  return { progress, missing, malformed };
}

/**
 * The full mapping for a record, with every C8 key present and missing keys
 * defaulting to unchecked. Existing booleans and unknown keys are preserved,
 * so initialization never overwrites writing or existing progress (C8).
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function initializeReviewProgress(value) {
  const { malformed, progress } = normalizeReviewProgress(value);
  if (malformed || value == null || typeof value !== "object" || Array.isArray(value)) {
    return Object.assign({}, progress);
  }
  return Object.assign({}, /** @type {Record<string, unknown>} */ (value), progress);
}

/**
 * Tick or untick one checklist key for a week. The caller writes the returned
 * mapping onto that week's weekly record; this function never derives state
 * from another week.
 * @param {unknown} value current `review_progress` mapping
 * @param {unknown} key
 * @param {unknown} next boolean
 * @returns {{ ok: true, progress: Record<string, unknown>, key: string, value: boolean } | { ok: false, reason: string }}
 */
function applyReviewProgress(value, key, next) {
  const item = checklistItem(key);
  if (!item) return { ok: false, reason: "unknown-key" };
  const progress = initializeReviewProgress(value);
  const resolved = next === true;
  progress[item.key] = resolved;
  return { ok: true, progress, key: item.key, value: resolved };
}

/**
 * Current checked state for one key from a stored mapping.
 * @param {unknown} value
 * @param {unknown} key
 */
function isChecked(value, key) {
  const item = checklistItem(key);
  if (!item) return false;
  return normalizeReviewProgress(value).progress[item.key] === true;
}

/**
 * The seven days of a Sunday-start week.
 * @param {unknown} weekStart
 * @returns {string[]}
 */
function daysInWeek(weekStart) {
  const start =
    typeof weekStart === "string" && dates.parseDay(weekStart) ? weekStart : null;
  if (!start || dates.weekStart(start) !== start) return [];
  /** @type {string[]} */
  const days = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const day = dates.addDays(start, offset);
    if (day) days.push(day);
  }
  return days;
}

/** @param {unknown} weekStart @returns {string | null} the Saturday */
function weekEnd(weekStart) {
  const start =
    typeof weekStart === "string" && dates.parseDay(weekStart) ? weekStart : null;
  if (!start || dates.weekStart(start) !== start) return null;
  return dates.addDays(start, 6);
}

/**
 * @param {unknown} day
 * @param {unknown} weekStart
 * @returns {boolean} true when the calendar day falls in the Sunday-Saturday week
 */
function weekContains(day, weekStart) {
  const value = typeof day === "string" && dates.parseDay(day) ? day : null;
  const start =
    typeof weekStart === "string" && dates.parseDay(weekStart) ? weekStart : null;
  if (!value || !start || dates.weekStart(start) !== start) return false;
  const end = dates.addDays(start, 6);
  return end !== null && value >= start && value <= end;
}

/**
 * Resolve the review windows. The selected week is a Sunday identity; a
 * selected week that is not written yet still resolves so the checklist can be
 * initialized on its record. Clear/Review use `referenceDay`; Reflect uses the
 * selected week; Plan uses the following week.
 * @param {unknown} referenceDay
 * @param {unknown} [selectedWeekStart]
 * @returns {null | {
 *   referenceDay: string,
 *   currentWeekStart: string,
 *   selectedWeekStart: string,
 *   selectedWeekEnd: string,
 *   followingWeekStart: string,
 *   followingWeekEnd: string,
 *   selectedLabel: string | null,
 *   followingLabel: string | null,
 *   selectedDays: string[],
 *   selectedIsCurrent: boolean
 * }}
 */
function reviewRanges(referenceDay, selectedWeekStart) {
  if (typeof referenceDay !== "string" || !dates.parseDay(referenceDay)) return null;
  const day = referenceDay;
  const currentWeekStart = dates.weekStart(day);
  if (!currentWeekStart) return null;
  const requested =
    typeof selectedWeekStart === "string" && dates.parseDay(selectedWeekStart)
      ? dates.weekStart(selectedWeekStart)
      : null;
  const selected = requested || currentWeekStart;
  const selectedWeekEnd = dates.addDays(selected, 6);
  const followingWeekStart = dates.addDays(selected, 7);
  const followingWeekEnd = dates.addDays(followingWeekStart, 6);
  if (!selectedWeekEnd || !followingWeekStart || !followingWeekEnd) return null;
  return {
    referenceDay: day,
    currentWeekStart,
    selectedWeekStart: selected,
    selectedWeekEnd,
    followingWeekStart,
    followingWeekEnd,
    selectedLabel: dates.formatWeekRange(selected),
    followingLabel: dates.formatWeekRange(followingWeekStart),
    selectedDays: daysInWeek(selected),
    selectedIsCurrent: selected === currentWeekStart,
  };
}

/**
 * Device-zone calendar day for a stored date or timed instant (C5). A
 * date-only value is already a calendar date. A timed instant keeps its stored
 * offset, so its day membership must be resolved through the injected device
 * clock, never by slicing the timestamp prefix: `2026-09-13T00:30+02:00` is
 * Saturday `2026-09-12` in Chicago. Without a resolver a timed value is
 * unknown rather than silently mis-assigned.
 * @param {unknown} value
 * @param {((value: string) => string | null) | undefined} [dayOf]
 * @returns {string | null}
 */
function normalizeDay(value, dayOf) {
  if (value == null || value === "") return null;
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return dates.parseDay(text) ? text : null;
  if (typeof dayOf === "function") {
    const resolved = dayOf(text);
    if (resolved == null) return null;
    const day = String(resolved).slice(0, 10);
    return dates.parseDay(day) ? day : null;
  }
  return null;
}

/**
 * Local calendar day from a durable evidence stamp through the device zone.
 * @param {unknown} value
 * @param {((value: string) => string | null) | undefined} [dayOf]
 * @returns {string | null}
 */
function dayFromStamp(value, dayOf) {
  return normalizeDay(value, dayOf);
}

/** @param {unknown} status */
function statusLabel(status) {
  const entry = schemas.STATUSES.find((candidate) => candidate.value === String(status));
  return entry ? entry.label : status == null || status === "" ? "Unknown" : String(status);
}

/**
 * @typedef {object} ReflectRow
 * @property {string} taskId
 * @property {string} title
 * @property {string | null} path
 * @property {string | null} occurrenceDate
 * @property {"complete" | "skip"} action
 * @property {string | null} performedAt
 * @property {string | null} performedDay
 * @property {string | null} observedAt
 * @property {string | null} completionDay
 * @property {string | null} currentStatus
 * @property {string} currentStatusLabel
 * @property {boolean} recurring
 * @property {boolean} reopened
 * @property {boolean} undated
 */

/**
 * @typedef {object} ReflectGroups
 * @property {string} weekStart
 * @property {string} weekEnd
 * @property {ReflectRow[]} confirmed
 * @property {ReflectRow[]} observed
 * @property {ReflectRow[]} dateUnavailable
 * @property {ReflectRow[]} skipped
 * @property {ReflectRow[]} outsideWeek
 * @property {{ confirmed: number, observed: number, dateUnavailable: number, skipped: number }} counts
 */

/**
 * Group ticket 03 outcome evidence for the Reflect tab (C4/C8).
 *
 * Completion week is the week work was actually completed:
 * - a known `performed_at` day, resolved in the device zone, is the completion
 *   day; a late old occurrence therefore lands in the week it was actually
 *   completed;
 * - observed-only transitions have no action time and are never assigned to a
 *   week by their occurrence date;
 * - pre-existing/undated completions are shown separately from date-confirmed
 *   results;
 * - skip is not a completion and is returned in its own group;
 * - every recorded completion event is retained. A completion that was later
 *   reopened still appears for the week it was completed and carries the
 *   task's current status, instead of the whole history collapsing to the
 *   latest occurrence transition.
 *
 * @param {{
 *   evidence?: Array<Record<string, any>> | null,
 *   tasks?: Array<Record<string, any>> | null,
 *   weekStart?: unknown,
 *   dayOf?: ((value: string) => string | null) | null
 * }} [input]
 * @returns {ReflectGroups}
 */
function reflectGroups(input = {}) {
  const start =
    typeof input.weekStart === "string" && dates.parseDay(input.weekStart)
      ? input.weekStart
      : "";
  const end = start ? dates.addDays(start, 6) : null;
  const dayOf = typeof input.dayOf === "function" ? input.dayOf : undefined;
  const evidence = Array.isArray(input.evidence) ? input.evidence : [];
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];

  /** @type {Map<string, Record<string, any>>} */
  const taskById = new Map();
  for (const task of tasks) {
    if (task && task.id) taskById.set(String(task.id), task);
  }

  // Evidence is append-only. Deduplicate by durable entry id, then order by
  // observation time (then id) so each task/occurrence history is read in the
  // order the transitions were actually recorded.
  const seen = new Set();
  /** @type {Array<Record<string, any>>} */
  const ordered = [];
  for (const entry of evidence) {
    if (!entry || !entry.taskId) continue;
    if (entry.id != null) {
      const id = String(entry.id);
      if (seen.has(id)) continue;
      seen.add(id);
    }
    ordered.push(entry);
  }
  ordered.sort((a, b) => {
    const aAt = String(a.observedAt || "");
    const bAt = String(b.observedAt || "");
    if (aAt !== bAt) return aAt < bAt ? -1 : 1;
    return String(a.id || "").localeCompare(String(b.id || ""));
  });

  /** @param {Record<string, any>} entry */
  function identityOf(entry) {
    return String(entry.taskId || "") + "\u0000" + String(entry.occurrenceDate || "undated");
  }

  /** @type {Map<string, Array<Record<string, any>>>} */
  const byIdentity = new Map();
  for (const entry of ordered) {
    const identity = identityOf(entry);
    const list = byIdentity.get(identity) || [];
    list.push(entry);
    byIdentity.set(identity, list);
  }

  /** @param {Record<string, any>} entry @param {boolean} reopened @returns {ReflectRow} */
  function buildRow(entry, reopened) {
    const taskId = String(entry.taskId);
    const task = taskById.get(taskId) || null;
    const performedAt = entry.performedAt ? String(entry.performedAt) : null;
    const performedDay = dayFromStamp(performedAt, dayOf);
    const currentStatus = task && task.status != null ? String(task.status) : null;
    return {
      taskId,
      title: task && task.title ? String(task.title) : "",
      path: task && task.path ? String(task.path) : null,
      occurrenceDate: entry.occurrenceDate ? String(entry.occurrenceDate) : null,
      action: entry.action === "skip" ? "skip" : "complete",
      performedAt,
      performedDay,
      observedAt: entry.observedAt ? String(entry.observedAt) : null,
      completionDay: performedDay,
      currentStatus,
      currentStatusLabel: statusLabel(currentStatus),
      recurring: !!(task && task.recurring) || !!entry.occurrenceDate,
      reopened,
      undated: !entry.occurrenceDate,
    };
  }

  /** @type {ReflectRow[]} */
  const confirmed = [];
  /** @type {ReflectRow[]} */
  const observed = [];
  /** @type {ReflectRow[]} */
  const dateUnavailable = [];
  /** @type {ReflectRow[]} */
  const outsideWeek = [];
  /** @type {ReflectRow[]} */
  const skipped = [];

  for (const list of byIdentity.values()) {
    list.forEach((entry, index) => {
      const next = list[index + 1] || null;
      const reopened = !!next && next.action === "undo";
      if (entry.action === "complete") {
        const row = buildRow(entry, reopened);
        if (row.performedDay) {
          if (start && end && row.performedDay >= start && row.performedDay <= end) {
            confirmed.push(row);
          } else {
            outsideWeek.push(row);
          }
        } else if (entry.source === "pre-existing") {
          // A pre-existing occurrence was observed without any action time;
          // its occurrence date is not completion evidence (C4).
          dateUnavailable.push(row);
        } else if (row.occurrenceDate) {
          // Observed-only: recorded, but not assigned to a week by occurrence
          // date.
          observed.push(row);
        } else {
          dateUnavailable.push(row);
        }
      } else if (entry.action === "skip") {
        skipped.push(buildRow(entry, false));
      }
    });
  }

  /** @param {ReflectRow} a @param {ReflectRow} b */
  const byCompletion = (a, b) =>
    String(a.completionDay || a.observedAt || "").localeCompare(
      String(b.completionDay || b.observedAt || "")
    ) ||
    String(a.title).localeCompare(String(b.title)) ||
    a.taskId.localeCompare(b.taskId);
  const byObserved = (a, b) =>
    String(b.observedAt || "").localeCompare(String(a.observedAt || "")) ||
    String(a.title).localeCompare(String(b.title)) ||
    a.taskId.localeCompare(b.taskId);

  confirmed.sort(byCompletion);
  outsideWeek.sort(byCompletion);
  observed.sort(byObserved);
  dateUnavailable.sort(byObserved);
  skipped.sort(byObserved);

  return {
    weekStart: start,
    weekEnd: end || "",
    confirmed,
    observed,
    dateUnavailable,
    skipped,
    outsideWeek,
    counts: {
      confirmed: confirmed.length,
      observed: observed.length,
      dateUnavailable: dateUnavailable.length,
      skipped: skipped.length,
    },
  };
}

/**
 * One shared-review list section. `kind` selects the renderer family; a
 * `task-list` section is rendered by the one shared task-list engine, never a
 * second copy.
 * @typedef {object} ReviewSection
 * @property {string} id
 * @property {string} label
 * @property {"task-list" | "note-inbox" | "entity-list" | "reflect-evidence" | "journal-range"} kind
 * @property {string} [view] shared query view for task-list/entity-list sections
 * @property {Record<string, unknown>} [options]
 * @property {string} [filter] named pure row filter for a task-list section
 * @property {"default" | "upcoming"} [sort] shared ordering hint for a task-list section
 */

/**
 * The task-list sections per tab. `clear` and `review` are current-commitment
 * lists; `plan` uses the following-week window. `reflect` has no task list.
 * @param {unknown} tabId
 * @param {ReturnType<typeof reviewRanges>} [ranges]
 * @returns {ReviewSection[]}
 */
function taskSections(tabId, ranges) {
  const tab = String(tabId);
  if (tab === "clear") {
    return [
      {
        id: "task-inbox",
        label: "Task Inbox",
        kind: "task-list",
        view: "inbox",
        filter: "none",
      },
    ];
  }
  if (tab === "review") {
    return [
      {
        id: "overdue",
        label: "Overdue",
        kind: "task-list",
        view: "overdue",
        filter: "none",
      },
      {
        id: "waiting",
        label: "Waiting",
        kind: "task-list",
        view: "waiting",
        filter: "none",
      },
      {
        id: "project-next-actions",
        label: "Next Actions",
        kind: "task-list",
        view: "next-actions",
        filter: "project-next-actions",
      },
    ];
  }
  if (tab === "plan") {
    // Plan is scoped to the selected week's following Sunday-Saturday range,
    // not to today: an older written week still shows the next-week work that
    // belonged to it. The shared full unfinished-record set is filtered here,
    // so both a scheduled and a genuine deadline inside the range qualify and
    // timed values resolve through the device zone. Someday/Maybe is the live
    // shared list. C8 defines no other Plan section.
    return [
      {
        id: "plan-next-week",
        label: "Next week",
        kind: "task-list",
        view: "all",
        filter: "following-week",
        sort: "upcoming",
      },
      {
        id: "plan-deadlines",
        label: "Deadlines",
        kind: "task-list",
        view: "all",
        filter: "following-week-deadlines",
        sort: "upcoming",
      },
      {
        id: "plan-someday",
        label: "Someday/Maybe",
        kind: "task-list",
        view: "someday",
        filter: "none",
      },
    ];
  }
  return [];
}

/**
 * Every section for a tab, in order, including the non-task lists.
 * @param {unknown} tabId
 * @param {ReturnType<typeof reviewRanges>} [ranges]
 * @returns {ReviewSection[]}
 */
function reviewSections(tabId, ranges) {
  const tab = String(tabId);
  const sections = taskSections(tab, ranges);
  if (tab === "clear") {
    sections.push({ id: "note-inbox", label: "Note Inbox", kind: "note-inbox" });
  } else if (tab === "review") {
    sections.push({
      id: "projects-areas-clients",
      label: "Projects, areas, and clients",
      kind: "entity-list",
      view: "context-options",
      options: { unscoped: true },
    });
  } else if (tab === "reflect") {
    sections.push({ id: "completed", label: "Completed work", kind: "reflect-evidence" });
    sections.push({ id: "journal", label: "Journal", kind: "journal-range" });
  }
  return sections;
}

/** @param {unknown} sectionId @param {unknown} tabId */
function taskSection(tabId, sectionId) {
  return taskSections(tabId, null).find((section) => section.id === String(sectionId)) || null;
}

/**
 * Apply one named row filter for a shared review section. `none` preserves the
 * shared query order exactly. The following-week filters match on either
 * triggering date, so a task scheduled today with a deadline in the following
 * week (or the reverse) is still shown for that week. C8 defines no filter
 * beyond these for the review's Plan/Review lists.
 * @param {unknown} filter
 * @param {Array<Record<string, any>>} rows
 * @param {ReturnType<typeof reviewRanges>} [ranges]
 * @param {{ dayOf?: ((value: string) => string | null) | null }} [options]
 * @returns {Array<Record<string, any>>}
 */
function filterRows(filter, rows, ranges, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const name = String(filter || "none");
  const dayOf = typeof options.dayOf === "function" ? options.dayOf : undefined;
  if (name === "none") return list.slice();
  if (name === "project-next-actions") {
    return list.filter((row) => Array.isArray(row.projects) && row.projects.length > 0);
  }
  if (!ranges) return list.slice();
  /** @param {Record<string, any>} row @param {unknown} value */
  const inFollowingWeek = (row, value) => {
    const day = normalizeDay(value, dayOf);
    return !!day && weekContains(day, ranges.followingWeekStart);
  };
  if (name === "following-week") {
    return list.filter(
      (row) => inFollowingWeek(row, row && row.scheduled) || inFollowingWeek(row, row && row.due)
    );
  }
  if (name === "following-week-deadlines") {
    return list.filter((row) => inFollowingWeek(row, row && row.due));
  }
  if (name === "deadlines") {
    return list.filter((row) => !!normalizeDay(row && row.due, dayOf));
  }
  return list.slice();
}

/**
 * Build the pure review model the shared reviewer renders: the week selector,
 * the four tabs, the selected week's checklist, and the tab's sections. The
 * caller supplies the written weeks, the selected week, and the selected
 * week's stored progress.
 * @param {{
 *   referenceDay: string,
 *   selectedWeekStart?: unknown,
 *   weeks?: Array<Record<string, any>> | null,
 *   activeTab?: unknown,
 *   progress?: unknown
 * }} input
 */
function reviewModel(input) {
  const ranges = reviewRanges(input.referenceDay, input.selectedWeekStart);
  if (!ranges) return null;
  const weeks = Array.isArray(input.weeks) ? input.weeks : [];
  const selectedRow =
    weeks.find((row) => String(row.week_start) === ranges.selectedWeekStart) || null;
  const activeTab = isReviewTab(input.activeTab) ? String(input.activeTab) : "clear";
  const normalized = normalizeReviewProgress(input.progress);
  return {
    referenceDay: ranges.referenceDay,
    ranges,
    weeks: weeks.map((row) => ({
      id: row.id != null ? String(row.id) : null,
      path: row.path != null ? String(row.path) : null,
      week_start: String(row.week_start),
      title: row.title != null ? String(row.title) : null,
      label: dates.formatWeekRange(row.week_start),
      selected: String(row.week_start) === ranges.selectedWeekStart,
    })),
    selectedWeekStart: ranges.selectedWeekStart,
    selectedWeekExists: !!selectedRow,
    selectedWeekPath: selectedRow ? String(selectedRow.path) : null,
    selectedWeekTitle: selectedRow && selectedRow.title ? String(selectedRow.title) : null,
    activeTab,
    tabs: REVIEW_TABS.map((tab) =>
      Object.assign({}, tab, { active: tab.id === activeTab, items: checklistItemsForTab(tab.id) })
    ),
    checklist: CHECKLIST_ITEMS.map((item) => ({
      key: item.key,
      label: item.label,
      tab: item.tab,
      checked: normalized.progress[item.key] === true,
    })),
    progressMissing: normalized.missing,
    progressMalformed: normalized.malformed,
    sections: reviewSections(activeTab, ranges),
  };
}

module.exports = {
  REVIEW_PROGRESS_FIELD,
  REVIEW_PAGE_PATH,
  REVIEW_VIEW_REFERENCE,
  CHECKLIST_ITEMS,
  CHECKLIST_KEYS,
  REVIEW_TABS,
  TAB_IDS,
  isReviewTab,
  checklistItem,
  checklistItemsForTab,
  normalizeReviewProgress,
  initializeReviewProgress,
  applyReviewProgress,
  isChecked,
  daysInWeek,
  weekEnd,
  weekContains,
  reviewRanges,
  normalizeDay,
  dayFromStamp,
  statusLabel,
  reflectGroups,
  taskSections,
  reviewSections,
  taskSection,
  filterRows,
  reviewModel,
};
