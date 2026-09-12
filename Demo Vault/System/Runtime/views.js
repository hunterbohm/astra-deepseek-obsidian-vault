"use strict";

const taskViews = require("./taskViews.js");

/**
 * Generated task view files (contract C7). Native TaskNotes embeds keep their
 * own actions, but membership is gated by an allowlist of initialized record
 * paths generated from the shared readiness predicate and shared selectors.
 * The `.base` files are derived artifacts under System/Views and are rewritten
 * only when their content changes.
 */

/** @param {string} value */
function quote(value) {
  return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/**
 * Bases filter expression matching exactly the initialized task paths.
 * @param {string[]} paths sorted vault paths
 */
function allowlistExpression(paths) {
  if (paths.length === 0) return "false";
  return "[" + paths.map(quote).join(", ") + "].contains(file.path)";
}

// Rendered fields only; title and id stay available for sorting without
// duplicating the file name, title, and UUID in every task card.
const ORDER = [
  "formula.Status",
  "status",
  "priority",
  "due",
  "scheduled",
  "projects",
  "contexts",
  "tags",
];

const SORT = [
  "      - column: formula.attentionDate",
  "        direction: ASC",
  "      - column: title",
  "        direction: ASC",
  "      - column: id",
  "        direction: ASC",
].join("\n");

// Upcoming orders by its earliest triggering future calendar day (contract C5),
// so a past schedule never outranks a sooner future deadline and a timed value
// on today is not counted as future. The shared selector returns the same
// day-normalized value as `upcomingDate` for live membership comparison.
const UPCOMING_SORT = [
  "      - column: formula.upcomingDate",
  "        direction: ASC",
  "      - column: title",
  "        direction: ASC",
  "      - column: id",
  "        direction: ASC",
].join("\n");

const UPCOMING_FORMULA =
  "  upcomingDate: 'if(scheduled.isEmpty() == false && date(scheduled).format(\"YYYY-MM-DD\") > today().format(\"YYYY-MM-DD\"), if(due.isEmpty() == false && date(due).format(\"YYYY-MM-DD\") > today().format(\"YYYY-MM-DD\"), if(date(scheduled).format(\"YYYY-MM-DD\") < date(due).format(\"YYYY-MM-DD\"), date(scheduled).format(\"YYYY-MM-DD\"), date(due).format(\"YYYY-MM-DD\")), date(scheduled).format(\"YYYY-MM-DD\")), if(due.isEmpty() == false && date(due).format(\"YYYY-MM-DD\") > today().format(\"YYYY-MM-DD\"), date(due).format(\"YYYY-MM-DD\"), formula.attentionDate))'";

const FORMULAS = [
  "  unfinished: 'status != \"completed\" && status != \"cancelled\"'",
  "  overdueScheduled: 'scheduled.isEmpty() == false && date(scheduled) < today()'",
  "  overdueDue: 'due.isEmpty() == false && date(due) < today()'",
  "  isOverdue: 'formula.unfinished && (formula.overdueScheduled || formula.overdueDue)'",
  "  scheduledToday: 'scheduled.isEmpty() == false && date(scheduled).format(\"YYYY-MM-DD\") == today().format(\"YYYY-MM-DD\")'",
  "  dueToday: 'due.isEmpty() == false && date(due).format(\"YYYY-MM-DD\") == today().format(\"YYYY-MM-DD\")'",
  "  isToday: 'formula.unfinished && (formula.scheduledToday || formula.dueToday) && formula.isOverdue != true'",
  "  attentionDate: 'if(scheduled.isEmpty() == false && due.isEmpty() == false, if(date(scheduled).format(\"YYYY-MM-DD\") < date(due).format(\"YYYY-MM-DD\"), date(scheduled).format(\"YYYY-MM-DD\"), date(due).format(\"YYYY-MM-DD\")), if(scheduled.isEmpty() == false, date(scheduled).format(\"YYYY-MM-DD\"), if(due.isEmpty() == false, date(due).format(\"YYYY-MM-DD\"), due)))'",
  "  Status: 'if(status == \"inbox\", \"Inbox\", if(status == \"planned\", \"Planned\", if(status == \"ready\", \"Ready\", if(status == \"in-progress\", \"In Progress\", if(status == \"waiting\", \"Waiting\", if(status == \"someday\", \"Someday/Maybe\", if(status == \"completed\", \"Completed\", if(status == \"cancelled\", \"Cancelled\", status))))))))'",
].join("\n");

const ORDER_BLOCK = ORDER.map((name) => "      - " + name).join("\n");

/**
 * @param {string} viewName
 * @param {string[]} conditions Bases filter expressions combined with AND
 * @param {{ extraFormulas?: string[], sort?: string }} [options]
 */
function renderViewBody(viewName, conditions, options = {}) {
  const formulas =
    options.extraFormulas && options.extraFormulas.length > 0
      ? FORMULAS + "\n" + options.extraFormulas.join("\n")
      : FORMULAS;
  const lines = [
    "formulas:",
    formulas,
    "views:",
    "  - type: tasknotesTaskList",
    "    name: " + quote(viewName),
    "    filters:",
    "      and:",
  ];
  for (const condition of conditions) {
    lines.push("        - '" + condition.replace(/'/g, "''") + "'");
  }
  lines.push("    order:", ORDER_BLOCK, "    sort:", options.sort || SORT, "");
  return lines.join("\n");
}

/**
 * @param {string} viewName
 * @param {string} condition
 * @param {string} allowlist
 */
function renderView(viewName, condition, allowlist) {
  return renderViewBody(viewName, [
    'list(note["type"]).contains("task")',
    allowlist,
    condition,
  ]);
}
/**
 * @param {string[]} initializedPaths sorted vault paths of initialized tasks
 * @returns {Record<string, string>} path -> file content
 */
function renderTaskViews(initializedPaths) {
  const allowlist = allowlistExpression(initializedPaths);
  return {
    "System/Views/Daily Overdue.base": renderView("Overdue", "formula.isOverdue", allowlist),
    "System/Views/Daily Today.base": renderView("Today", "formula.isToday", allowlist),
  };
}

/**
 * Tasks dashboard Base files: one native task list per named view, with the
 * shared selector's exact path membership as the allowlist (contract C5).
 * @param {Record<string, string[]>} selections view id -> sorted paths
 * @returns {Record<string, string>} path -> file content
 */
function renderTaskViewFiles(selections) {
  /** @type {Record<string, string>} */
  const files = {};
  for (const definition of taskViews.TASK_VIEW_FILES) {
    const paths = Array.isArray(selections[definition.id]) ? selections[definition.id] : [];
    const options =
      definition.id === "upcoming"
        ? { extraFormulas: [UPCOMING_FORMULA], sort: UPCOMING_SORT }
        : undefined;
    files[definition.path] = renderViewBody(
      definition.name,
      ['list(note["type"]).contains("task")', allowlistExpression(paths)],
      options
    );
  }
  return files;
}

/**
 * Dashboard-scoped task views for the Tasks dashboard. Context filters alter
 * these allowlists, which is why they live under the dashboard directory and
 * never change the shared daily Overdue/Today membership used by daily notes.
 * @param {Record<string, string[]>} selections view id -> sorted paths
 * @returns {Record<string, string>} path -> file content
 */
function renderTasksDashboardViews(selections) {
  /** @type {Record<string, string>} */
  const files = {};
  for (const definition of taskViews.TASK_VIEW_FILES) {
    const paths = Array.isArray(selections[definition.id]) ? selections[definition.id] : [];
    const options =
      definition.id === "upcoming"
        ? { extraFormulas: [UPCOMING_FORMULA], sort: UPCOMING_SORT }
        : undefined;
    files[taskViews.dashboardViewPath(taskViews.TASKS_DASHBOARD_ID, definition.id)] =
      renderViewBody(
        definition.name,
        ['list(note["type"]).contains("task")', allowlistExpression(paths)],
        options
      );
  }
  const overduePaths = Array.isArray(selections["today-overdue"])
    ? selections["today-overdue"]
    : [];
  const todayPaths = Array.isArray(selections["today-today"]) ? selections["today-today"] : [];
  files[taskViews.dashboardViewPath(taskViews.TASKS_DASHBOARD_ID, "today-overdue")] = renderView(
    "Overdue",
    "formula.isOverdue",
    allowlistExpression(overduePaths)
  );
  files[taskViews.dashboardViewPath(taskViews.TASKS_DASHBOARD_ID, "today-today")] = renderView(
    "Today",
    "formula.isToday",
    allowlistExpression(todayPaths)
  );
  return files;
}

/**
 * Record dashboard views: one native task list per project/area identity.
 * Membership is the shared selector's exact path list, so native embed
 * membership and shared query results compare equal (contract C7).
 * @param {string} recordId
 * @param {string[]} taskPaths
 */
function renderRecordTaskView(recordId, taskPaths) {
  return renderViewBody(
    "Tasks",
    ['list(note["type"]).contains("task")', allowlistExpression(taskPaths || [])]
  );
}

/**
 * Write rendered files only when their content changed.
 * @param {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void> }} vault
 * @param {Record<string, string>} rendered path -> content
 */
async function publishRendered(vault, rendered) {
  let changed = 0;
  for (const [path, content] of Object.entries(rendered)) {
    const existing = (await vault.exists(path)) ? await vault.read(path) : null;
    if (existing !== content) {
      await vault.write(path, content);
      changed += 1;
    }
  }
  return { changed, published: Object.keys(rendered).length };
}

/**
 * Write the generated view files when their content changed.
 * @param {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void> }} vault
 * @param {string[]} initializedPaths
 * @param {Record<string, string[]>} [selections] Tasks dashboard memberships
 */
async function publishTaskViews(vault, initializedPaths, selections) {
  const rendered = Object.assign(
    renderTaskViews(initializedPaths),
    selections ? renderTaskViewFiles(selections) : {}
  );
  return publishRendered(vault, rendered);
}

/**
 * Publish the Tasks dashboard's own generated views (filters and all tabs).
 * @param {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void> }} vault
 * @param {Record<string, string[]>} selections
 */
async function publishTasksDashboardViews(vault, selections) {
  return publishRendered(vault, renderTasksDashboardViews(selections));
}

/**
 * Publish one generated task view per project/area record.
 * @param {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void> }} vault
 * @param {Record<string, string[]>} selectionsByRecordId record id -> task paths
 */
async function publishRecordTaskViews(vault, selectionsByRecordId) {
  /** @type {Record<string, string>} */
  const rendered = {};
  for (const [recordId, taskPaths] of Object.entries(selectionsByRecordId || {})) {
    rendered[taskViews.recordTaskViewPath(recordId)] = renderRecordTaskView(recordId, taskPaths);
  }
  return publishRendered(vault, rendered);
}

/**
 * Make sure a record's dashboard view exists before its page renders the
 * embed; membership starts empty and is filled by the next refresh.
 * @param {{ exists: (p: string) => Promise<boolean>, write: (p: string, c: string) => Promise<void> }} vault
 * @param {string} recordId
 */
async function ensureRecordTaskView(vault, recordId) {
  const path = taskViews.recordTaskViewPath(recordId);
  if (await vault.exists(path)) return false;
  await vault.write(path, renderRecordTaskView(recordId, []));
  return true;
}

/**
 * Render one native run as a generated TaskNotes Base. The filter binds the
 * exact admitted UUIDs and paths together (a stale file cannot expose a
 * replacement record at the same path) and excludes any row that became
 * recurring, so a one-off run can never render a recurring parent as a
 * native controlled row.
 * @param {{ paths?: string[], ids?: string[], sort?: "upcoming" | "default" }} segment
 */
function renderSegmentView(segment) {
  const paths = Array.isArray(segment && segment.paths) ? segment.paths : [];
  const ids = Array.isArray(segment && segment.ids) ? segment.ids : [];
  const options = segment && segment.sort === "upcoming" ? { sort: UPCOMING_SORT } : undefined;
  const conditions = ['list(note["type"]).contains("task")'];
  if (paths.length > 0) {
    conditions.push(allowlistExpression(paths));
    if (ids.length > 0) {
      conditions.push(
        "[" +
          ids.map(quote).join(", ") +
          '].contains(note["id"])'
      );
    }
    // A row that became recurring is rendered by the shared recurring row
    // instead of a native one-off control.
    conditions.push("recurrence.isEmpty()");
  } else {
    conditions.push("false");
  }
  return renderViewBody("Tasks", conditions, options);
}

/**
 * Publish the hash-keyed native run files. Content is keyed by the run's
 * exact admitted identity, so a stale file is never referenced and an
 * unchanged run is never rewritten.
 * @param {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void> }} vault
 * @param {Record<string, { paths?: string[], ids?: string[], sort?: "upcoming" | "default" }>} segments
 */
async function publishSegments(vault, segments) {
  /** @type {Record<string, string>} */
  const rendered = {};
  for (const [path, segment] of Object.entries(segments || {})) {
    rendered[path] = renderSegmentView(segment || {});
  }
  return publishRendered(vault, rendered);
}

module.exports = {
  renderTaskViews,
  renderTaskViewFiles,
  renderTasksDashboardViews,
  renderRecordTaskView,
  renderSegmentView,
  publishTaskViews,
  publishTasksDashboardViews,
  publishRecordTaskViews,
  publishSegments,
  ensureRecordTaskView,
  allowlistExpression,
};
