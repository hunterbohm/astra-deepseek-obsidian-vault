"use strict";

/**
 * Weekly Review dashboard composition (contract C8).
 *
 * The review page embeds the shared controls view and holds one generated
 * region for the selected tab's sections. Selecting a tab or another written
 * week replaces only that marked region, so the selection is remembered in the
 * page while every list stays a top-level block rendered by one shared view (a
 * Dataview custom view runs in its caller's container, so nested `dv.view`
 * calls would share one container and cannot be composed inside a single view).
 *
 * This module is pure: no vault access, no Obsidian APIs. The workflow owns
 * reading and writing the page.
 */

const review = require("./weeklyReview.js");

const REVIEW_PAGE_PATH = review.REVIEW_PAGE_PATH;
const REGION_START_PREFIX = "<!-- demo:weekly-review:start";
const REGION_END = "<!-- demo:weekly-review:end -->";
const REGION_PATTERN =
  /<!-- demo:weekly-review:start([^>]*)-->[\s\S]*?<!-- demo:weekly-review:end -->/;
const MARKER_PATTERN = /<!-- demo:weekly-review:start([^>]*)-->/;
const UNAVAILABLE_MESSAGE = "Weekly review unavailable.";

const CONTROL_VIEW = "System/Views/weekly-review";
const DASHBOARD_VIEW_PATH = "System/Views/Weekly Review Dashboard.md";
const CONTENT_VIEW = "System/Views/weekly-review-content";
const TASK_LIST_VIEW = "System/Views/task-list";
const TASK_LIST_VIEW_REFERENCE = "System/Views/task-list";

/** Render one JS object literal with JSON-quoted values. */
/** @param {Record<string, unknown>} entries */
function literal(entries) {
  const parts = [];
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined || value === null) continue;
    parts.push(key + ": " + JSON.stringify(value));
  }
  return "{ " + parts.join(", ") + " }";
}

/** @param {string} view @param {Record<string, unknown>} [input] */
function viewBlock(view, input) {
  const call =
    input === undefined
      ? 'await dv.view("' + view + '");'
      : 'await dv.view("' + view + '", ' + literal(input) + ");";
  return ["```dataviewjs", call, "```"].join("\n");
}

/** The shared review controls block (checklist, tabs, week selector). */
function controlsBlock() {
  return viewBlock(CONTROL_VIEW);
}
/**
 * The one block for a review section. Task lists use the single shared
 * task-list engine; everything else uses the review content view. Neither view
 * receives a day: the runtime resolves today at query time (Clear/Review) and
 * the selected written week for the following-week range (Plan/Reflect).
 * @param {import("./weeklyReview.js").ReviewSection} section
 * @param {string} weekStart
 */
function sectionBlock(section, weekStart) {
  if (section.kind === "task-list") {
    return viewBlock(TASK_LIST_VIEW, {
      surface: "review",
      section: section.id,
      weekStart,
      view: section.view || null,
      filter: section.filter || "none",
      sort: section.sort || "default",
    });
  }
  return viewBlock(CONTENT_VIEW, {
    surface: "review-content",
    section: section.id,
    weekStart,
  });
}

/**
 * The generated region for one selection: each section heading and its block.
 * @param {{ tab: string, weekStart: string }} selection
 */
function renderReviewRegion(selection) {
  const ranges = review.reviewRanges(selection.weekStart, selection.weekStart);
  const lines = [
    REGION_START_PREFIX + " tab=" + selection.tab + " week=" + selection.weekStart + " -->",
  ];
  const sections = ranges ? review.reviewSections(selection.tab, ranges) : [];
  for (const section of sections) {
    lines.push("");
    lines.push("## " + section.label);
    lines.push("");
    lines.push(sectionBlock(section, selection.weekStart));
  }
  lines.push("");
  lines.push(REGION_END);
  return lines.join("\n");
}

/**
 * Read the selected tab and written week from the page's own marker. A missing
 * or malformed marker is a conflict, never permission to regenerate.
 * @param {string} content
 */
function reviewRegionState(content) {
  const match = String(content).match(MARKER_PATTERN);
  if (!match) {
    return {
      state: "conflict",
      error: { code: "missing-review-region", message: UNAVAILABLE_MESSAGE },
    };
  }
  const tabMatch = match[1].match(/\btab=([a-z-]+)/);
  const weekMatch = match[1].match(/\bweek=(\d{4}-\d{2}-\d{2})/);
  if (!tabMatch || !weekMatch || !review.isReviewTab(tabMatch[1])) {
    return {
      state: "conflict",
      error: { code: "unknown-review-region", message: UNAVAILABLE_MESSAGE },
    };
  }
  return {
    state: "success",
    tab: tabMatch[1],
    weekStart: weekMatch[1],
  };
}

/** @param {string} content */
function hasReviewRegion(content) {
  return REGION_PATTERN.test(String(content));
}

/** @param {string} content */
function hasTaskListBlock(content) {
  return String(content).includes(TASK_LIST_VIEW_REFERENCE);
}

/**
 * Validate a requested selection against the real calendar: the week must be a
 * Sunday start and the tab one of the four review tabs. No day is stored: the
 * runtime resolves today at query time.
 * @param {{ tab?: unknown, weekStart?: unknown }} selection
 */
function validateSelection(selection) {
  if (!review.isReviewTab(selection.tab)) return { ok: false, reason: "unknown-tab" };
  const weekStart = review.normalizeDay(selection.weekStart);
  if (!weekStart) return { ok: false, reason: "invalid-week" };
  const ranges = review.reviewRanges(weekStart, weekStart);
  if (!ranges || ranges.selectedWeekStart !== weekStart) {
    return { ok: false, reason: "invalid-week" };
  }
  return {
    ok: true,
    selection: { tab: String(selection.tab), weekStart },
  };
}

/**
 * Replace only the marked region. A missing region or invalid selection is a
 * conflict, not a reason to regenerate the page.
 * @param {string} content
 * @param {{ tab?: unknown, weekStart?: unknown }} selection
 */
function replaceReviewRegion(content, selection) {
  const validated = validateSelection(selection);
  if (!validated.ok) return { ok: false, reason: validated.reason || "invalid-selection" };
  if (!REGION_PATTERN.test(String(content))) {
    return { ok: false, reason: "missing-review-region" };
  }
  const normalized = validated.selection;
  return {
    ok: true,
    content: String(content).replace(REGION_PATTERN, renderReviewRegion(normalized)),
    selection: normalized,
  };
}

module.exports = {
  REVIEW_PAGE_PATH,
  REGION_START_PREFIX,
  REGION_END,
  REGION_PATTERN,
  MARKER_PATTERN,
  UNAVAILABLE_MESSAGE,
  CONTROL_VIEW,
  DASHBOARD_VIEW_PATH,
  CONTENT_VIEW,
  TASK_LIST_VIEW,
  TASK_LIST_VIEW_REFERENCE,
  controlsBlock,
  sectionBlock,
  renderReviewRegion,
  reviewRegionState,
  hasReviewRegion,
  hasTaskListBlock,
  validateSelection,
  replaceReviewRegion,
};
