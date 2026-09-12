"use strict";

const { uuid, shortId } = require("./ids.js");
const dates = require("./dates.js");
const recurrence = require("./recurrence.js");
const taskListModule = require("./taskList.js");
const { buildMetadata } = require("./metadata.js");
const schemas = require("./schemas.js");
const taskSelectors = require("./taskSelectors.js");
const taskViews = require("./taskViews.js");
const views = require("./views.js");
const notes = require("./notes.js");
const projectsModule = require("./projects.js");
const portfolio = require("./portfolio.js");
const resourcesModule = require("./resources.js");
const archiveRecordsModule = require("./archiveRecords.js");
const meetingsModule = require("./meetings.js");
const areasModule = require("./areas.js");
const weeklyReviewModule = require("./weeklyReview.js");
const weeklyReviewFlowModule = require("./weeklyReviewFlow.js");
const archive = require("./archive.js");

/**
 * Shared vault workflow (contract C3). Every creation, period, task change,
 * query, and observation consumer goes through these operations; callers
 * supply explicit input and source context and never a presumed active file.
 *
 * Frontmatter reads use Obsidian's parsed metadata cache, so the vault's own
 * YAML implementation is the authority. Reads and writes are serialized per
 * operation and per record identity.
 */

const MARKER_PATTERN =
  /<!-- demo-template kind=([a-z-]+) version=1 record=([0-9a-fA-F-]{8,}) -->/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE_EMBED_PREFIX = "![[System/Views/";
// Approved C3/C7 exception: live daily task regions now invoke the shared
// task-list view; the past-day sweep must recognise both live forms.
const TASK_LIST_VIEW_REFERENCE = 'System/Views/task-list';

/** @param {string} content */
function hasLiveTaskRegion(content) {
  return (
    content.indexOf(LIVE_EMBED_PREFIX) !== -1 ||
    content.indexOf(TASK_LIST_VIEW_REFERENCE) !== -1
  );
}
const TASKS_REGION_PATTERN =
  /<!-- demo:daily-tasks:start -->[\s\S]*?<!-- demo:daily-tasks:end -->/;
const MISSING_HISTORY_REGION =
  "<!-- demo:daily-tasks:start -->\nNo task history recorded for this day.\n<!-- demo:daily-tasks:end -->";
// A frozen day renders the read-only history view; the marker identifies an
// already-rendered history region so a repeated sweep leaves it untouched.
const HISTORY_REGION_PATTERN = /<!-- demo:history day=(\d{4}-\d{2}-\d{2}) -->/;
/**
 * @param {string} day validated YYYY-MM-DD
 * @returns {string} the frozen-history task region for a past daily note
 */
function historyRegion(day) {
  return [
    "<!-- demo:daily-tasks:start -->",
    "<!-- demo:history day=" + day + " -->",
    "```dataviewjs",
    'await dv.view("System/Views/task-list", { surface: "history", day: "' + day + '" });',
    "```",
    "<!-- demo:daily-tasks:end -->",
  ].join("\n");
}
const REQUIRED_DAILY_SECTIONS = [
  "<!-- demo:daily-tasks:start -->",
  "<!-- demo:daily-tasks:end -->",
  "## scratch",
  "## Created Today",
  ...notes.JOURNAL_REQUIRED_SECTIONS,
];
const REQUIRED_WEEKLY_SECTIONS = [
  "## Wins",
  "## Lessons / adjustments",
  "## Next week's priorities",
];
const REQUIRED_BODY_SECTIONS = {
  daily: REQUIRED_DAILY_SECTIONS,
  weekly: REQUIRED_WEEKLY_SECTIONS,
  task: [],
  meeting: ["## Agenda", "## Notes", "## Decisions", "## Follow-ups"],
};
// Every area record carries the shared area layout from creation (ticket 11
// C7): the reusable view plus its marked tab region. This is checked on the
// creation/resume readiness wait only; legacy areas created before the layout
// are still recognized as areas so the startup migration can upgrade them.
const AREA_REQUIRED_SECTIONS = [
  "![[" + areasModule.AREA_DASHBOARD_VIEW + "]]",
  taskViews.RECORD_REGION_START,
  taskViews.RECORD_REGION_END,
];
/** @param {string} kind @returns {string[]} */
function creationSections(kind) {
  return kind === "area" ? AREA_REQUIRED_SECTIONS : [];
}
const SYSTEM_PATH_PREFIXES = ["System/", ".scratch/", ".obsidian/"];
// Identity resolution covers every user record; planning/tracker material and
// system assets are excluded (C2).
const NON_RECORD_PATH_PREFIXES = ["System/", ".scratch/", ".obsidian/", "build docs/"];
const SYSTEM_TYPES = new Set(["system", "config", "view", "template"]);

const STATE = Object.freeze({
  SUCCESS: "success",
  CANCELLED: "cancelled",
  VALIDATION_ERROR: "validation-error",
  DEPENDENCY_UNAVAILABLE: "dependency-unavailable",
  INITIALIZATION_INCOMPLETE: "initialization-incomplete",
  CONFLICT: "conflict",
  NON_CURRENT_PERIOD_UNAVAILABLE: "non-current-period-unavailable",
});

/**
 * @param {string} state
 * @param {Record<string, unknown>} extra
 * @returns {Record<string, any>}
 */
function result(state, extra) {
  return Object.assign({ state }, extra);
}

/**
 * Normalize a frontmatter date value to a YYYY-MM-DD calendar day in the
 * injected device zone. Date-only values are preserved; timed instants are
 * converted with the clock adapter instead of being string-sliced.
 * @param {unknown} value
 * @param {{ dayOf?: (value: string) => string | null, now?: () => Date }} [clock]
 * @returns {string | null}
 */
function asDay(value, clock) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    const pad = (n) => String(n).padStart(2, "0");
    return value.getFullYear() + "-" + pad(value.getMonth() + 1) + "-" + pad(value.getDate());
  }
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (clock && typeof clock.dayOf === "function") {
    const converted = clock.dayOf(text);
    if (converted) return String(converted).slice(0, 10);
  }
  return text.slice(0, 10);
}

/**
 * A detached `dayOf` reference loses `this`, so adapters that implement the
 * conversion as a clock method (the fixture clock, for one) would read
 * undefined state. Evidence and review grouping always convert through this
 * bound closure instead.
 * @param {{ dayOf?: (value: string) => string | null } | null | undefined} clock
 * @returns {((value: string) => string | null) | undefined}
 */
function clockDayOf(clock) {
  if (!clock || typeof clock.dayOf !== "function") return undefined;
  return (value) => clock.dayOf(String(value));
}

/** @param {unknown} value */
function normalizePlanValue(value) {
  if (value == null || value === "") return null;
  if (Array.isArray(value)) return JSON.stringify(value.map((entry) => String(entry)));
  if (typeof value === "string") return value.trim();
  return value;
}

/**
 * Compare a new submission against the original captured input. Derived
 * defaults (for example the auto status) are compared in canonical form so an
 * identical retry is not treated as changed input.
 * @param {Record<string, any>} stored immutable plan
 * @param {Record<string, any>} incoming
 */
function planInputChanged(stored, incoming) {
  if (!incoming || !stored) return false;
  const base =
    stored.requested && typeof stored.requested === "object" ? stored.requested : stored;
  if (incoming.status !== undefined) {
    const resolved = schemas.resolveCreationStatus({
      status: incoming.status || null,
      scheduled: incoming.scheduled !== undefined ? incoming.scheduled : base.scheduled,
      due: incoming.due !== undefined ? incoming.due : base.due,
      projects: incoming.projects !== undefined ? incoming.projects : base.projects,
    });
    if (String(resolved) !== String(stored.status)) return true;
  }
  const keys = [
    "title",
    "scheduled",
    "due",
    "projects",
    "contacts",
    "meeting",
    "area",
    "client",
    "details",
    "recurrence",
  ];
  return keys.some((key) => {
    // Only fields the caller actually supplied are compared; a retry that
    // repeats the original submission must not be treated as changed input.
    if (incoming[key] === undefined) return false;
    return normalizePlanValue(base[key]) !== normalizePlanValue(incoming[key]);
  });
}

/**
 * @typedef {object} WorkflowDeps
 * @property {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void>, rename: (from: string, to: string) => Promise<void>, ensureFolder: (p: string) => Promise<void>, listFiles: (folder: string) => Promise<string[]>, listMarkdownFiles: () => Promise<string[]>, openFile: (p: string) => Promise<void>, getFrontmatter: (p: string) => Promise<Record<string, unknown> | null>, updateFrontmatter?: (p: string, updater: (frontmatter: Record<string, unknown>) => void) => Promise<void>, resolveLink?: (link: string, sourcePath: string) => Promise<{ state: "found", path: string } | { state: "missing" } | { state: "ambiguous", candidates: string[] }> | { state: "found", path: string } | { state: "missing" } | { state: "ambiguous", candidates: string[] }, recordKind?: (p: string, kind: string) => Promise<void> }} vault
 * @property {{ read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void>, getFrontmatter: (p: string) => Promise<Record<string, unknown> | null>, updateFrontmatter: (p: string, updater: (fm: Record<string, unknown>) => void) => Promise<void>, rename?: (from: string, to: string) => Promise<void>, record?: (key: string, patch: Record<string, any>) => Promise<void>, recordKind?: (p: string, kind: string) => Promise<void>, initializeDocument?: (input: { kind: string, recordId: string, day?: string, timezone?: string }) => Promise<void>, recordCreation?: (input: { kind: string, recordId: string, day?: string, timezone?: string }) => Promise<void> }} [sidecar]
 * @property {{ now: () => Date, day: () => string, dayOf?: (value: string) => string | null, timestamp: () => string, timeZone: () => string }} clock
 * @property {{ periodicNotes: { dailyAvailable: () => boolean, openDaily: () => Promise<{ ok: boolean, error?: string }>, weeklyAvailable: () => boolean, openWeekly: () => Promise<{ ok: boolean, error?: string }>, weekStartOf?: (day: string) => string | null }, tasknotes: { ready: () => Promise<boolean>, create: (data: Record<string, unknown>) => Promise<{ path: string }>, getTask: (path: string) => Promise<unknown>, complete: (path: string, context?: { correlationId?: string }) => Promise<void>, setStatus: (path: string, status: string, context?: { correlationId?: string }) => Promise<void>, setScheduled: (path: string, date: string | null, context?: { correlationId?: string }) => Promise<void>, setDue: (path: string, date: string | null, context?: { correlationId?: string }) => Promise<void>, findPathById: (id: string) => Promise<{ state: "found" | "missing" | "conflict", path?: string, paths?: string[] }>, toggleCompleteInstance?: (path: string, date: string, context?: { correlationId?: string }) => Promise<void>, toggleSkippedInstance?: (path: string, date: string, context?: { correlationId?: string }) => Promise<void>, updateTask?: (path: string, patch: Record<string, unknown>, context?: { correlationId?: string }) => Promise<void>, subscribeRecurringOutcomes?: (handler: (event: string, payload: Record<string, any>) => void) => (() => void) | null }, quickadd: { createFromTemplate: (choiceName: string, variables: Record<string, unknown>) => Promise<void> } }} plugins
 * @property {ReturnType<typeof import("./outcomes.js").createOutcomeStore>} [outcomes]
 * @property {ReturnType<typeof import("./history.js").createHistoryStore>} [history]
 * @property {ReturnType<typeof import("./journal.js").createJournal>} [journal]
 * @property {ReturnType<typeof import("./serialize.js").createSerializer>} [serializer]
 * @property {{ dailyFolder: string, weeklyFolder?: string, taskFolder: string, journalPath: string, outcomesPath?: string, historyPath?: string, inboxFolder: string, journalFolder: string, resourcesFolder?: string, meetingsFolder?: string, archiveFolder?: string }} paths
 * @property {{ note: string, journal: string, resource?: string, meeting?: string }} [captureChoices] QuickAdd Template choice names
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {() => number} [nowMs]
 * @property {(message: string) => void} [notify]
 * @property {(interactive?: boolean) => void} [announceTaskViewsRefreshed] Announce completed view/segment refreshes so open shared task views re-render in place
 * @property {(callback: () => void) => (() => void) | null} [watch]
 * @property {number} [initializationTimeoutMs]
 * @property {number} [cacheTimeoutMs]
 * @property {number} [pollMs]
 */

/**
 * @param {WorkflowDeps} deps
 */
function createWorkflow(deps) {
  const paths = deps.paths;
  const weeklyFolder = paths.weeklyFolder || "Planning/Weekly";
  const sleep =
    deps.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const nowMs = deps.nowMs || (() => Date.now());
  const initializationTimeoutMs = deps.initializationTimeoutMs || 15000;
  const cacheTimeoutMs = deps.cacheTimeoutMs || 8000;
  const pollMs = deps.pollMs || 150;

  /** @type {Set<(event: Record<string, unknown>) => void>} */
  const listeners = new Set();

  /**
   * In-memory context filters for the Tasks dashboard, keyed by page path.
   * They are not persisted (C5: filters reset on a fresh open) and only alter
   * the dashboard-scoped generated views, never the shared daily views.
   * @type {Map<string, { filters: Record<string, string[]>, resolvedIds: Record<string, string[]> }>}
   */
  const dashboardFilters = new Map();
  // Resources collection filters (Type/Topic) follow the same in-memory,
  // reset-on-open rule as the task dashboard context filters (C5).
  /** @type {Map<string, { type: string | null, topic: string | null }>} */
  const resourcesFilters = new Map();
  // Archived-record browse filter, same in-memory reset-on-open rule (C5).
  /** @type {Map<string, { type: string | null }>} */
  const archiveFilters = new Map();

  /**
   * In-memory Area/Client context filters for the Projects portfolio, keyed by
   * page path. Like the Tasks dashboard they are not persisted and reset when
   * the page is opened through the native leaf (C5); the selected layout is
   * remembered separately in the page marker.
   * @type {Map<string, { filters: { areas: string[], clients: string[] }, resolvedIds: Record<string, string[]> }>}
   */
  const portfolioFilters = new Map();

  /**
   * In-memory area Projects-tab filters (status + client), keyed by page path.
   * They follow the same reset-on-open rule as the other dashboard context
   * filters (C5) and alter only the area's rendered project list.
   * @type {Map<string, { status: string | null, clients: string[] }>}
   */
  const areaFilters = new Map();

  /** @param {Record<string, unknown>} event */
  function emit(event) {
    for (const listener of Array.from(listeners)) {
      try {
        listener(event);
      } catch (error) {
        // Subscriber errors must not affect workflow results.
      }
    }
  }

  /** @param {string} day */
  function dailyPathFor(day) {
    return paths.dailyFolder + "/" + day + ".md";
  }

  /**
   * Period file path. Weekly filenames are the week's Sunday date; the caller
   * passes an already-resolved period date.
   * @param {string} kind
   * @param {string} day
   */
  function periodPathFor(kind, day) {
    return kind === "weekly" ? weeklyFolder + "/" + day + ".md" : dailyPathFor(day);
  }

  /**
   * The period the native current-period command would resolve right now.
   * @param {string} kind
   */
  function currentPeriodFor(kind) {
    return kind === "weekly" ? dates.weekStart(deps.clock.day()) : deps.clock.day();
  }

  /**
   * Identity map of every user record (C2). Paths under system/planning/
   * tracker prefixes do not carry user-record identity.
   */
  async function userRecordIdentityMap() {
    const files = await deps.vault.listMarkdownFiles();
    /** @type {Map<string, string[]>} */
    const map = new Map();
    for (const candidate of files) {
      if (NON_RECORD_PATH_PREFIXES.some((prefix) => candidate.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(candidate);
      if (!frontmatter || !frontmatter.id) continue;
      const id = String(frontmatter.id);
      const paths = map.get(id) || [];
      paths.push(candidate);
      map.set(id, paths);
    }
    return map;
  }

  /**
   * All user-record paths carrying an identity. More than one path is an
   * integrity error regardless of which copy a caller expected.
   * @param {string} recordId
   */
  async function findUserRecordsById(recordId) {
    const map = await userRecordIdentityMap();
    return map.get(String(recordId)) || [];
  }

  /**
   * Locate a retained period identity anywhere in the vault. Used only when
   * the expected period path is missing but the operation journal still holds
   * an allocated record id: a moved incomplete record must be resolved before
   * any redispatch, never replaced by a duplicate identity.
   * @param {string} recordId
   */
  async function findPeriodPathById(recordId) {
    const matches = await findUserRecordsById(recordId);
    if (matches.length === 1) return { state: "found", path: matches[0] };
    if (matches.length === 0) return { state: "missing" };
    return { state: "conflict", paths: matches };
  }

  /**
   * Complete applicable readiness predicate used by every consumer (reuse,
   * dependency gates, queries, allowlists, task changes). Callers cannot omit
   * a check: kind-appropriate body sections and required metadata are applied
   * here by default.
   * @param {string} path
   * @param {{ kind: "task" | "daily" | "weekly" | string, id: string, day?: string, weekStart?: string, sections?: string[] }} expect
   */
  async function inspectInitialized(path, expect) {
    if (!(await deps.vault.exists(path))) {
      return { ok: false, reason: "missing-file", frontmatter: {}, content: null };
    }
    if (!UUID_PATTERN.test(String(expect.id || ""))) {
      return { ok: false, reason: "invalid-record-id", frontmatter: {}, content: null };
    }
    const content = await deps.vault.read(path);
    if (content.indexOf("<%") !== -1) {
      return { ok: false, reason: "unrendered-template", frontmatter: {}, content };
    }
    const match = content.match(MARKER_PATTERN);
    if (!match) {
      return { ok: false, reason: "missing-marker", frontmatter: {}, content };
    }
    if (match[1] !== expect.kind) {
      return { ok: false, reason: "marker-kind-mismatch", frontmatter: {}, content };
    }
    if (match[2] !== expect.id) {
      return { ok: false, reason: "record-id-mismatch", frontmatter: {}, content };
    }
    const frontmatter = await deps.vault.getFrontmatter(path);
    if (!frontmatter) {
      return { ok: false, reason: "frontmatter-not-cached", frontmatter: {}, content };
    }
    if (!frontmatter.id || String(frontmatter.id) !== expect.id) {
      return { ok: false, reason: "frontmatter-id-mismatch", frontmatter, content };
    }
    if (frontmatter.type !== expect.kind) {
      return { ok: false, reason: "type-mismatch", frontmatter, content };
    }
    if (typeof frontmatter.title !== "string" || !frontmatter.title.trim()) {
      return { ok: false, reason: "missing-title", frontmatter, content };
    }
    if (!frontmatter.created_day || !frontmatter.dateCreated || !frontmatter.created_timezone) {
      return { ok: false, reason: "missing-creation-metadata", frontmatter, content };
    }
    if (expect.kind !== "daily" && !frontmatter.daily) {
      return { ok: false, reason: "missing-daily-link", frontmatter, content };
    }
    if (expect.kind === "weekly") {
      // The stored week identity must itself be a Sunday, and must match the
      // caller's expected week when one is supplied (C2/C5).
      const storedWeekStart = frontmatter.week_start
        ? asDay(frontmatter.week_start, deps.clock)
        : null;
      if (!storedWeekStart || dates.weekStart(storedWeekStart) !== storedWeekStart) {
        return { ok: false, reason: "week-start-invalid", frontmatter, content };
      }
      if (expect.weekStart && storedWeekStart !== expect.weekStart) {
        return { ok: false, reason: "week-start-mismatch", frontmatter, content };
      }
    } else if (expect.day && asDay(frontmatter.date, deps.clock) !== expect.day) {
      return { ok: false, reason: "date-mismatch", frontmatter, content };
    }
    if (expect.kind === "task") {
      if (!frontmatter.status || !schemas.isStatus(String(frontmatter.status))) {
        return { ok: false, reason: "invalid-status", frontmatter, content };
      }
      const cached = await deps.plugins.tasknotes.getTask(path);
      if (!cached) {
        return { ok: false, reason: "tasknotes-cache-missing", frontmatter, content };
      }
    }
    const requiredSections =
      expect.sections || REQUIRED_BODY_SECTIONS[expect.kind] || [];
    for (const section of requiredSections) {
      if (content.indexOf(section) === -1) {
        return { ok: false, reason: "missing-section:" + section, frontmatter, content };
      }
    }
    return { ok: true, reason: null, frontmatter, content };
  }

  /**
   * Complete task/entity readiness (C3): a record only satisfies the shared
   * predicate when its marker, frontmatter, and body sections all agree. A
   * meeting additionally requires the generated follow-up task view embedded
   * for its own identity, exactly as the record query checks it, so a meeting
   * page that renders as initialization-incomplete can never act as a
   * relationship source or link.
   * @param {string} path
   * @param {string} recordId
   */
  async function meetingReadiness(path, recordId) {
    const id = String(recordId || "");
    return inspectInitialized(path, {
      kind: "meeting",
      id,
      sections: meetingsModule.requiredSections(id),
    });
  }

  /**
   * @param {string} path
   * @param {{ kind: "task" | "daily" | "weekly" | "meeting", id: string, day?: string, weekStart?: string, sections?: string[] }} expect
   */
  async function waitForInitialized(path, expect) {
    const deadline = nowMs() + initializationTimeoutMs;
    /** @type {Awaited<ReturnType<typeof inspectInitialized>> | null} */
    let last = null;
    for (;;) {
      last = await inspectInitialized(path, expect);
      if (last.ok) return last;
      if (nowMs() >= deadline) return last;
      await sleep(pollMs);
    }
  }

  /** @param {string} path */
  async function waitForTaskCache(path) {
    const deadline = nowMs() + cacheTimeoutMs;
    for (;;) {
      const task = await deps.plugins.tasknotes.getTask(path);
      if (task) return true;
      if (nowMs() >= deadline) return false;
      await sleep(pollMs);
    }
  }

  /**
   * @param {string} path
   * @returns {Promise<Record<string, unknown> | null>}
   */
  async function readRecord(path) {
    if (!(await deps.vault.exists(path))) return null;
    return deps.vault.getFrontmatter(path);
  }

  /** @param {string} path */
  async function inspectTaskPath(path) {
    const frontmatter = await deps.vault.getFrontmatter(path);
    if (!frontmatter || frontmatter.type !== "task" || !frontmatter.id) {
      return { ok: false, reason: "not-an-initialized-task", frontmatter: frontmatter || {} };
    }
    return inspectInitialized(path, { kind: "task", id: String(frontmatter.id) });
  }

  /**
   * Open a period record. Daily and weekly use the designated Periodic Notes
   * command for the current period and a direct native open for an existing
   * requested period; a missing non-current period is unavailable (C3).
   * @param {"daily" | "weekly"} kind
   * @param {string} periodDay calendar date of the period (daily date or any day in the week)
   * @param {{ operationId?: string, open?: boolean }} [context]
   */
  async function openPeriod(kind, periodDay, context = {}) {
    const operationId = context.operationId || "period:" + kind + ":" + periodDay;
    if (kind !== "daily" && kind !== "weekly") {
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        error: {
          code: "period-route-unavailable",
          message: "Unsupported period kind: " + String(kind),
        },
      });
    }
    if (!dates.parseDay(periodDay)) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        errors: [{ field: "date", message: "Expected YYYY-MM-DD: " + periodDay }],
      });
    }
    // One Sunday-based identity across lookup, navigation, and display (C5).
    const periodDate =
      kind === "weekly" ? /** @type {string} */ (dates.weekStart(periodDay)) : periodDay;
    const path = periodPathFor(kind, periodDate);
    return deps.serializer.run("period:" + path, async () => {
      if (await deps.vault.exists(path)) {
        const frontmatter = await deps.vault.getFrontmatter(path);
        if (!frontmatter || !frontmatter.id) {
          const error = {
            code: "existing-period-incomplete",
            message: "Existing " + kind + " note is not fully initialized: missing-id",
          };
          await journalRecord(operationId, "open-period", STATE.INITIALIZATION_INCOMPLETE, {
            input: { kind, day: periodDate },
            recordId: null,
            targetPath: path,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, { operationId, kind, path, error });
        }
        const check = await inspectInitialized(path, {
          kind,
          id: String(frontmatter.id),
          day: kind === "weekly" ? undefined : periodDate,
          weekStart: kind === "weekly" ? periodDate : undefined,
          sections: kind === "weekly" ? REQUIRED_WEEKLY_SECTIONS : REQUIRED_DAILY_SECTIONS,
        });
        if (!check.ok) {
          const error = {
            code: "existing-period-incomplete",
            message: "Existing " + kind + " note is not fully initialized: " + check.reason,
          };
          await journalRecord(operationId, "open-period", STATE.INITIALIZATION_INCOMPLETE, {
            input: { kind, day: periodDate },
            recordId: String(frontmatter.id),
            targetPath: path,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            kind,
            recordId: String(frontmatter.id),
            path,
            error,
          });
        }
        // C2 identity: a second user record with the same id is an integrity
        // conflict, never a record to choose between.
        const duplicates = await findUserRecordsById(String(frontmatter.id));
        if (duplicates.length > 1) {
          const error = {
            code: "duplicate-record-identity",
            message:
              "More than one record carries the id " +
              String(frontmatter.id) +
              ": " +
              duplicates.join(", "),
          };
          await journalRecord(operationId, "open-period", STATE.CONFLICT, {
            input: { kind, day: periodDate },
            recordId: String(frontmatter.id),
            targetPath: path,
            error,
          });
          return result(STATE.CONFLICT, {
            operationId,
            kind,
            recordId: String(frontmatter.id),
            path,
            duplicates,
            error,
          });
        }
        if (context.open !== false) await deps.vault.openFile(path);
        emit({ type: "period-opened", kind, path, existing: true });
        return result(STATE.SUCCESS, periodSuccessFields(operationId, kind, periodDate, path, {
          recordId: String(frontmatter.id),
          existing: true,
        }));
      }

      // A retained operation must resolve its allocated identity before any
      // redispatch: an incomplete period record may have been moved for
      // repair, and recreating at the canonical path would duplicate it.
      const retained = await deps.journal.getPeriod(path);
      if (retained && retained.recordId) {
        const located = await findPeriodPathById(retained.recordId);
        if (located.state === "conflict") {
          const error = {
            code: "duplicate-record-identity",
            message: "More than one record carries the allocated id " + retained.recordId,
          };
          await journalRecord(operationId, "open-period", STATE.CONFLICT, {
            input: { kind, day: periodDate },
            recordId: retained.recordId,
            targetPath: path,
            error,
          });
          return result(STATE.CONFLICT, {
            operationId,
            kind,
            recordId: retained.recordId,
            error,
          });
        }
        if (located.state === "found" && located.path) {
          const check = await inspectInitialized(located.path, {
            kind,
            id: retained.recordId,
            day: kind === "weekly" ? undefined : periodDate,
            weekStart: kind === "weekly" ? periodDate : undefined,
            sections: kind === "weekly" ? REQUIRED_WEEKLY_SECTIONS : REQUIRED_DAILY_SECTIONS,
          });
          if (check.ok) {
            await journalRecord(operationId, "open-period", STATE.SUCCESS, {
              input: { kind, day: periodDate },
              recordId: retained.recordId,
              targetPath: located.path,
            });
            if (context.open !== false) await deps.vault.openFile(located.path);
            emit({
              type: "period-opened",
              kind,
              path: located.path,
              existing: true,
              recovered: true,
            });
            return result(
              STATE.SUCCESS,
              periodSuccessFields(operationId, kind, periodDate, located.path, {
                recordId: retained.recordId,
                existing: true,
                recovered: true,
              })
            );
          }
          const error = {
            code: "original-target-moved",
            message:
              "The retained " +
              kind +
              " record is at " +
              located.path +
              " and is not initialized: " +
              check.reason,
          };
          await journalRecord(operationId, "open-period", STATE.INITIALIZATION_INCOMPLETE, {
            input: { kind, day: periodDate },
            recordId: retained.recordId,
            targetPath: located.path,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            kind,
            recordId: retained.recordId,
            path: located.path,
            error,
          });
        }
        // C3 safe retry for periods: once the native current-period command
        // has been invoked, a vanished target is a repair case. Recreating it
        // would re-dispatch the same allocated identity.
        if (located.state === "missing" && retained.dispatch_attempted_at) {
          const error = {
            code: "original-target-missing",
            message:
              "The " +
              kind +
              " record for " +
              periodDate +
              " was dispatched at " +
              retained.dispatch_attempted_at +
              " but is no longer present; no replacement was created.",
          };
          await journalRecord(operationId, "open-period", STATE.INITIALIZATION_INCOMPLETE, {
            input: { kind, day: periodDate },
            recordId: retained.recordId,
            targetPath: path,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            kind,
            recordId: retained.recordId,
            path,
            error,
          });
        }
      }

      if (periodDate !== currentPeriodFor(kind)) {
        return result(STATE.NON_CURRENT_PERIOD_UNAVAILABLE, {
          operationId,
          kind,
          day: periodDate,
          error: {
            code: "non-current-period-unavailable",
            message: "No " + kind + " note exists for " + periodDate + ".",
          },
        });
      }

      // C5: the native weekly route must resolve the same Sunday identity as
      // the pure calendar resolver before it is allowed to create a file.
      if (kind === "weekly" && typeof deps.plugins.periodicNotes.weekStartOf === "function") {
        const nativeWeekStart = deps.plugins.periodicNotes.weekStartOf(periodDay);
        if (nativeWeekStart && nativeWeekStart !== periodDate) {
          const error = {
            code: "weekly-week-start-mismatch",
            message:
              "Periodic Notes resolves " +
              periodDay +
              " to week " +
              nativeWeekStart +
              ", not the Sunday week " +
              periodDate +
              ".",
          };
          await journalRecord(operationId, "open-period", STATE.DEPENDENCY_UNAVAILABLE, {
            input: { kind, day: periodDate },
            targetPath: path,
            error,
          });
          return result(STATE.DEPENDENCY_UNAVAILABLE, { operationId, kind, error });
        }
      }

      /** @type {import("./journal.js").PeriodContext | null} */
      let period = retained;
      if (!period) {
        period = {
          operationId,
          recordId: uuid(),
          kind,
          date: periodDate,
          week_start: kind === "weekly" ? periodDate : undefined,
          dateCreated: deps.clock.timestamp(),
          created_day: deps.clock.day(),
          created_timezone: deps.clock.timeZone(),
        };
        try {
          await deps.journal.putPeriod(path, period);
        } catch (error) {
          const message = error && error.message ? error.message : String(error);
          return result(STATE.DEPENDENCY_UNAVAILABLE, {
            operationId,
            recordId: period.recordId,
            error: { code: "journal-write-failed", message },
          });
        }
      }
      await journalRecord(operationId, "open-period", "pending", {
        input: { kind, day: periodDate },
        recordId: period.recordId,
        targetPath: path,
      });

      // A weekly record carries its creation-day daily link, so that daily
      // note is ensured first through the same period operation (C3).
      if (kind === "weekly") {
        // Ensure the captured creation day, not the current clock day: a retry
        // after midnight must not create a different daily note or report
        // success with the original daily link missing (C2/C3).
        const createdDay = period.created_day || deps.clock.day();
        const daily = await openPeriod("daily", createdDay, {
          open: false,
          operationId: operationId + ":daily",
        });
        if (daily.state !== STATE.SUCCESS) {
          const error = {
            code: "daily-dependency-failed",
            message:
              "Creation-day daily note " + createdDay + " is not ready (" + daily.state + ").",
          };
          await journalRecord(operationId, "open-period", STATE.INITIALIZATION_INCOMPLETE, {
            input: { kind, day: periodDate },
            recordId: period.recordId,
            targetPath: path,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            kind,
            recordId: period.recordId,
            path,
            phase: "daily",
            error,
          });
        }
        // Retain the daily note's actual resolved path in the saved period
        // context; the periodic template must not rebuild a canonical link
        // that does not exist (moved/repair case).
        if (daily.path && period.daily_path !== daily.path) {
          period = Object.assign({}, period, { daily_path: daily.path });
          try {
            await deps.journal.putPeriod(path, period);
          } catch (error) {
            const message = error && error.message ? error.message : String(error);
            return result(STATE.DEPENDENCY_UNAVAILABLE, {
              operationId,
              kind,
              recordId: period.recordId,
              error: { code: "journal-write-failed", message },
            });
          }
        }
      }

      const available =
        kind === "weekly"
          ? deps.plugins.periodicNotes.weeklyAvailable()
          : deps.plugins.periodicNotes.dailyAvailable();
      if (!available) {
        const error = {
          code: "periodic-notes-unavailable",
          message: "The Periodic Notes " + kind + " route is unavailable.",
        };
        await journalRecord(operationId, "open-period", STATE.DEPENDENCY_UNAVAILABLE, {
          input: { kind, day: periodDate },
          recordId: period.recordId,
          targetPath: path,
          error,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          kind,
          recordId: period.recordId,
          error,
        });
      }

      // Durable dispatch-attempt evidence (C3): recorded before the native
      // current-period command runs, so a later retry that cannot find the
      // record reports repair instead of re-dispatching the same identity.
      if (!period.dispatch_attempted_at) {
        period = Object.assign({}, period, { dispatch_attempted_at: deps.clock.timestamp() });
        try {
          await deps.journal.putPeriod(path, period);
        } catch (error) {
          const message = error && error.message ? error.message : String(error);
          return result(STATE.DEPENDENCY_UNAVAILABLE, {
            operationId,
            kind,
            recordId: period.recordId,
            error: { code: "journal-write-failed", message },
          });
        }
      }

      // Final current-period check after the awaited journal write and
      // immediately before dispatch: midnight at a week boundary can
      // otherwise point the current-week command at a different week than the
      // retained journal target. A boundary failure conservatively keeps the
      // dispatch-attempt evidence.
      if (periodDate !== currentPeriodFor(kind)) {
        const error = {
          code: "non-current-period-unavailable",
          message: "No " + kind + " note exists for " + periodDate + ".",
        };
        await journalRecord(operationId, "open-period", STATE.NON_CURRENT_PERIOD_UNAVAILABLE, {
          input: { kind, day: periodDate },
          recordId: period.recordId,
          targetPath: path,
          error,
        });
        return result(STATE.NON_CURRENT_PERIOD_UNAVAILABLE, {
          operationId,
          kind,
          recordId: period.recordId,
          error,
        });
      }

      const dispatched =
        kind === "weekly"
          ? await deps.plugins.periodicNotes.openWeekly()
          : await deps.plugins.periodicNotes.openDaily();
      if (!dispatched.ok) {
        const error = {
          code: "period-dispatch-failed",
          message: dispatched.error || "Periodic Notes " + kind + " command failed.",
        };
        await journalRecord(operationId, "open-period", STATE.DEPENDENCY_UNAVAILABLE, {
          input: { kind, day: periodDate },
          recordId: period.recordId,
          targetPath: path,
          error,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          kind,
          recordId: period.recordId,
          error,
        });
      }

      const ready = await waitForInitialized(path, {
        kind,
        id: period.recordId,
        day: kind === "weekly" ? undefined : periodDate,
        weekStart: kind === "weekly" ? periodDate : undefined,
        sections: kind === "weekly" ? REQUIRED_WEEKLY_SECTIONS : REQUIRED_DAILY_SECTIONS,
      });
      if (!ready.ok) {
        const error = {
          code: "initialization-timeout",
          message:
            kind === "weekly"
              ? "Weekly note did not finish initializing: " + ready.reason
              : "Daily note did not finish initializing: " + ready.reason,
        };
        await journalRecord(operationId, "open-period", STATE.INITIALIZATION_INCOMPLETE, {
          input: { kind, day: periodDate },
          recordId: period.recordId,
          targetPath: path,
          error,
        });
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          kind,
          recordId: period.recordId,
          path,
          error,
        });
      }

      await journalRecord(operationId, "open-period", STATE.SUCCESS, {
        input: { kind, day: periodDate },
        recordId: period.recordId,
        targetPath: path,
      });
      if (context.open !== false) await deps.vault.openFile(path);
      emit({ type: "period-opened", kind, path, existing: false });
      return result(
        STATE.SUCCESS,
        periodSuccessFields(operationId, kind, periodDate, path, {
          recordId: period.recordId,
          existing: false,
        })
      );
    });
  }

  /**
   * Period success fields shared by both period kinds. Weekly results carry the
   * Sunday identity and its display range; daily results carry the day.
   * @param {string} operationId
   * @param {string} kind
   * @param {string} periodDate
   * @param {string} path
   * @param {Record<string, unknown>} extra
   */
  function periodSuccessFields(operationId, kind, periodDate, path, extra) {
    const fields = Object.assign(
      { operationId, kind, path, initialized: true, existing: false },
      extra
    );
    if (kind === "weekly") {
      fields.week_start = periodDate;
      fields.week_end = dates.addDays(periodDate, 6);
      fields.range = dates.formatWeekRange(periodDate);
    } else {
      fields.day = periodDate;
    }
    return fields;
  }

  /**
   * @param {string} operationId
   * @param {string} kind
   * @param {string} state
   * @param {{ input?: Record<string, unknown>, recordId?: string | null, createdPath?: string | null, targetPath?: string | null, result?: Record<string, unknown> | null, error?: Record<string, unknown> | null, evidence?: Record<string, unknown> | null }} fields
   */
  async function journalRecord(operationId, kind, state, fields) {
    const now = deps.clock.timestamp();
    const existing = await deps.journal.getOperation(operationId);
    const entry = {
      operationId,
      kind,
      state,
      input: fields.input || (existing ? existing.input : {}),
      recordId: fields.recordId != null ? fields.recordId : existing ? existing.recordId : null,
      createdPath:
        fields.createdPath !== undefined
          ? fields.createdPath
          : existing
            ? existing.createdPath
            : null,
      targetPath:
        fields.targetPath !== undefined
          ? fields.targetPath
          : existing
            ? existing.targetPath
            : null,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      result: fields.result !== undefined ? fields.result : existing ? existing.result : null,
      error: fields.error !== undefined ? fields.error : existing ? existing.error : null,
      evidence:
        fields.evidence !== undefined ? fields.evidence : existing ? existing.evidence : null,
    };
    await deps.journal.upsertOperation(entry);
    return entry;
  }

  /**
   * Resolve a wikilink to a user record of the expected type. Missing,
   * ambiguous, invalid, or duplicate identities fail closed and are never
   * reinterpreted as an empty relationship (contract C2).
   * @param {unknown} link
   * @param {string | null} sourcePath
   * @param {"project" | "area" | "client" | "contact" | "meeting"} expectType
   * @returns {Promise<{ state: string, path?: string, id?: string, record?: Record<string, any>, candidates?: string[] }>}
   */
  async function resolveRecordLink(link, sourcePath, expectType) {
    if (link == null || link === "") return { state: "missing" };
    const located = /** @type {any} */ (
      typeof deps.vault.resolveLink === "function"
        ? await deps.vault.resolveLink(String(link), sourcePath || "")
        : { state: "missing" }
    );
    if (located.state === "ambiguous") {
      return {
        state: "ambiguous",
        candidates: Array.isArray(located.candidates) ? located.candidates.slice() : [],
      };
    }
    if (located.state !== "found" || !located.path) return { state: "missing" };
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || frontmatter.type !== expectType || !frontmatter.id) {
      return { state: "invalid", path: located.path };
    }
    const id = String(frontmatter.id);
    const paths = await findUserRecordsById(id);
    if (paths.length > 1) return { state: "conflict", path: located.path, id, candidates: paths };
    return {
      state: "found",
      path: located.path,
      record: projectsModule.normalizeRecordRow(
        /** @type {"project" | "area"} */ (expectType),
        located.path,
        frontmatter
      ),
    };
  }

  /**
   * The user record a capture was launched from. The active leaf is never
   * presumed by the workflow; callers pass explicit source context. An
   * explicit sourceId is authoritative: when it is missing or duplicated the
   * result is missing/conflict and the sourcePath is never consulted as a
   * fallback.
   * @param {{ sourceId?: string | null, sourcePath?: string | null }} context
   */
  async function resolveSourceRecord(context) {
    if (context.sourceId) {
      const paths = await findUserRecordsById(context.sourceId);
      if (paths.length > 1) return { state: "conflict", paths };
      if (paths.length === 0) return { state: "missing" };
      const frontmatter = await deps.vault.getFrontmatter(paths[0]);
      if (!frontmatter) return { state: "missing" };
      return { state: "found", path: paths[0], frontmatter };
    }
    if (context.sourcePath) {
      const frontmatter = await deps.vault.getFrontmatter(context.sourcePath);
      if (frontmatter) return { state: "found", path: context.sourcePath, frontmatter };
    }
    return { state: "none" };
  }

  /**
   * Relationship defaults and strict resolution shared by every creation
   * route (C3/C6): a client-page source defaults its company and applies the
   * zero/one/many contact rule; a contact-page source defaults that person; a
   * supplied client or contact link must resolve to a real, initialized,
   * non-archived record. Returns the effective fields so the immutable plan
   * persists exactly what the rule produced.
   * @param {"task" | "note" | "journal"} route
   * @param {Record<string, any>} fields
   * @param {{ sourceId?: string | null, sourcePath?: string | null }} context
   * @returns {Promise<{ fields: Record<string, any>, errors: Array<Record<string, any>>, sourcePath: string | null }>}
   */
  async function resolveRelationshipFields(route, fields, context) {
    const effective = Object.assign({}, fields || {});
    /** @type {Array<Record<string, any>>} */
    const errors = [];
    const source = await resolveSourceRecord(context || {});
    if (source.state === "conflict") {
      errors.push({ field: "source", message: "The source page identity is duplicated." });
    } else if (source.state === "missing" && context && context.sourceId) {
      errors.push({ field: "source", message: "The source page was not found." });
    }
    const sourceType =
      source.state === "found" && source.frontmatter
        ? String(source.frontmatter.type || "")
        : "";
    /** @type {Record<string, any> | null} */
    let sourceClientRow = null;
    /** @type {Record<string, any> | null} */
    let sourceContactRow = null;
    /** @type {Record<string, any> | null} */
    let sourceMeetingRow = null;
    // A found source UUID alone is not initialization: client/contact/meeting
    // defaults are only derived from a record that passes the shared readiness
    // predicate.
    if (source.state === "found" && source.frontmatter && source.path) {
      const sourceId = source.frontmatter.id ? String(source.frontmatter.id) : null;
      if (
        sourceType === "client" ||
        sourceType === "contact" ||
        sourceType === "meeting"
      ) {
        const readiness = !sourceId
          ? { ok: false, reason: "missing-id" }
          : sourceType === "meeting"
            ? await meetingReadiness(source.path, sourceId)
            : await inspectInitialized(source.path, { kind: sourceType, id: sourceId });
        if (!readiness.ok) {
          errors.push({
            field: "source",
            message:
              "The source " + sourceType + " page is not initialized: " + readiness.reason,
          });
        } else if (sourceType === "client") {
          sourceClientRow = projectsModule.normalizeRecordRow(
            "client",
            source.path,
            source.frontmatter
          );
        } else if (sourceType === "meeting") {
          sourceMeetingRow = projectsModule.normalizeRecordRow(
            "meeting",
            source.path,
            source.frontmatter
          );
        } else {
          sourceContactRow = projectsModule.normalizeRecordRow(
            "contact",
            source.path,
            source.frontmatter
          );
        }
      }
    }
    /** @type {Array<Record<string, any>> | null} */
    let relatedRows = null;
    if (sourceClientRow) {
      const related = await projectFlow.relatedContactsForClient(sourceClientRow);
      relatedRows = related.rows;
      // Unresolvable, ambiguous, duplicated, or wrong-type primary contacts
      // are integrity failures, never silently zero related contacts.
      for (const relatedError of related.errors) {
        errors.push({
          field: "contacts",
          code: relatedError.code,
          message: relatedError.message || "A client primary contact could not be resolved.",
        });
      }
    }
    if (route === "task") {
      const explicitClient =
        effective.client != null && effective.client !== "" ? String(effective.client) : null;
      /** @type {Record<string, any> | null} */
      let clientRow = null;
      if (explicitClient) {
        const located = await projectFlow.resolveClientLink(explicitClient);
        if (located.state === "found" && located.row && located.link) {
          clientRow = located.row;
          effective.client = located.link;
        } else {
          errors.push({
            field: "client",
            message:
              located.state === "conflict"
                ? "The selected client identity is duplicated."
                : located.state === "ambiguous"
                  ? "The selected client link is ambiguous."
                  : located.state === "archived"
                    ? "Archived clients cannot be selected for new work."
                    : located.state === "uninitialized"
                      ? "The selected client record is not initialized."
                      : located.state === "invalid"
                        ? "The selected link is not a client record."
                        : "The selected client was not found.",
          });
        }
      }
      const projectLinks = Array.isArray(effective.projects) ? effective.projects : [];
      if (sourceClientRow) {
        if (projectLinks.length > 0) {
          if (explicitClient && clientRow && clientRow.id !== sourceClientRow.id) {
            errors.push({
              field: "client",
              message: "The selected client does not match the client page this task was created from.",
            });
          }
        } else if (!explicitClient) {
          effective.client = sourceClientRow.link;
        } else if (clientRow && clientRow.id !== sourceClientRow.id) {
          errors.push({
            field: "client",
            message: "The selected client does not match the client page this task was created from.",
          });
        }
      }
      // Meeting-linked follow-ups (C2/C6): the task links back to its meeting,
      // inherits the meeting's one project (or standalone client) as compatible
      // context, and carries the meeting's participants as involved contacts.
      const suppliedMeeting =
        effective.meeting != null && effective.meeting !== ""
          ? String(effective.meeting)
          : null;
      /** @type {Record<string, any> | null} */
      let meetingRow = null;
      if (suppliedMeeting) {
        const located = await resolveRecordLink(
          suppliedMeeting,
          context.sourcePath || null,
          "meeting"
        );
        if (located.state === "found" && located.record) {
          // An explicit meeting link is only usable when the linked page passes
          // the same complete readiness predicate as the record query; an
          // incomplete meeting must not produce a follow-up TaskNote (C3/C7).
          const readiness = await meetingReadiness(located.path, located.record.id);
          if (!readiness.ok) {
            errors.push({
              field: "meeting",
              message:
                "The linked meeting page is not initialized: " + readiness.reason,
            });
          } else {
            meetingRow = located.record;
            effective.meeting = located.record.link;
          }
        } else {
          errors.push({
            field: "meeting",
            message:
              located.state === "conflict"
                ? "The linked meeting identity is duplicated."
                : located.state === "ambiguous"
                  ? "The linked meeting link is ambiguous."
                  : "The linked meeting was not found.",
          });
        }
      }
      if (sourceMeetingRow) {
        if (meetingRow && meetingRow.id !== sourceMeetingRow.id) {
          errors.push({
            field: "meeting",
            message: "A follow-up must link to the meeting it was created from.",
          });
        } else {
          meetingRow = sourceMeetingRow;
          effective.meeting = sourceMeetingRow.link;
        }
      }
      if (meetingRow) {
        const meetingProjects = Array.isArray(meetingRow.projects) ? meetingRow.projects : [];
        const suppliedProjects = Array.isArray(effective.projects)
          ? effective.projects.map(String)
          : [];
        // The meeting's own project is resolved once. Compatibility is decided
        // by resolved identity, so [[Alpha]] and [[Projects/Alpha]] are the same
        // project instead of two different link spellings.
        /** @type {Record<string, any> | null} */
        let meetingProjectRow = null;
        if (meetingProjects.length === 1) {
          const located = await resolveRecordLink(
            meetingProjects[0],
            context.sourcePath || null,
            "project"
          );
          if (located.state === "found" && located.record) meetingProjectRow = located.record;
          else {
            errors.push({
              field: "projects",
              message: "The meeting's project could not be resolved.",
            });
          }
        }
        if (suppliedProjects.length === 0) {
          if (meetingProjectRow) effective.projects = [meetingProjectRow.link];
        } else if (meetingProjectRow) {
          let matches = false;
          for (const link of suppliedProjects) {
            const located = await resolveRecordLink(link, context.sourcePath || null, "project");
            if (
              located.state === "found" &&
              located.record &&
              String(located.record.id) === String(meetingProjectRow.id)
            ) {
              matches = true;
              break;
            }
          }
          if (!matches) {
            errors.push({
              field: "projects",
              message: "The selected project does not match the meeting's project.",
            });
          }
        }
        if (meetingProjects.length === 0 && meetingRow.client) {
          if (!effective.client) {
            const located = await projectFlow.resolveClientLink(meetingRow.client);
            if (located.state === "found" && located.link) {
              effective.client = located.link;
            } else {
              errors.push({
                field: "client",
                message: "The meeting's client could not be resolved.",
              });
            }
          } else {
            // Identity, not link spelling: a shorthand and a full path refer to
            // the same client when they resolve to the same record.
            const meetingClient = await projectFlow.resolveClientLink(meetingRow.client);
            const selectedClient = await projectFlow.resolveClientLink(effective.client);
            if (
              !(
                meetingClient.state === "found" &&
                selectedClient.state === "found" &&
                meetingClient.id === selectedClient.id
              )
            ) {
              errors.push({
                field: "client",
                message: "The selected client does not match the meeting's client.",
              });
            }
          }
        }
        const participants = Array.isArray(meetingRow.participants)
          ? meetingRow.participants
          : [];
        if (participants.length > 0) {
          const current = Array.isArray(effective.contacts)
            ? effective.contacts.map(String)
            : [];
          const missing = participants.filter(
            (link) =>
              !current.some(
                (existing) =>
                  taskSelectors.normalizeLink(existing) ===
                  taskSelectors.normalizeLink(link)
              )
          );
          effective.contacts = current.concat(missing);
        }
      }
      // The effective contact list is read after the meeting defaults, so the
      // participants the meeting contributed are resolved like any other
      // supplied contact.
      const suppliedContacts = Array.isArray(effective.contacts)
        ? effective.contacts.map(String)
        : null;
      if (sourceClientRow) {
        const selected = await projectFlow.selectClientContacts(
          suppliedContacts,
          relatedRows || [],
          context.sourcePath || null
        );
        errors.push(...selected.errors);
        if (selected.contacts.length > 0) effective.contacts = selected.contacts;
        else delete effective.contacts;
      } else if (sourceContactRow) {
        const sourceLink = sourceContactRow.link;
        if (suppliedContacts == null || suppliedContacts.length === 0) {
          effective.contacts = [sourceLink];
        } else {
          const resolved = await projectFlow.resolveContactLinks(suppliedContacts, context.sourcePath || null);
          errors.push(...resolved.errors);
          effective.contacts = resolved.rows.map((row) => row.link);
        }
      } else if (suppliedContacts != null) {
        const resolved = await projectFlow.resolveContactLinks(suppliedContacts, context.sourcePath || null);
        errors.push(...resolved.errors);
        effective.contacts = resolved.rows.map((row) => row.link);
      }
      return {
        fields: effective,
        errors,
        // Provenance: the resolved source record is authoritative, so a caller
        // that builds a plan stores the record's actual path even when only a
        // source id was supplied (C3/C6).
        sourcePath:
          source.state === "found" && source.path ? String(source.path) : null,
      };
    }
    // Note/journal associations: client lists are validated strictly, and a
    // client-page source defaults (or requires) its own company.
    const suppliedClients = Array.isArray(effective.clients)
      ? effective.clients.map(String)
      : null;
    /** @type {Array<Record<string, any>>} */
    const clientRows = [];
    for (const link of suppliedClients || []) {
      const located = await projectFlow.resolveClientLink(link);
      if (located.state === "found" && located.row && located.link) {
        clientRows.push(located.row);
      } else {
        errors.push({
          field: "clients",
          message:
            located.state === "conflict"
              ? "The selected client identity is duplicated."
              : located.state === "ambiguous"
                ? "The selected client link is ambiguous."
                : located.state === "archived"
                  ? "Archived clients cannot be selected for new work."
                  : located.state === "uninitialized"
                    ? "The selected client record is not initialized."
                    : "The selected client was not found.",
        });
      }
    }
    if (sourceClientRow) {
      if (suppliedClients == null || suppliedClients.length === 0) {
        effective.clients = [sourceClientRow.link];
      } else if (!clientRows.some((row) => row.id === sourceClientRow.id)) {
        errors.push({
          field: "clients",
          message: "The client page this record was created from must stay linked.",
        });
      } else {
        effective.clients = clientRows.map((row) => row.link);
      }
    } else if (suppliedClients != null) {
      effective.clients = clientRows.map((row) => row.link);
    }
    const suppliedContacts = Array.isArray(effective.contacts)
      ? effective.contacts.map(String)
      : null;
    if (sourceClientRow) {
      const selected = await projectFlow.selectClientContacts(
        suppliedContacts,
        relatedRows || [],
        context.sourcePath || null
      );
      errors.push(...selected.errors);
      if (selected.contacts.length > 0) effective.contacts = selected.contacts;
      else delete effective.contacts;
    } else if (sourceContactRow) {
      const sourceLink = sourceContactRow.link;
      if (suppliedContacts == null || suppliedContacts.length === 0) {
        effective.contacts = [sourceLink];
      } else {
        const resolved = await projectFlow.resolveContactLinks(suppliedContacts, context.sourcePath || null);
        errors.push(...resolved.errors);
        effective.contacts = resolved.rows.map((row) => row.link);
      }
    } else if (suppliedContacts != null) {
      const resolved = await projectFlow.resolveContactLinks(suppliedContacts, context.sourcePath || null);
      errors.push(...resolved.errors);
      effective.contacts = resolved.rows.map((row) => row.link);
    }
    return {
      fields: effective,
      errors,
      sourcePath: source.state === "found" && source.path ? String(source.path) : null,
    };
  }

  /**
   * Contextual ownership rules (contract C6): a task created from a project or
   * area page may only use that project, or a project inside that area; a
   * conflicting selection is a validation error. Standalone area selection
   * must resolve to a real area record.
   * @param {Record<string, any>} fields
   * @param {{ sourceId?: string | null, sourcePath?: string | null }} context
   */
  async function validateTaskContext(fields, context) {
    /** @type {Array<{ field: string, message: string }>} */
    const errors = [];
    const projectLinks = Array.isArray(fields.projects) ? fields.projects : [];
    if (projectLinks.length > 1) return errors;
    /** @type {Record<string, any> | null} */
    let project = null;
    if (projectLinks.length === 1) {
      const located = await resolveRecordLink(
        projectLinks[0],
        context.sourcePath || null,
        "project"
      );
      if (located.state !== "found" || !located.record) {
        errors.push({
          field: "projects",
          message:
            located.state === "conflict"
              ? "The selected project identity is duplicated."
              : located.state === "ambiguous"
                ? "The selected project link is ambiguous."
                : "The selected project was not found.",
        });
      } else {
        project = located.record;
      }
    }
    /** @type {Record<string, any> | null} */
    let area = null;
    if (fields.area != null && fields.area !== "") {
      const located = await resolveRecordLink(fields.area, context.sourcePath || null, "area");
      if (located.state !== "found" || !located.record) {
        errors.push({
          field: "area",
          message:
            located.state === "conflict"
              ? "The selected area identity is duplicated."
              : located.state === "ambiguous"
                ? "The selected area link is ambiguous."
                : "The selected area was not found.",
        });
      } else {
        area = located.record;
      }
    }
    const source = await resolveSourceRecord(context || {});
    // Client relationship and source-identity errors are reported once by
    // resolveRelationshipFields; this routine adds ownership compatibility.
    /** @type {Record<string, any> | null} */
    let client = null;
    if (fields.client != null && fields.client !== "") {
      const located = await projectFlow.resolveClientLink(fields.client);
      if (located.state === "found" && located.row) client = located.row;
    }
    if (client && area) {
      errors.push({
        field: "client",
        message:
          "Standalone work selects an area or a client; client work belongs to the Clients area.",
      });
    }
    if (client && project) {
      // A direct client is compatible only when it matches the project's
      // client; the project stays authoritative either way and the plan
      // persists no duplicate standalone client field.
      const projectClient = project.client
        ? await projectFlow.resolveClientLink(project.client)
        : { state: "missing" };
      const projectClientId =
        projectClient.state === "found" && projectClient.row ? projectClient.row.id : null;
      if (!(projectClientId && projectClientId === client.id)) {
        errors.push({
          field: "client",
          message: projectClientId
            ? "The selected client does not match the project's client."
            : "A project task derives its client from the project.",
        });
      }
    }
    if (source.state !== "found" || !source.frontmatter) return errors;
    const sourceType = String(source.frontmatter.type || "");
    const sourceId = source.frontmatter.id ? String(source.frontmatter.id) : null;
    if (sourceType === "project") {
      if (project && sourceId && project.id !== sourceId) {
        errors.push({
          field: "projects",
          message: "The selected project does not match the project page this task was created from.",
        });
      }
    } else if (sourceType === "area") {
      if (area && sourceId && area.id !== sourceId) {
        errors.push({
          field: "area",
          message: "The selected area does not match the area page this task was created from.",
        });
      }
      if (project && sourceId) {
        const projectArea = project.area
          ? await resolveRecordLink(project.area, project.path, "area")
          : { state: "missing" };
        const projectAreaId =
          projectArea.state === "found" && projectArea.record ? projectArea.record.id : null;
        if (projectAreaId !== sourceId) {
          errors.push({
            field: "projects",
            message: "The selected project is outside this area.",
          });
        }
      }
      // Standalone client work implies the Clients area (C6): a client chosen
      // from another area page conflicts with that page's context instead of
      // bypassing the area restriction.
      if (client && sourceId && !project) {
        const clientsArea = await projectFlow.findClientsArea();
        const clientsAreaId =
          clientsArea.state === "found" && clientsArea.row ? clientsArea.row.id : null;
        if (clientsAreaId !== sourceId) {
          errors.push({
            field: "client",
            message:
              "A standalone client task belongs to the Clients area; this task was created from another area.",
          });
        }
      }
    } else if (sourceType === "client" && sourceId) {
      // A project selected from the client page must belong to that client
      // (C6 contextual restriction).
      if (project) {
        const projectClient = project.client
          ? await projectFlow.resolveClientLink(project.client)
          : { state: "missing" };
        const projectClientId =
          projectClient.state === "found" && projectClient.row ? projectClient.row.id : null;
        if (projectClientId !== sourceId) {
          errors.push({
            field: "projects",
            message: "The selected project is outside this client.",
          });
        }
      }
    }
    return errors;
  }

  /**
   * Filter links resolved to record identities so relationships compare by
   * identity, not display title (contract C2). Unresolvable values keep their
   * link comparison fallback.
   * @param {Record<string, string[]>} filters normalized filters
   */
  async function resolveFilterIds(filters) {
    /** @type {Record<string, string[]>} */
    const resolved = { areas: [], projects: [], clients: [] };
    const kinds = [
      ["areas", "area"],
      ["projects", "project"],
      ["clients", "client"],
    ];
    for (const [kind, type] of kinds) {
      for (const value of filters[kind] || []) {
        const located = await resolveRecordLink(value, "", /** @type {any} */ (type));
        if (located.state === "found" && located.record) {
          resolved[kind].push(located.record.id);
        }
      }
    }
    return resolved;
  }

  /**
   * @param {"task" | "note" | "journal" | "project" | "area" | "client" | "contact" | "resource" | "meeting"} type
   * @param {Record<string, any>} fields
   * @param {{ operationId?: string, sourcePath?: string | null, sourceId?: string | null }} [context]
   */
  async function createRecord(type, fields, context = {}) {
    if (type === "note" || type === "journal") {
      // The note/journal flow owns its whole-route operation lock: prior
      // lookup, relationship resolution, validation, and creation are
      // serialized together so concurrent identical calls stay consistent.
      return noteFlow.create(context.operationId || uuid(), type, fields || {}, context);
    }
    if (
      type === "project" ||
      type === "area" ||
      type === "client" ||
      type === "contact" ||
      type === "meeting"
    ) {
      return projectFlow.create(context.operationId || uuid(), type, fields, context);
    }
    if (type === "resource") {
      return resourceFlow.create(context.operationId || uuid(), fields || {}, context);
    }
    if (type !== "task") {
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        error: {
          code: "record-type-unavailable",
          message:
            "Only task, note, journal, project, area, client, contact, resource, and meeting creation is available in this slice.",
        },
      });
    }
    const operationId = context.operationId || uuid();
    return deps.serializer.run("operation:" + operationId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      if (prior) return resumeOperation(prior, { type, fields, context });

      // The original caller request is preserved separately from the resolved
      // effective relationships, so an identical retry with a shorthand link
      // ([[Acme]]) compares against the original request, not the canonical
      // allocation (contract C3 immutable plan + idempotent retry).
      const requested = Object.assign({}, fields || {});
      // Client/contact defaults and strict relationship resolution happen
      // before schema/ownership validation so the immutable plan captures the
      // effective relationships exactly once (C3/C6).
      const relationship = await resolveRelationshipFields("task", fields || {}, context);
      const effectiveFields = relationship.fields;
      const validation = schemas.validateTaskInput(effectiveFields || {});
      validation.errors.push(.../** @type {any} */ (relationship.errors));
      validation.errors.push(
        ...schemas.findTemplateDelimiters(
          { sourcePath: context.sourcePath || null, sourceId: context.sourceId || null },
          "context"
        )
      );
      validation.errors.push(...(await validateTaskContext(effectiveFields || {}, context)));
      if (validation.errors.length > 0) {
        const error = {
          code: "validation-error",
          message: validation.errors.map((entry) => entry.message).join(" "),
          errors: validation.errors,
        };
        await journalRecord(operationId, "create-task", STATE.VALIDATION_ERROR, {
          input: effectiveFields || {},
          error,
        });
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: validation.errors,
          input: effectiveFields || {},
        });
      }

      // Immutable creation plan: every clock value and target path is captured
      // once, before any dependency work, so midnight or retries cannot move it.
      const recordId = uuid();
      const day = deps.clock.day();
      const projectLinks =
        Array.isArray(effectiveFields.projects) && effectiveFields.projects.length > 0
          ? effectiveFields.projects.slice()
          : null;
      const plan = {
        type: "task",
        title: String(effectiveFields.title).trim(),
        status: schemas.resolveCreationStatus({
          status: effectiveFields.status || null,
          scheduled: effectiveFields.scheduled || null,
          due: effectiveFields.due || null,
          projects: effectiveFields.projects || null,
        }),
        // The canonical request as submitted (trimmed title only), so retries
        // compare original values while the plan below carries resolved links.
        requested: {
          title: String(requested.title == null ? "" : requested.title).trim(),
          status: requested.status || null,
          scheduled: requested.scheduled || null,
          due: requested.due || null,
          projects: Array.isArray(requested.projects) ? requested.projects.slice() : null,
          contacts: Array.isArray(requested.contacts) ? requested.contacts.slice() : null,
          meeting: requested.meeting || null,
          area: requested.area || null,
          client: requested.client || null,
          details: requested.details || null,
          recurrence: requested.recurrence || null,
        },
        scheduled: effectiveFields.scheduled || null,
        due: effectiveFields.due || null,
        projects: projectLinks,
        contacts: effectiveFields.contacts || null,
        meeting: effectiveFields.meeting || null,
        // A project task derives area/client from its project; standalone
        // selections are cleared when a project is assigned (contract C6).
        area: projectLinks ? null : effectiveFields.area || null,
        client: projectLinks ? null : effectiveFields.client || null,
        details: effectiveFields.details || null,
        recurrence: effectiveFields.recurrence || null,
        sourcePath: relationship.sourcePath || context.sourcePath || null,
        sourceId: context.sourceId || null,
        created_day: day,
        dateCreated: deps.clock.timestamp(),
        created_timezone: deps.clock.timeZone(),
        dailyPath: dailyPathFor(day),
        intendedPath:
          paths.taskFolder + "/" + dates.filenameTimestamp(deps.clock.now()) + "-" + shortId(recordId) + ".md",
      };

      try {
        await journalRecord(operationId, "create-task", "pending", {
          input: plan,
          recordId,
          createdPath: null,
          targetPath: plan.intendedPath,
        });
      } catch (error) {
        // The plan is not durable: nothing was created and nothing was
        // published, so a retry with the same operation ID is safe.
        const message = error && error.message ? error.message : String(error);
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId,
          error: { code: "journal-write-failed", message },
        });
      }

      return performTaskCreation({ operationId, recordId, plan });
    });
  }

  /**
   * The stored creation plan must be complete; this vault has no earlier
   * production journal, so an incomplete entry is an explicit mismatch rather
   * than something to reconstruct.
   * @param {Record<string, any>} plan
   * @returns {{ ok: boolean, missing: string[] }}
   */
  function validateStoredPlan(plan) {
    const required = [
      "title",
      "status",
      "created_day",
      "dateCreated",
      "created_timezone",
      "dailyPath",
      "intendedPath",
    ];
    const missing = required.filter((key) => !plan || plan[key] == null || plan[key] === "");
    return { ok: missing.length === 0, missing };
  }

  /**
   * @param {{ operationId: string, recordId: string, plan: Record<string, any> }} input
   */
  async function performTaskCreation(input) {
    const { operationId, recordId } = input;
    /** @type {Record<string, any>} */
    const plan = input.plan || {};
    const planCheck = validateStoredPlan(plan);
    if (!planCheck.ok) {
      const error = {
        code: "incompatible-journal-plan",
        message:
          "Stored creation plan is incomplete (missing " +
          planCheck.missing.join(", ") +
          "); no record was created.",
      };
      await journalRecord(operationId, "create-task", STATE.INITIALIZATION_INCOMPLETE, {
        error,
        targetPath: plan.intendedPath || null,
      });
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        input: plan,
        error,
      });
    }
    const title = String(plan.title || "");
    const status = String(plan.status || "inbox");

    // 1. Ensure the creation-day daily note through the period operation.
    const daily = await openPeriod("daily", plan.created_day, {
      open: false,
      operationId: operationId + ":daily",
    });
    if (daily.state !== STATE.SUCCESS) {
      const error = {
        code: "daily-dependency-failed",
        message: "Creation-day daily note is not ready: " + daily.state,
      };
      await journalRecord(operationId, "create-task", STATE.INITIALIZATION_INCOMPLETE, {
        error,
        targetPath: plan.intendedPath,
      });
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        phase: "daily",
        input: plan,
        error,
      });
    }
    // Link the creation-day daily note at its actual resolved path; a repaired
    // daily that was moved is linked where it actually lives (C2).
    const dailyPath = daily.path || plan.dailyPath;

    // 2. Invoke the designated owner with the captured metadata.
    const metadataFields = buildMetadata({
      id: recordId,
      type: "task",
      title,
      day: plan.created_day,
      timestamp: plan.dateCreated,
      timeZone: plan.created_timezone,
      dailyPath,
      origin: plan.sourcePath,
    });
    /** @type {Record<string, unknown>} */
    const customFrontmatter = {
      id: recordId,
      daily: metadataFields.daily,
    };
    // Ticket 16: creation metadata lives in the System/Data sidecar, not in
    // the visible task frontmatter. Recording it here is not readiness; the
    // template completion marker is still the only readiness proof.
    if (deps.sidecar && typeof deps.sidecar.recordCreation === "function") {
      await deps.sidecar.recordCreation({
        kind: "task",
        recordId,
        day: String(plan.created_day),
        timezone: String(plan.created_timezone),
      });
    }
    if (metadataFields.origin) customFrontmatter.origin = metadataFields.origin;
    if (plan.area) customFrontmatter.area = plan.area;
    if (plan.client) customFrontmatter.client = plan.client;
    if (plan.contacts) customFrontmatter.contacts = plan.contacts;
    if (plan.meeting) customFrontmatter.meeting = plan.meeting;

    const taskData = {
      title,
      status,
      scheduled: plan.scheduled || undefined,
      due: plan.due || undefined,
      dateCreated: plan.dateCreated,
      details: plan.details,
      customFrontmatter,
    };
    if (plan.projects) taskData.projects = plan.projects;
    if (plan.recurrence) taskData.recurrence = plan.recurrence;

    /** @type {string} */
    let createdPath;
    try {
      await deps.plugins.tasknotes.ready();
      const created = await deps.plugins.tasknotes.create(taskData);
      createdPath = created.path;
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      const failure = { code: "task-creation-failed", message };
      await journalRecord(operationId, "create-task", STATE.DEPENDENCY_UNAVAILABLE, {
        error: failure,
      });
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        recordId,
        input: plan,
        error: failure,
      });
    }
    await journalRecord(operationId, "create-task", "pending", { createdPath });

    // 3. Await the file-specific initialization condition.
    const ready = await waitForInitialized(createdPath, { kind: "task", id: recordId });
    if (!ready.ok) {
      const error = {
        code: "initialization-timeout",
        message: "Task did not finish initializing: " + ready.reason,
      };
      await journalRecord(operationId, "create-task", STATE.INITIALIZATION_INCOMPLETE, {
        error,
      });
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        path: createdPath,
        input: plan,
        error,
      });
    }

    // 4. Native rename to the final timestamp-plus-short-ID filename.
    const finalized = await finalizePath({
      operationId,
      recordId,
      createdPath,
      intendedPath: plan.intendedPath,
    });
    if (finalized.state !== STATE.SUCCESS) return finalized;

    // 5. TaskNotes cache readiness before success is reported.
    const cached = await waitForTaskCache(finalized.path);
    if (!cached) {
      const error = {
        code: "tasknotes-cache-timeout",
        message: "TaskNotes did not expose the created task in time.",
      };
      await journalRecord(operationId, "create-task", STATE.INITIALIZATION_INCOMPLETE, {
        error,
        targetPath: finalized.path,
      });
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        path: finalized.path,
        input: plan,
        error,
      });
    }

    const success = result(STATE.SUCCESS, {
      operationId,
      recordId,
      path: finalized.path,
      initialized: true,
      title,
      status,
    });
    await journalRecord(operationId, "create-task", STATE.SUCCESS, {
      result: success,
      targetPath: finalized.path,
    });
    await refreshTaskViews().catch(() => undefined);
    emit({ type: "task-created", recordId, path: finalized.path });
    return success;
  }

  /**
   * @param {{ operationId: string, recordId: string, createdPath: string, intendedPath: string }} input
   */
  async function finalizePath(input) {
    const { operationId, recordId, createdPath, intendedPath } = input;
    if (createdPath === intendedPath) {
      return result(STATE.SUCCESS, { operationId, path: createdPath });
    }
    if (await deps.vault.exists(intendedPath)) {
      const existing = await readRecord(intendedPath);
      if (existing && String(existing.id) === recordId) {
        return result(STATE.SUCCESS, { operationId, path: intendedPath });
      }
      const error = {
        code: "filename-conflict",
        message: "Target filename already exists: " + intendedPath,
      };
      await journalRecord(operationId, "create-task", STATE.CONFLICT, {
        error,
        targetPath: intendedPath,
      });
      return result(STATE.CONFLICT, { operationId, recordId, path: createdPath, error });
    }
    try {
      await deps.vault.rename(createdPath, intendedPath);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      const failure = { code: "rename-failed", message };
      await journalRecord(operationId, "create-task", STATE.INITIALIZATION_INCOMPLETE, {
        error: failure,
        targetPath: intendedPath,
      });
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        path: createdPath,
        error: failure,
      });
    }
    await journalRecord(operationId, "create-task", "pending", { targetPath: intendedPath });
    return result(STATE.SUCCESS, { operationId, path: intendedPath });
  }

  /**
   * Retry path: inspect the recorded target first, then search current records
   * for the allocated identity. Never create a suffixed replacement, never
   * re-run Templater, never redispatch with changed input.
   * @param {import("./journal.js").JournalOperation} prior
   * @param {{ type: string, fields: Record<string, any>, context: Record<string, any> }} request
   */
  async function resumeOperation(prior, request) {
    if (prior.state === STATE.SUCCESS) {
      return prior.result || result(STATE.SUCCESS, { operationId: prior.operationId });
    }
    if (prior.kind !== "create-task") {
      return (
        prior.result || result(prior.state, { operationId: prior.operationId, input: prior.input })
      );
    }
    if (prior.state === STATE.VALIDATION_ERROR) {
      return result(STATE.VALIDATION_ERROR, {
        operationId: prior.operationId,
        errors: (prior.error && prior.error.errors) || [],
        input: prior.input,
      });
    }
    if (planInputChanged(prior.input || {}, request.fields || {})) {
      return result(STATE.CONFLICT, {
        operationId: prior.operationId,
        recordId: prior.recordId,
        error: {
          code: "operation-input-changed",
          message:
            "This operation already has a captured plan; start a new capture for changed input.",
        },
      });
    }

    /** @type {string | null} */
    let path = null;
    // Always resolve identity uniqueness first: a duplicate UUID is a conflict
    // even when the originally recorded path still exists.
    if (prior.recordId) {
      const located = await deps.plugins.tasknotes.findPathById(prior.recordId);
      if (located.state === "conflict") {
        return result(STATE.CONFLICT, {
          operationId: prior.operationId,
          recordId: prior.recordId,
          error: {
            code: "duplicate-record-identity",
            message: "More than one record carries the allocated id " + prior.recordId,
          },
        });
      }
      if (located.state === "found") path = located.path || null;
    }
    if (!path) {
      for (const candidate of [prior.targetPath, prior.createdPath]) {
        if (candidate && (await deps.vault.exists(candidate))) {
          path = candidate;
          break;
        }
      }
    }

    if (!path) {
      // Dispatch evidence, not journal state, decides safe redispatch (the rule
      // shared with note/entity retries): a documented pre-dispatch failure
      // (for example the daily dependency) may re-run the same immutable plan.
      // A dispatched target that vanished stays a repair case.
      if (prior.createdPath == null) {
        const plan = prior.input || {};
        const planCheck = validateStoredPlan(plan);
        if (!planCheck.ok) {
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId: prior.operationId,
            recordId: prior.recordId,
            input: plan,
            error: {
              code: "incompatible-journal-plan",
              message:
                "Stored creation plan is incomplete (missing " +
                planCheck.missing.join(", ") +
                "); no record was created.",
            },
          });
        }
        // The plugin may not have created the file yet; the immutable plan is
        // reused, so midnight or changed input cannot alter it.
        return performTaskCreation({
          operationId: prior.operationId,
          recordId: prior.recordId || "",
          plan,
        });
      }
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId: prior.recordId,
        error: {
          code: "original-target-missing",
          message: "The incomplete record is no longer present; no replacement was created.",
        },
        input: prior.input,
      });
    }

    const recordId = prior.recordId || "";
    const planCheck = validateStoredPlan(prior.input || {});
    if (!planCheck.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path,
        input: prior.input,
        error: {
          code: "incompatible-journal-plan",
          message:
            "Stored creation plan is incomplete (missing " +
            planCheck.missing.join(", ") +
            "); the existing record was left unchanged.",
        },
      });
    }
    const ready = await waitForInitialized(path, { kind: "task", id: recordId });
    if (!ready.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path,
        error: {
          code: "still-incomplete",
          message: "Record is still not initialized: " + ready.reason,
        },
        input: prior.input,
      });
    }
    /** @type {Record<string, any>} */
    const plan = prior.input || {};
    const finalized = await finalizePath({
      operationId: prior.operationId,
      recordId,
      createdPath: path,
      intendedPath: plan.intendedPath,
    });
    if (finalized.state !== STATE.SUCCESS) return finalized;
    const cached = await waitForTaskCache(finalized.path);
    if (!cached) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path: finalized.path,
        error: {
          code: "tasknotes-cache-timeout",
          message: "TaskNotes did not expose the task in time.",
        },
      });
    }
    const success = result(STATE.SUCCESS, {
      operationId: prior.operationId,
      recordId,
      path: finalized.path,
      initialized: true,
      recovered: true,
    });
    await journalRecord(prior.operationId, "create-task", STATE.SUCCESS, {
      result: success,
    });
    await refreshTaskViews().catch(() => undefined);
    emit({ type: "task-created", recordId, path: finalized.path, recovered: true });
    return success;
  }

  /**
   * @param {{ operationId?: string, taskId: string, status?: string | null, scheduled?: string | null, due?: string | null, recurrence?: string | null, recurrence_anchor?: "scheduled" | "completion" | null, projects?: string[] | null, area?: string | null, client?: string | null }} input
   */
  async function changeTask(input) {
    const operationId = input.operationId || uuid();
    if (!input.taskId) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        errors: [{ field: "taskId", message: "A task ID is required." }],
      });
    }
    /** @type {Array<{ field: string, message: string }>} */
    const errors = [];
    if (input.status != null && !schemas.isStatus(String(input.status))) {
      errors.push({ field: "status", message: "Unknown status: " + input.status });
    }
    for (const field of ["scheduled", "due"]) {
      const value = input[field];
      if (value != null && value !== "" && !dates.parseDay(String(value))) {
        errors.push({ field, message: "Expected YYYY-MM-DD: " + value });
      }
    }
    if (input.recurrence !== undefined && input.recurrence !== null) {
      const normalizedRule = recurrence.normalizeRecurrenceInput(input.recurrence);
      if (!normalizedRule.ok) {
        errors.push({ field: "recurrence", message: String(normalizedRule.message) });
      }
    }
    if (
      input.recurrence_anchor !== undefined &&
      input.recurrence_anchor !== null &&
      input.recurrence_anchor !== "scheduled" &&
      input.recurrence_anchor !== "completion"
    ) {
      errors.push({
        field: "recurrence_anchor",
        message: "Recurrence anchor must be scheduled or completion.",
      });
    }
    errors.push(
      ...schemas.findTemplateDelimiters(
        {
          status: input.status,
          scheduled: input.scheduled,
          due: input.due,
          recurrence: input.recurrence,
          projects: input.projects,
          area: input.area,
          client: input.client,
        },
        "input"
      )
    );
    if (errors.length > 0) return result(STATE.VALIDATION_ERROR, { operationId, errors });

    // Lookup, already-satisfied check, native mutation and confirmation all run
    // under the task identity lock so two changes cannot interleave.
    return deps.serializer.run("task:" + input.taskId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      if (prior) {
        // An operation ID is reusable only for the exact same change request.
        if (prior.kind !== "change-task") {
          return result(STATE.CONFLICT, {
            operationId,
            error: {
              code: "operation-id-reused",
              message: "This operation ID already belongs to a different operation.",
            },
          });
        }
        const priorInput = prior.input || {};
        /** @param {unknown} value */
        const canonical = (value) =>
          value === undefined || value === null || value === "" ? null : String(value);
        // Presence matters for relationship changes: undefined leaves a field
        // alone, null/[] clears it, and a value sets it.
        /** @param {unknown} value */
        const canonicalRelationship = (value) => {
          if (value === undefined) return "unchanged";
          if (value === null || value === "") return "none";
          if (Array.isArray(value)) return JSON.stringify(value.map(String));
          return String(value);
        };
        const requestMatches =
          String(priorInput.taskId) === String(input.taskId) &&
          ["status", "scheduled", "due", "recurrence", "recurrence_anchor"].every(
            (field) =>
              input[field] === undefined ||
              canonical(input[field]) === canonical(priorInput[field])
          ) &&
          ["projects", "area", "client"].every(
            (field) =>
              canonicalRelationship(input[field]) ===
              canonicalRelationship(priorInput[field])
          );
        if (!requestMatches) {
          return result(STATE.CONFLICT, {
            operationId,
            recordId: prior.recordId || null,
            error: {
              code: "operation-input-changed",
              message:
                "This operation already captured a different change; start a new operation for changed input.",
            },
          });
        }
        if (prior.state === STATE.SUCCESS) {
          // Return the original result without repeating the task mutation.
          // The task is re-resolved by identity so a rename is reflected and
          // a deleted or duplicated target is reported.
          const retained = await deps.plugins.tasknotes.findPathById(input.taskId);
          if (retained.state === "conflict") {
            return result(STATE.CONFLICT, {
              operationId,
              recordId: input.taskId,
              path: null,
              duplicatePaths: retained.paths || [],
              error: {
                code: "duplicate-task-id",
                message: "More than one task record has id " + input.taskId,
              },
            });
          }
          if (retained.state === "missing") {
            return result(STATE.CONFLICT, {
              operationId,
              recordId: input.taskId,
              path: null,
              prior: prior.result || null,
              error: {
                code: "original-target-missing",
                message:
                  "The task record for this completed operation is no longer present; no result was recreated.",
              },
            });
          }
          const original = prior.result || result(STATE.SUCCESS, { operationId });
          return Object.assign({}, original, {
            path: retained.path || null,
            resolvedPath: true,
          });
        }
      }

      const located = await deps.plugins.tasknotes.findPathById(input.taskId);
      if (located.state === "missing") {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: [{ field: "taskId", message: "No task record has id " + input.taskId }],
        });
      }
      if (located.state === "conflict") {
        return result(STATE.CONFLICT, {
          operationId,
          error: {
            code: "duplicate-task-id",
            message: "More than one task record has id " + input.taskId,
          },
        });
      }
      const path = located.path;
      const readiness = await inspectTaskPath(path);
      if (!readiness.ok) {
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          recordId: input.taskId,
          path,
          error: {
            code: "record-not-initialized",
            message: "Task record is not initialized: " + readiness.reason,
          },
        });
      }
      const before = await readRecord(path);
      if (!before) {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: [{ field: "taskId", message: "Task file is missing: " + path }],
        });
      }
      // Finish evidence for an already-confirmed change from the journaled
      // context: replay the original performed time, do not repeat the
      // native mutation.
      if (prior && prior.state === "evidence-pending" && prior.evidence) {
        const context = prior.evidence;
        const repaired = await repairOutcomeEvidence({
          taskId: input.taskId,
          occurrenceDate: null,
          action: /** @type {any} */ (context.action),
          undone: context.undone ? /** @type {any} */ (context.undone) : null,
          operationId,
          performedAt: context.performedAt ? String(context.performedAt) : null,
          since: context.since ? String(context.since) : null,
          until: context.until ? String(context.until) : null,
          record: before,
        });
        if (repaired.ok) {
          const success = result(STATE.SUCCESS, {
            operationId,
            recordId: input.taskId,
            path,
            task: normalizeTaskRow(path, before),
            evidence: [repaired.entry],
            evidenceRecovered: true,
          });
          await journalRecord(operationId, "change-task", STATE.SUCCESS, {
            recordId: input.taskId,
            targetPath: path,
            result: success,
            evidence: null,
          });
          return success;
        }
        const pending = result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.taskId,
          path,
          nativeAction: "applied",
          evidencePending: true,
          task: normalizeTaskRow(path, before),
          error: { code: "evidence-persistence-failed", message: repaired.message },
        });
        await journalRecord(operationId, "change-task", "evidence-pending", {
          recordId: input.taskId,
          targetPath: path,
          evidence: context,
          result: pending,
          error: { code: "evidence-persistence-failed", message: repaired.message },
        });
        return pending;
      }
      // Relationship changes (C6): a requested client must match the final
      // project's client to be compatible; the project remains authoritative
      // and any stray standalone fields are cleared. Removing a project
      // requires explicit resulting standalone ownership.
      const hasRelationshipChange =
        input.projects !== undefined || input.area !== undefined || input.client !== undefined;
      /** @type {string[]} */
      let persistProjects = [];
      /** @type {string | null} */
      let persistArea = null;
      /** @type {string | null} */
      let persistClient = null;
      /** @type {Record<string, unknown>} */
      const relationshipPatch = {};
      // Custom frontmatter updates (area/client) travel in their own object:
      // the native planner applies customFrontmatter after native mappings,
      // deleting keys whose value is null.
      /** @type {Record<string, unknown>} */
      const relationshipCustom = {};
      if (hasRelationshipChange) {
        /** @type {Array<{ field: string, message: string }>} */
        const relationshipErrors = [];
        /** @type {string | null | undefined} undefined leaves the field alone */
        let desiredProjectLink;
        /** @type {string | null | undefined} */
        let desiredAreaLink;
        /** @type {string | null | undefined} */
        let desiredClientLink;
        /** @type {string | null} */
        let desiredClientId = null;
        /** @param {string} locatedPath */
        const canonical = (locatedPath) =>
          "[[" + String(locatedPath).replace(/\.md$/i, "") + "]]";
        if (input.projects !== undefined) {
          const raw = Array.isArray(input.projects)
            ? input.projects.map(String).map((entry) => entry.trim()).filter(Boolean)
            : input.projects == null || input.projects === ""
              ? []
              : [String(input.projects).trim()];
          if (raw.length > 1) {
            relationshipErrors.push({
              field: "projects",
              message: "A task can belong to at most one project.",
            });
          } else if (raw.length === 1) {
            const located = await resolveRecordLink(raw[0], path, "project");
            if (located.state !== "found" || !located.record || !located.path) {
              relationshipErrors.push({
                field: "projects",
                message:
                  located.state === "conflict"
                    ? "The selected project identity is duplicated."
                    : "The selected project was not found.",
              });
            } else {
              desiredProjectLink = canonical(located.path);
            }
          } else {
            desiredProjectLink = null;
          }
        }
        if (input.area !== undefined) {
          if (input.area == null || input.area === "") desiredAreaLink = null;
          else {
            const located = await resolveRecordLink(String(input.area), path, "area");
            if (located.state !== "found" || !located.record || !located.path) {
              relationshipErrors.push({
                field: "area",
                message:
                  located.state === "conflict"
                    ? "The selected area identity is duplicated."
                    : "The selected area was not found.",
              });
            } else {
              desiredAreaLink = canonical(located.path);
            }
          }
        }
        if (input.client !== undefined) {
          if (input.client == null || input.client === "") desiredClientLink = null;
          else {
            const located = await projectFlow.resolveClientLink(String(input.client));
            if (located.state !== "found" || !located.link || !located.row) {
              relationshipErrors.push({
                field: "client",
                message:
                  located.state === "conflict"
                    ? "The selected client identity is duplicated."
                    : located.state === "ambiguous"
                      ? "The selected client link is ambiguous."
                      : located.state === "archived"
                        ? "Archived clients cannot be selected for new work."
                        : located.state === "uninitialized"
                          ? "The selected client record is not initialized."
                          : "The selected client was not found.",
              });
            } else {
              desiredClientLink = located.link;
              desiredClientId = located.row.id;
            }
          }
        }
        const currentProjects = taskSelectors
          .normalizeLinkList(before.projects)
          .map((entry) => "[[" + entry + "]]");
        const finalProjectLink =
          desiredProjectLink !== undefined ? desiredProjectLink : currentProjects[0] || null;
        /** @type {string | null} */
        let finalProjectClientId = null;
        if (finalProjectLink) {
          const located = await resolveRecordLink(finalProjectLink, path, "project");
          if (located.state === "found" && located.record && located.record.client) {
            const projectClient = await projectFlow.resolveClientLink(
              located.record.client
            );
            if (projectClient.state === "found" && projectClient.row) {
              finalProjectClientId = projectClient.row.id;
            }
          }
        }
        if (finalProjectLink) {
          // A matching direct client is compatible but never persisted: the
          // project owns area/client (no competing ownership fields).
          if (desiredClientLink !== undefined && desiredClientLink !== null) {
            if (!finalProjectClientId || finalProjectClientId !== desiredClientId) {
              relationshipErrors.push({
                field: "client",
                message:
                  "The selected client does not match the project's client; the project stays authoritative.",
              });
            }
          }
          if (desiredAreaLink !== undefined && desiredAreaLink !== null) {
            relationshipErrors.push({
              field: "area",
              message: "A project task derives its area from the project.",
            });
          }
        } else if (desiredClientLink && desiredAreaLink) {
          relationshipErrors.push({
            field: "client",
            message:
              "Standalone work selects an area or a client; client work belongs to the Clients area.",
          });
        }
        if (
          desiredProjectLink === null &&
          currentProjects.length > 0 &&
          input.area === undefined &&
          input.client === undefined
        ) {
          relationshipErrors.push({
            field: "projects",
            message:
              "Provide the resulting standalone area or client when removing a project.",
          });
        }
        if (relationshipErrors.length > 0) {
          return result(STATE.VALIDATION_ERROR, {
            operationId,
            recordId: input.taskId,
            path,
            errors: relationshipErrors,
          });
        }
        persistProjects = finalProjectLink ? [finalProjectLink] : [];
        if (finalProjectLink) {
          persistArea = null;
          persistClient = null;
          // area/client are custom frontmatter fields, not native TaskInfo
          // mappings: they travel through customFrontmatter, where null clears.
          relationshipCustom.area = null;
          relationshipCustom.client = null;
        } else {
          // Switching ownership between area and client clears the opposite
          // field; the desired final state mirrors the clearing patch so the
          // satisfaction check and confirmation agree with what is persisted.
          const switchingToArea =
            desiredAreaLink !== undefined &&
            desiredAreaLink !== null &&
            desiredClientLink === undefined;
          const switchingToClient =
            desiredClientLink !== undefined &&
            desiredClientLink !== null &&
            desiredAreaLink === undefined;
          persistArea =
            desiredAreaLink !== undefined
              ? desiredAreaLink
              : switchingToClient
                ? null
                : taskSelectors.normalizeLink(before.area) || null;
          persistClient =
            desiredClientLink !== undefined
              ? desiredClientLink
              : switchingToArea
                ? null
                : taskSelectors.normalizeLink(before.client) || null;
          if (desiredAreaLink !== undefined || desiredClientLink !== undefined) {
            relationshipCustom.area = persistArea === null ? null : persistArea;
            relationshipCustom.client = persistClient === null ? null : persistClient;
          }
        }
        if (desiredProjectLink !== undefined) {
          // projects is a native TaskInfo mapping: an owned key with an empty
          // list clears it through the native update path.
          relationshipPatch.projects = persistProjects.length > 0 ? persistProjects : undefined;
        }
        if (Object.keys(relationshipCustom).length > 0) {
          relationshipPatch.customFrontmatter = relationshipCustom;
        }
      }
      /** @param {unknown} value @returns {string[]} */
      const linkList = (value) => taskSelectors.normalizeLinkList(value);
      const relationshipSatisfied =
        !hasRelationshipChange ||
        (JSON.stringify(linkList(before.projects)) ===
          JSON.stringify(
            persistProjects.map((entry) => entry.replace(/^\[\[|\]\]$/g, ""))
          ) &&
          (taskSelectors.normalizeLink(before.area) || null) ===
            (persistArea ? taskSelectors.normalizeLink(persistArea) : null) &&
          (taskSelectors.normalizeLink(before.client) || null) ===
            (persistClient ? taskSelectors.normalizeLink(persistClient) : null));
      // The normalized request is journaled on every success, including a
      // no-op: a same-operation retry compares against the original request
      // instead of conflicting on a missing journal input.
      /** @type {Record<string, unknown>} */
      const journalInput = {
        taskId: input.taskId,
        status: input.status != null ? input.status : null,
        scheduled: input.scheduled !== undefined ? input.scheduled : null,
        due: input.due !== undefined ? input.due : null,
        recurrence: input.recurrence !== undefined ? input.recurrence : null,
        recurrence_anchor:
          input.recurrence_anchor !== undefined ? input.recurrence_anchor : null,
        // Presence matters: an unchanged relationship stays absent (JSON
        // drops undefined), while null/[] is a real clearing request.
        projects: input.projects,
        area: input.area,
        client: input.client,
      };
      const alreadySatisfied =
        relationshipSatisfied &&
        (input.status == null || String(before.status) === input.status) &&
        (input.scheduled === undefined || (before.scheduled || null) === (input.scheduled || null)) &&
        (input.due === undefined || (before.due || null) === (input.due || null)) &&
        (input.recurrence === undefined ||
          (input.recurrence === null
            ? !before.recurrence
            : String(before.recurrence) === String(input.recurrence))) &&
        (input.recurrence_anchor === undefined ||
          (input.recurrence_anchor === null
            ? !before.recurrence_anchor
            : String(before.recurrence_anchor || "scheduled") === String(input.recurrence_anchor)));
      if (alreadySatisfied) {
        // A satisfied command still reconciles a lagging evidence snapshot so
        // an already-persisted native change is recorded as unconfirmed
        // observation rather than attributed to this command.
        if (input.status !== undefined && deps.outcomes) {
          try {
            await deps.outcomes.observe(input.taskId, before, {
              before,
              source: "native-observation",
              performedAt: null,
              observedAt: deps.clock.timestamp(),
              reconcileBefore: true,
            });
          } catch (error) {
            if (typeof deps.notify === "function") {
              deps.notify(
                "Outcome evidence write failed: " +
                  (error && error.message ? error.message : String(error))
              );
            }
          }
        }
        const noop = result(STATE.SUCCESS, {
          operationId,
          recordId: input.taskId,
          path,
          task: normalizeTaskRow(path, before),
        });
        await journalRecord(operationId, "change-task", STATE.SUCCESS, {
          input: journalInput,
          recordId: input.taskId,
          targetPath: path,
          result: noop,
        });
        return noop;
      }

      await journalRecord(operationId, "change-task", "pending", {
        input: journalInput,
        recordId: input.taskId,
        targetPath: path,
      });

      // Reconcile any already-persisted change before mutating, so only this
      // command's own before -> after transition is attributed to it. A failed
      // prerequisite stops before the mutation, retryably: the post-change
      // observe must never attribute an older unobserved change to it.
      const startedAt = deps.clock.timestamp();
      if (input.status !== undefined && deps.outcomes) {
        try {
          await deps.outcomes.observe(input.taskId, before, {
            before,
            source: "native-observation",
            performedAt: null,
            observedAt: startedAt,
            reconcileBefore: true,
          });
        } catch (error) {
          const message = error && error.message ? String(error.message) : String(error);
          const failure = { code: "reconciliation-persistence-failed", message };
          await journalRecord(
            operationId,
            "change-task",
            prior && prior.state === "pending" ? "pending" : "reconciliation-pending",
            {
              recordId: input.taskId,
              targetPath: path,
              error: failure,
            }
          );
          if (typeof deps.notify === "function") {
            deps.notify("Outcome evidence write failed: " + message);
          }
          return result(STATE.DEPENDENCY_UNAVAILABLE, {
            operationId,
            recordId: input.taskId,
            path,
            nativeAction: "not-applied",
            retryable: true,
            error: failure,
          });
        }
      }

      try {
        if (input.status != null) {
          if (input.status === "completed") {
            await deps.plugins.tasknotes.complete(path, { correlationId: operationId });
          } else {
            await deps.plugins.tasknotes.setStatus(path, input.status, {
              correlationId: operationId,
            });
          }
        }
        if (input.scheduled !== undefined) {
          await deps.plugins.tasknotes.setScheduled(path, input.scheduled || null, {
            correlationId: operationId,
          });
        }
        if (input.due !== undefined) {
          await deps.plugins.tasknotes.setDue(path, input.due || null, {
            correlationId: operationId,
          });
        }
        if (
          input.recurrence !== undefined ||
          input.recurrence_anchor !== undefined ||
          Object.keys(relationshipPatch).length > 0
        ) {
          if (typeof deps.plugins.tasknotes.updateTask !== "function") {
            throw new Error("TaskNotes task update is unavailable.");
          }
          /** @type {Record<string, unknown>} */
          const patch = {};
          if (input.recurrence !== undefined) {
            // Native TaskNotes clears the mapped recurrence field when the
            // patch owns the key with an undefined value; a set/change keeps
            // the native DTSTART/schedule behavior.
            patch.recurrence = input.recurrence === null ? undefined : String(input.recurrence);
          }
          if (input.recurrence_anchor !== undefined) {
            patch.recurrence_anchor = input.recurrence_anchor;
          }
          // Relationship patch: undefined owns the key and clears it, so a
          // project assignment removes stray standalone ownership fields.
          for (const [key, value] of Object.entries(relationshipPatch)) {
            patch[key] = value;
          }
          await deps.plugins.tasknotes.updateTask(path, patch, {
            correlationId: operationId,
          });
        }
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        const failure = { code: "task-change-failed", message };
        await journalRecord(operationId, "change-task", STATE.DEPENDENCY_UNAVAILABLE, {
          error: failure,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.taskId,
          path,
          error: failure,
        });
      }

      const after = await readRecord(path);
      /** @type {Array<Record<string, unknown>>} */
      let evidence = [];
      let evidenceConflict = false;
      if (input.status !== undefined && deps.outcomes) {
        // Confirmed shared command: the operation time is a known action
        // time (C4). Native status events remain observed-only. The snapshot
        // was reconciled before the mutation, so only this command's own
        // transition is attributed to it.
        const performedAt = deps.clock.timestamp();
        const wasCompleted = String(before.status || "") === "completed";
        const transitionAction =
          input.status === "completed"
            ? "complete"
            : wasCompleted && String(input.status) !== "completed"
              ? "undo"
              : null;
        try {
          const observed = await deps.outcomes.observe(input.taskId, after || before, {
            before,
            source: "shared-command",
            operationId,
            performedAt,
            observedAt: performedAt,
          });
          evidence = observed.added.slice();
          if (
            evidence.length === 0 &&
            transitionAction &&
            !isRecurring(before) &&
            !isRecurring(after || before)
          ) {
            const claimed = await deps.outcomes.claim(input.taskId, {
              operationId,
              occurrenceDate: null,
              action: /** @type {any} */ (transitionAction),
              since: startedAt,
              performedAt,
            });
            if (claimed.state === "conflict") evidenceConflict = true;
            else if (claimed.entry) evidence = [claimed.entry];
          }
          if (transitionAction && !isRecurring(after || before)) {
            const confirmedRow = await deps.outcomes.confirm({
              taskId: input.taskId,
              occurrenceDate: null,
              action: /** @type {any} */ (transitionAction),
              operationId,
              performedAt,
            });
            if (confirmedRow.entry) evidence = [confirmedRow.entry];
          }
        } catch (error) {
          // The native change is confirmed but its evidence could not be
          // persisted. Keep the confirmed time in the operation journal so a
          // same-ID retry can finish evidence without changing the task again.
          const message = error && error.message ? String(error.message) : String(error);
          const pending = result(STATE.DEPENDENCY_UNAVAILABLE, {
            operationId,
            recordId: input.taskId,
            path,
            nativeAction: "applied",
            evidencePending: true,
            task: normalizeTaskRow(path, after || before),
            error: { code: "evidence-persistence-failed", message },
          });
          await journalRecord(operationId, "change-task", "evidence-pending", {
            recordId: input.taskId,
            targetPath: path,
            evidence: {
              taskId: input.taskId,
              occurrenceDate: null,
              action: transitionAction,
              undone:
                transitionAction === "undo" ? "complete" : null,
              performedAt,
              since: startedAt,
              until: deps.clock.timestamp(),
            },
            result: pending,
            error: { code: "evidence-persistence-failed", message },
          });
          if (typeof deps.notify === "function") {
            deps.notify("Outcome evidence write failed: " + message);
          }
          return pending;
        }
      }
      const success = result(STATE.SUCCESS, {
        operationId,
        recordId: input.taskId,
        path,
        task: normalizeTaskRow(path, after || before),
        evidence,
        evidenceConflict,
      });
      await journalRecord(operationId, "change-task", STATE.SUCCESS, {
        recordId: input.taskId,
        targetPath: path,
        result: success,
      });
      emit({ type: "task-changed", recordId: input.taskId, path, task: success.task });
      return success;
    });
  }

  /**
   * Build the confirmed occurrence state returned by resolveOccurrence.
   * @param {{ operationId: string, taskId: string, path: string, occurrenceDate: string, action: string, record: Record<string, unknown>, alreadySatisfied: boolean, evidence: Array<Record<string, unknown>>, evidenceError?: string | null, evidenceRecovered?: boolean }} input
   */
  function occurrenceSuccess(input) {
    const state = recurrence.outcomeInstances(input.record);
    const outcome = recurrence.occurrenceOutcome(state, input.occurrenceDate);
    const status = String(input.record.status || "");
    return result(STATE.SUCCESS, {
      operationId: input.operationId,
      recordId: input.taskId,
      path: input.path,
      action: input.action,
      occurrenceDate: input.occurrenceDate,
      alreadySatisfied: input.alreadySatisfied,
      occurrence: {
        date: input.occurrenceDate,
        complete: outcome.complete,
        skipped: outcome.skipped,
        outstanding: !outcome.complete && !outcome.skipped,
      },
      parent: {
        id: input.taskId,
        status,
        active: !schemas.isTerminalStatus(status),
      },
      evidence: input.evidence,
      evidenceError: input.evidenceError || null,
      evidenceRecovered: input.evidenceRecovered === true,
    });
  }

  /**
   * Result for a native occurrence action that is applied but whose durable
   * evidence is still pending (contract C4/C3). The caller must retry with
   * the same operation ID; the retry finishes evidence without toggling.
   * @param {{ operationId: string, taskId: string, path: string, occurrenceDate: string, action: string, record: Record<string, unknown>, message: string, evidence?: Array<Record<string, unknown>> }} input
   */
  function occurrencePendingResult(input) {
    const draft = occurrenceSuccess({
      operationId: input.operationId,
      taskId: input.taskId,
      path: input.path,
      occurrenceDate: input.occurrenceDate,
      action: input.action,
      record: input.record,
      alreadySatisfied: false,
      evidence: input.evidence || [],
      evidenceError: input.message,
    });
    return Object.assign({}, draft, {
      state: STATE.DEPENDENCY_UNAVAILABLE,
      nativeAction: "applied",
      evidencePending: true,
      error: {
        code: "evidence-persistence-failed",
        message: input.message || "Outcome evidence could not be persisted.",
      },
    });
  }

  /**
   * Finish evidence for a confirmed action from journaled context, replaying
   * the original performed time and never repeating the native mutation.
   * @param {{ taskId: string, occurrenceDate: string | null, action: "complete" | "skip" | "undo", undone?: "complete" | "skip" | null, operationId: string, performedAt: string | null, since?: string | null, until?: string | null, record: Record<string, unknown> }} input
   */
  async function repairOutcomeEvidence(input) {
    if (!deps.outcomes) {
      return { ok: false, message: "Outcome evidence is unavailable." };
    }
    try {
      const repaired = await deps.outcomes.repairConfirmedOutcome({
        taskId: input.taskId,
        occurrenceDate: input.occurrenceDate || null,
        action: input.action,
        undone: input.undone || null,
        operationId: input.operationId,
        performedAt: input.performedAt || null,
        since: input.since || null,
        until: input.until || null,
        observedAt: deps.clock.timestamp(),
        record: input.record,
      });
      return { ok: true, entry: repaired.entry };
    } catch (error) {
      const message = error && error.message ? String(error.message) : String(error);
      if (typeof deps.notify === "function") {
        deps.notify("Outcome evidence write failed: " + message);
      }
      return { ok: false, message };
    }
  }

  /**
   * Wait for the persisted occurrence state the caller requested. TaskNotes
   * returns before Obsidian's metadata cache necessarily reflects the write,
   * so confirmation is bounded and retried instead of guessed.
   * @param {string} path
   * @param {string} occurrenceDate
   * @param {"complete" | "skip" | "undo"} action
   */
  async function waitForOccurrenceOutcome(path, occurrenceDate, action) {
    const deadline = nowMs() + cacheTimeoutMs;
    /** @type {Record<string, unknown> | null} */
    let last = null;
    for (;;) {
      const record = await readRecord(path);
      if (record) {
        last = record;
        const outcome = recurrence.occurrenceOutcome(
          recurrence.outcomeInstances(record),
          occurrenceDate
        );
        if (action === "complete" && outcome.complete) return { ok: true, record };
        if (action === "skip" && outcome.skipped) return { ok: true, record };
        if (action === "undo" && !outcome.complete && !outcome.skipped) {
          return { ok: true, record };
        }
      }
      if (nowMs() >= deadline) return { ok: false, record: last };
      await sleep(pollMs);
    }
  }

  /**
   * Resolve one occurrence of a recurring parent through the native TaskNotes
   * recurring operations (contract C3/C4). `tasks.complete` is never used for
   * an occurrence, retry never toggles an already-satisfied date back, and the
   * confirmed command time is the only performed_at recorded for the
   * transition.
   * @param {{ operationId?: string, taskId: string, occurrenceDate: string, action: "complete" | "skip" | "undo" }} input
   */
  async function resolveOccurrence(input) {
    const operationId = input.operationId || uuid();
    /** @type {Array<{ field: string, message: string }>} */
    const errors = [];
    if (!input.taskId) {
      errors.push({ field: "taskId", message: "A task ID is required." });
    }
    if (!input.occurrenceDate || !dates.parseDay(String(input.occurrenceDate))) {
      errors.push({
        field: "occurrenceDate",
        message: "Expected a calendar date (YYYY-MM-DD): " + String(input.occurrenceDate),
      });
    }
    if (!recurrence.ACTIONS.includes(input.action)) {
      errors.push({
        field: "action",
        message: "Action must be complete, skip, or undo.",
      });
    }
    if (errors.length > 0) return result(STATE.VALIDATION_ERROR, { operationId, errors });

    const occurrenceDate = String(input.occurrenceDate);
    const action = input.action;

    // Lookup, satisfaction check, native toggle, and confirmation run under
    // the task identity lock so two occurrence operations cannot interleave.
    return deps.serializer.run("task:" + input.taskId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      if (prior) {
        // An operation ID is reusable only for the exact same occurrence
        // request. A reused ID for another task, date, or action is a
        // conflict, never an unrelated success (contract C3).
        if (prior.kind !== "resolve-occurrence") {
          return result(STATE.CONFLICT, {
            operationId,
            error: {
              code: "operation-id-reused",
              message: "This operation ID already belongs to a different operation.",
            },
          });
        }
        const priorInput = prior.input || {};
        const sameRequest =
          String(priorInput.taskId) === String(input.taskId) &&
          String(priorInput.occurrenceDate) === occurrenceDate &&
          String(priorInput.action) === action;
        if (!sameRequest) {
          return result(STATE.CONFLICT, {
            operationId,
            recordId: prior.recordId || null,
            error: {
              code: "operation-input-changed",
              message:
                "This operation already resolved a different occurrence; start a new operation for another outcome.",
            },
          });
        }
        if (prior.state === STATE.SUCCESS) {
          // Repeated submission returns the original outcome without toggling
          // again, even if a later native action changed the series. The
          // record is re-resolved by identity so a rename cannot return a
          // stale path, and a deleted or duplicated target is reported.
          const retained = await deps.plugins.tasknotes.findPathById(input.taskId);
          if (retained.state === "conflict") {
            return result(STATE.CONFLICT, {
              operationId,
              recordId: input.taskId,
              path: null,
              duplicatePaths: retained.paths || [],
              error: {
                code: "duplicate-task-id",
                message: "More than one task record has id " + input.taskId,
              },
            });
          }
          if (retained.state === "missing") {
            return result(STATE.CONFLICT, {
              operationId,
              recordId: input.taskId,
              path: null,
              occurrenceDate,
              action,
              prior: prior.result || null,
              error: {
                code: "original-target-missing",
                message:
                  "The task record for this completed operation is no longer present; no result was recreated.",
              },
            });
          }
          const retainedPath = retained.path || null;
          const original = prior.result || result(STATE.SUCCESS, { operationId });
          return Object.assign({}, original, {
            path: retainedPath,
            resolvedPath: true,
          });
        }
      }

      const located = await deps.plugins.tasknotes.findPathById(input.taskId);
      if (located.state === "missing") {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: [{ field: "taskId", message: "No task record has id " + input.taskId }],
        });
      }
      if (located.state === "conflict") {
        return result(STATE.CONFLICT, {
          operationId,
          error: {
            code: "duplicate-task-id",
            message: "More than one task record has id " + input.taskId,
          },
        });
      }
      const path = located.path;
      const readiness = await inspectTaskPath(path);
      if (!readiness.ok) {
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          recordId: input.taskId,
          path,
          error: {
            code: "record-not-initialized",
            message: "Task record is not initialized: " + readiness.reason,
          },
        });
      }
      const before = await readRecord(path);
      if (!before) {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: [{ field: "taskId", message: "Task file is missing: " + path }],
        });
      }
      // Finish evidence for an already-confirmed action from the journaled
      // context before any current-series validation: a later recurrence edit
      // must not block recovery of the retained confirmed outcome. The
      // original performed time is replayed and no native toggle is repeated.
      if (prior && prior.state === "evidence-pending" && prior.evidence) {
        const context = prior.evidence;
        const repaired = await repairOutcomeEvidence({
          taskId: input.taskId,
          occurrenceDate,
          action,
          undone: context.undone ? /** @type {any} */ (context.undone) : null,
          operationId,
          performedAt: context.performedAt ? String(context.performedAt) : null,
          since: context.since ? String(context.since) : null,
          until: context.until ? String(context.until) : null,
          record: before,
        });
        if (repaired.ok) {
          const success = occurrenceSuccess({
            operationId,
            taskId: input.taskId,
            path,
            occurrenceDate,
            action,
            record: before,
            alreadySatisfied: true,
            evidence: [repaired.entry],
            evidenceRecovered: true,
          });
          await journalRecord(operationId, "resolve-occurrence", STATE.SUCCESS, {
            recordId: input.taskId,
            targetPath: path,
            result: success,
            evidence: null,
          });
          emit({
            type: "occurrence-resolved",
            recordId: input.taskId,
            path,
            occurrenceDate,
            action,
            parentStatus: String(before.status || ""),
            recovered: true,
          });
          return success;
        }
        const pending = occurrencePendingResult({
          operationId,
          taskId: input.taskId,
          path,
          occurrenceDate,
          action,
          record: before,
          message: repaired.message,
        });
        await journalRecord(operationId, "resolve-occurrence", "evidence-pending", {
          recordId: input.taskId,
          targetPath: path,
          evidence: context,
          result: pending,
          error: { code: "evidence-persistence-failed", message: repaired.message },
        });
        return pending;
      }

      if (!isRecurring(before)) {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          recordId: input.taskId,
          path,
          errors: [
            {
              field: "taskId",
              message: "Task is not recurring; use changeTask for whole-task status.",
            },
          ],
        });
      }
      if (schemas.isTerminalStatus(String(before.status || ""))) {
        // A completed or cancelled series has no working occurrence: an
        // occurrence action must refuse rather than mutate terminal history.
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          recordId: input.taskId,
          path,
          errors: [
            {
              field: "taskId",
              message:
                "The recurring series is " +
                String(before.status) +
                "; occurrence actions are unavailable.",
            },
          ],
        });
      }

      const startedAt = deps.clock.timestamp();
      /** @type {string | null} */
      let evidenceError = null;
      /** @param {unknown} error */
      const noteEvidenceError = (error) => {
        evidenceError = error && /** @type {any} */ (error).message
          ? String(/** @type {any} */ (error).message)
          : String(error);
        if (typeof deps.notify === "function") {
          deps.notify("Outcome evidence write failed: " + evidenceError);
        }
      };

      const beforeState = recurrence.outcomeInstances(before);
      const currentOutcome = recurrence.occurrenceOutcome(beforeState, occurrenceDate);
      const satisfied =
        action === "complete"
          ? currentOutcome.complete
          : action === "skip"
            ? currentOutcome.skipped
            : !currentOutcome.complete && !currentOutcome.skipped;
      if (satisfied) {
        // No native action is taken here, so a failed reconciliation write
        // stays best-effort and cannot misattribute anything.
        if (deps.outcomes) {
          try {
            await deps.outcomes.observe(input.taskId, before, {
              before,
              source: "native-observation",
              observedAt: startedAt,
              reconcileBefore: true,
            });
          } catch (error) {
            noteEvidenceError(error);
          }
        }
        /** @type {Array<Record<string, unknown>>} */
        let evidence = [];
        // A retried operation that already dispatched (pending journal state)
        // may have been observed only by a native event; attach that row to
        // this operation instead of toggling again. performed_at is left
        // untouched: the native observation carries no action time.
        if (deps.outcomes && prior && prior.state === "pending") {
          try {
            const claimed = await deps.outcomes.claim(input.taskId, {
              operationId,
              occurrenceDate,
              action,
              since: prior.updatedAt || startedAt,
              performedAt: null,
            });
            if (claimed.state === "conflict") {
              const failure = {
                code: "operation-evidence-conflict",
                message:
                  "This operation already recorded a different occurrence outcome; no second outcome was attached.",
              };
              await journalRecord(operationId, "resolve-occurrence", STATE.CONFLICT, {
                error: failure,
              });
              return result(STATE.CONFLICT, {
                operationId,
                recordId: input.taskId,
                path,
                occurrenceDate,
                action,
                error: failure,
              });
            }
            if (claimed.entry) evidence = [claimed.entry];
          } catch (error) {
            noteEvidenceError(error);
          }
        }
        const noop = occurrenceSuccess({
          operationId,
          taskId: input.taskId,
          path,
          occurrenceDate,
          action,
          record: before,
          alreadySatisfied: true,
          evidence,
          evidenceError,
        });
        await journalRecord(operationId, "resolve-occurrence", STATE.SUCCESS, {
          recordId: input.taskId,
          targetPath: path,
          result: noop,
        });
        return noop;
      }

      // A stale snapshot must be persisted before the native action: the
      // post-action observe reports only the actual before -> after delta, so
      // an older unobserved transition must never inherit this command's
      // time. A failed prerequisite stops before toggling, retryably.
      if (deps.outcomes) {
        try {
          await deps.outcomes.observe(input.taskId, before, {
            before,
            source: "native-observation",
            observedAt: startedAt,
            reconcileBefore: true,
          });
        } catch (error) {
          const message = error && error.message ? String(error.message) : String(error);
          const failure = { code: "reconciliation-persistence-failed", message };
          await journalRecord(
            operationId,
            "resolve-occurrence",
            prior && prior.state === "pending" ? "pending" : "reconciliation-pending",
            {
              input: { taskId: input.taskId, occurrenceDate, action },
              recordId: input.taskId,
              targetPath: path,
              error: failure,
            }
          );
          if (typeof deps.notify === "function") {
            deps.notify("Outcome evidence write failed: " + message);
          }
          return result(STATE.DEPENDENCY_UNAVAILABLE, {
            operationId,
            recordId: input.taskId,
            path,
            occurrenceDate,
            action,
            nativeAction: "not-applied",
            retryable: true,
            error: failure,
          });
        }
      }

      await journalRecord(operationId, "resolve-occurrence", "pending", {
        input: { taskId: input.taskId, occurrenceDate, action },
        recordId: input.taskId,
        targetPath: path,
      });

      try {
        if (
          typeof deps.plugins.tasknotes.toggleCompleteInstance !== "function" ||
          typeof deps.plugins.tasknotes.toggleSkippedInstance !== "function"
        ) {
          throw new Error("TaskNotes recurring occurrence operations are unavailable.");
        }
        if (action === "complete") {
          await deps.plugins.tasknotes.toggleCompleteInstance(path, occurrenceDate, {
            correlationId: operationId,
          });
        } else if (action === "skip") {
          await deps.plugins.tasknotes.toggleSkippedInstance(path, occurrenceDate, {
            correlationId: operationId,
          });
        } else if (currentOutcome.complete) {
          await deps.plugins.tasknotes.toggleCompleteInstance(path, occurrenceDate, {
            correlationId: operationId,
          });
        } else if (currentOutcome.skipped) {
          await deps.plugins.tasknotes.toggleSkippedInstance(path, occurrenceDate, {
            correlationId: operationId,
          });
        }
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        const failure = { code: "occurrence-change-failed", message };
        await journalRecord(operationId, "resolve-occurrence", STATE.DEPENDENCY_UNAVAILABLE, {
          error: failure,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.taskId,
          path,
          occurrenceDate,
          action,
          error: failure,
        });
      }

      const confirmed = await waitForOccurrenceOutcome(path, occurrenceDate, action);
      if (!confirmed.ok || !confirmed.record) {
        const failure = {
          code: "occurrence-state-mismatch",
          message:
            "TaskNotes did not confirm the requested occurrence outcome for " +
            occurrenceDate +
            ".",
        };
        await journalRecord(operationId, "resolve-occurrence", STATE.DEPENDENCY_UNAVAILABLE, {
          error: failure,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.taskId,
          path,
          occurrenceDate,
          action,
          error: failure,
        });
      }
      const after = confirmed.record;

      // Confirmed shared command: this operation time is an actual action
      // time. A native event may have recorded the same transition first; the
      // claim below attaches the operation and its confirmed time instead of
      // duplicating the row.
      const performedAt = deps.clock.timestamp();
      /** @type {Array<Record<string, unknown>>} */
      let evidence = [];
      if (deps.outcomes) {
        try {
          const observed = await deps.outcomes.observe(input.taskId, after, {
            before,
            source: "shared-command",
            operationId,
            performedAt,
            observedAt: performedAt,
          });
          evidence = observed.added.slice();
          if (evidence.length === 0) {
            const claimed = await deps.outcomes.claim(input.taskId, {
              operationId,
              occurrenceDate,
              action,
              since: startedAt,
              performedAt,
            });
            if (claimed.state === "conflict") {
              const failure = {
                code: "operation-evidence-conflict",
                message:
                  "This operation already recorded a different occurrence outcome; no second outcome was attached.",
              };
              await journalRecord(operationId, "resolve-occurrence", STATE.CONFLICT, {
                error: failure,
              });
              return result(STATE.CONFLICT, {
                operationId,
                recordId: input.taskId,
                path,
                occurrenceDate,
                action,
                error: failure,
              });
            }
            if (claimed.entry) evidence = [claimed.entry];
          }
          // Correlation may already own the row (a native event carried this
          // operation's context) without an action time; the confirmed
          // command supplies performed_at exactly once.
          const confirmedRow = await deps.outcomes.confirm({
            taskId: input.taskId,
            occurrenceDate,
            action,
            operationId,
            performedAt,
          });
          if (confirmedRow.entry) evidence = [confirmedRow.entry];
        } catch (error) {
          // The native action is confirmed but its evidence could not be
          // persisted. Keep the confirmed time in the operation journal so a
          // same-ID retry can finish evidence without toggling again.
          const message = error && error.message ? String(error.message) : String(error);
          const pending = occurrencePendingResult({
            operationId,
            taskId: input.taskId,
            path,
            occurrenceDate,
            action,
            record: after,
            message,
          });
          await journalRecord(operationId, "resolve-occurrence", "evidence-pending", {
            recordId: input.taskId,
            targetPath: path,
            evidence: {
              taskId: input.taskId,
              occurrenceDate,
              action,
              undone:
                action === "undo"
                  ? currentOutcome.complete
                    ? "complete"
                    : currentOutcome.skipped
                      ? "skip"
                      : null
                  : null,
              performedAt,
              since: startedAt,
              until: deps.clock.timestamp(),
            },
            result: pending,
            error: { code: "evidence-persistence-failed", message },
          });
          if (typeof deps.notify === "function") {
            deps.notify("Outcome evidence write failed: " + message);
          }
          return pending;
        }
      }

      const success = occurrenceSuccess({
        operationId,
        taskId: input.taskId,
        path,
        occurrenceDate,
        action,
        record: after,
        alreadySatisfied: false,
        evidence,
      });
      await journalRecord(operationId, "resolve-occurrence", STATE.SUCCESS, {
        recordId: input.taskId,
        targetPath: path,
        result: success,
      });
      emit({
        type: "occurrence-resolved",
        recordId: input.taskId,
        path,
        occurrenceDate,
        action,
        parentStatus: String(after.status || ""),
      });
      return success;
    });
  }

  /**
   * Resolve the C2 persistent UUID for a TaskNotes event record. The pinned
   * native TaskInfo `.id` is the file path, so the immutable UUID is read
   * from the referenced file's frontmatter and checked for unique user-record
   * identity. A missing, ambiguous, or duplicate identity is reported instead
   * of storing a path as the outcome task ID.
   * @param {Record<string, any> | null} payload
   * @param {Record<string, any> | null} record
   * @returns {Promise<{ ok: boolean, taskId?: string, path?: string, id?: string, paths?: string[], reason?: string }>}
   */
  async function resolveEventRecordId(payload, record) {
    const eventPath = String(
      (payload && payload.taskPath) || (record && record.path) || ""
    );
    if (!eventPath) return { ok: false, reason: "no-record-path" };
    const frontmatter = await deps.vault.getFrontmatter(eventPath);
    if (!frontmatter || !frontmatter.id) {
      return { ok: false, reason: "missing-identity", path: eventPath };
    }
    const id = String(frontmatter.id);
    const located = await deps.plugins.tasknotes.findPathById(id);
    if (located.state === "conflict") {
      return {
        ok: false,
        reason: "duplicate-identity",
        id,
        path: eventPath,
        paths: located.paths || [],
      };
    }
    if (located.state === "missing") {
      return { ok: false, reason: "missing-identity", id, path: eventPath };
    }
    return { ok: true, taskId: id, path: eventPath };
  }

  /**
   * Observe a TaskNotes task event (contract C4). The pinned runtime's event
   * `timestamp` is `buildEventPayloadBase` normalization time, not the action
   * time, so native transitions are recorded observed-only: performed_at
   * stays null and observation time is preserved separately. The event's
   * TaskInfo `.id` is the path; only the frontmatter UUID is stored.
   * @param {string} eventName
   * @param {Record<string, any>} payload
   */
  async function observeRecurringEvent(eventName, payload) {
    if (!deps.outcomes) {
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        error: { code: "outcomes-unavailable", message: "Outcome evidence is unavailable." },
      });
    }
    const after =
      payload && payload.after
        ? payload.after
        : payload && payload.task
          ? payload.task
          : null;
    const before = (payload && payload.before) || null;
    const record = after || before;
    if (!record) {
      return result(STATE.SUCCESS, { observed: false, reason: "no-record" });
    }
    const identity = await resolveEventRecordId(payload, record);
    if (!identity.ok) {
      return result(STATE.SUCCESS, {
        observed: false,
        reason: identity.reason,
        path: identity.path || null,
        id: identity.id || null,
        paths: identity.paths || null,
      });
    }
    const taskId = /** @type {string} */ (identity.taskId);
    // Correlation binds a native event to the shared command that caused it
    // (pinned TaskNotesMutationContext). It never supplies performed_at: the
    // event timestamp is delivery time and stays observed-only until the
    // confirmed command supplies its time.
    const correlation = payload
      ? payload.correlationId ||
        (payload.context && payload.context.correlationId) ||
        null
      : null;
    const observed = await deps.outcomes.observe(taskId, after || before, {
      before,
      source: "native-event",
      operationId: correlation ? String(correlation) : null,
      performedAt: null,
      observedAt: deps.clock.timestamp(),
    });
    if (observed.added.length > 0) {
      emit({
        type: "outcome-observed",
        recordId: taskId,
        event: eventName,
        added: observed.added.length,
      });
    }
    return result(STATE.SUCCESS, { observed: true, added: observed.added });
  }

  /**
   * Subscribe to TaskNotes outcome events through the runtime adapter. Returns
   * a disposer, or null when the adapter cannot observe events.
   */
  function startOutcomeObservation() {
    const subscribe = deps.plugins.tasknotes.subscribeRecurringOutcomes;
    if (typeof subscribe !== "function") return null;
    return subscribe((eventName, payload) => {
      // The returned promise lets a test/emitting adapter await event
      // observation; the real Obsidian event API ignores it.
      return observeRecurringEvent(eventName, payload).catch((error) => {
        // A failed evidence write is surfaced, not swallowed; the next
        // reconciliation read replays the transition without a performed time.
        if (typeof deps.notify === "function") {
          deps.notify(
            "Outcome evidence write failed: " +
              (error && error.message ? error.message : String(error))
          );
        }
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          error: {
            code: "evidence-persistence-failed",
            message: error && error.message ? String(error.message) : String(error),
          },
        });
      });
    });
  }

  /**
   * Startup/rollover reconciliation (C4): record outcomes that changed while
   * no event was observed, and first-sight pre-existing outcomes, without
   * inventing an action time.
   */
  async function syncOutcomes() {
    if (!deps.outcomes) {
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        error: { code: "outcomes-unavailable", message: "Outcome evidence is unavailable." },
      });
    }
    const identity = await userRecordIdentityMap();
    const files = await deps.vault.listFiles(paths.taskFolder);
    let observed = 0;
    let recorded = 0;
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "task" || !frontmatter.id) continue;
      const id = String(frontmatter.id);
      const pathsForId = identity.get(id) || [];
      if (pathsForId.length > 1) continue;
      const readiness = await inspectInitialized(path, { kind: "task", id });
      if (!readiness.ok) continue;
      const observedResult = await deps.outcomes.observe(
        id,
        readiness.frontmatter || frontmatter,
        { source: "native-observation", observedAt: deps.clock.timestamp() }
      );
      observed += 1;
      recorded += observedResult.added.length;
    }
    return result(STATE.SUCCESS, { observed, recorded });
  }

  /**
   * Durable outcome evidence for completion-week queries (C4/C8). 13 consumes
   * this instead of depending on daily snapshots.
   * @param {{ taskId?: string, action?: string, source?: string, since?: string }} [filter]
   */
  function outcomeEvidence(filter) {
    if (!deps.outcomes) return Promise.resolve([]);
    return deps.outcomes.list(filter || {});
  }

  /** @param {string} taskId */
  function outcomeState(taskId) {
    if (!deps.outcomes) return Promise.resolve(null);
    return deps.outcomes.get(taskId);
  }

  /**
   * @param {string} path
   * @param {Record<string, unknown>} frontmatter
   */
  function normalizeTaskRow(path, frontmatter) {
    const projectEntries = taskSelectors.normalizeLinkEntries(frontmatter.projects);
    const contactEntries = taskSelectors.normalizeLinkEntries(frontmatter.contacts);
    const clientEntries = taskSelectors.normalizeLinkEntries(frontmatter.client);
    return {
      id: frontmatter.id || null,
      path,
      title: frontmatter.title || null,
      status: frontmatter.status || null,
      scheduled: asDay(frontmatter.scheduled, deps.clock),
      due: asDay(frontmatter.due, deps.clock),
      projects: projectEntries.links,
      malformedProjectLinks: projectEntries.malformed,
      contacts: contactEntries.links,
      malformedContactLinks: contactEntries.malformed,
      area: frontmatter.area ? String(frontmatter.area) : null,
      client: frontmatter.client != null && frontmatter.client !== "" ? String(frontmatter.client) : null,
      meeting:
        frontmatter.meeting != null && frontmatter.meeting !== ""
          ? String(frontmatter.meeting)
          : null,
      malformedClientLinks: clientEntries.malformed,
      recurring: isRecurring(frontmatter),
      occurrence: recurrence.occurrenceIdentity(frontmatter, deps.clock),
      outcomeInstances: recurrence.outcomeInstances(frontmatter),
      terminal: schemas.isTerminalStatus(String(frontmatter.status || "")),
    };
  }

  /**
   * Copy one observed task row into the daily-history shape (C4). Display
   * values are copied, never recomputed from current state at read time. For
   * a recurring occurrence the scheduled day is the occurrence date itself,
   * so the parent advancing to its next occurrence never rewrites which
   * occurrence was observed that day. The outcome is read from the task's own
   * native complete/skip instance evidence (ticket 03 authority); the
   * recorder never rewrites it.
   * @param {Record<string, any>} row normalized task row
   * @param {string | null} [occurrenceDate] stored occurrence identity to keep
   * @returns {Record<string, any>}
   */
  function historyRow(row, occurrenceDate) {
    const source = row || {};
    const occurrence =
      source.occurrence && typeof source.occurrence === "object" ? source.occurrence : null;
    const occurrenceDay =
      occurrenceDate ||
      (source.recurring && occurrence && occurrence.date ? String(occurrence.date) : null);
    const instances = source.outcomeInstances || {
      complete: [],
      skipped: [],
      undated: { complete: [], skipped: [] },
    };
    let outcome = null;
    if (occurrenceDay) {
      outcome = {
        complete: (instances.complete || []).includes(occurrenceDay),
        skipped: (instances.skipped || []).includes(occurrenceDay),
      };
    } else if (String(source.status || "") === "completed") {
      outcome = { complete: true, skipped: false };
    } else if (String(source.status || "") === "cancelled") {
      outcome = { complete: false, skipped: false };
    }
    return {
      taskId: source.id ? String(source.id) : null,
      occurrenceDate: occurrenceDay,
      recurring: !!source.recurring,
      title: source.title == null ? "" : String(source.title),
      status: source.status == null ? null : String(source.status),
      scheduled: occurrenceDay || (source.scheduled ? String(source.scheduled) : null),
      due: source.due ? String(source.due) : null,
      projects: Array.isArray(source.projects) ? source.projects.map(String) : [],
      area: source.area ? String(source.area) : null,
      client: source.client ? String(source.client) : null,
      outcome,
    };
  }

  /**
   * Recurrence detection for selection: a recurring parent stays out of Next
   * Actions (contract C5). Ticket 03 owns recurrence operations and editing.
   * @param {Record<string, unknown>} frontmatter
   */
  function isRecurring(frontmatter) {
    const value = frontmatter ? frontmatter.recurrence : null;
    if (value == null) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "string") return value.trim() !== "";
    if (typeof value === "object") return Object.keys(value).length > 0;
    return Boolean(value);
  }

  /**
   * @param {"overdue" | "today" | "created-today" | "journal-day" | "note-inbox" | "weekly-periods" | "context-options" | "record" | "record-tasks" | "record-projects" | "record-contacts" | "record-notes" | "record-meetings" | "meetings-day" | "meeting" | "resources" | "record-resources" | "projects" | "project-portfolio" | "clients" | "contacts" | "project-alerts" | "review-reflect" | "next-actions" | "inbox" | "upcoming" | "waiting" | "someday" | "all" | "archived"} view
   * @param {{ day?: string, weekStart?: string, containerPath?: string | null, filters?: Record<string, unknown>, archived?: unknown, sourcePath?: string | null, unscoped?: boolean, includeArchived?: boolean, includeTerminal?: boolean, sortKey?: string, sortDirection?: string, type?: string | null, topic?: string | null }} [options]
   */
  async function query(view, options = {}) {
    if (view === "created-today") {
      return createdTodayQuery(options.day || deps.clock.day(), options.containerPath || null);
    }
    if (view === "journal-day") {
      return noteFlow.journalDay(options.day || deps.clock.day(), options.containerPath || null);
    }
    if (view === "note-inbox") {
      return noteFlow.noteInbox(options.containerPath || null);
    }
    if (view === "weekly-periods") {
      return weeklyPeriodsQuery(options.day || deps.clock.day());
    }
    if (view === "context-options") {
      return projectFlow.contextOptions({
        sourcePath: options.sourcePath || null,
        unscoped: options.unscoped === true,
      });
    }
    if (view === "record") {
      return projectFlow.recordState(options.containerPath || "");
    }
    if (view === "record-tasks") {
      return projectFlow.recordTasks({
        containerPath: options.containerPath || "",
        includeTerminal: options.includeTerminal === true,
      });
    }
    if (view === "record-projects") {
      return projectFlow.recordProjects({ containerPath: options.containerPath || "" });
    }
    if (view === "record-contacts") {
      return projectFlow.recordContacts({ containerPath: options.containerPath || "" });
    }
    if (view === "record-notes") {
      return projectFlow.recordNotes({ containerPath: options.containerPath || "" });
    }
    if (view === "record-meetings") {
      return meetingFlow.meetingsForRecord({ containerPath: options.containerPath || "" });
    }
    if (view === "meetings-day") {
      return meetingFlow.meetingsDay(options.day || deps.clock.day());
    }
    if (view === "meeting") {
      return meetingFlow.meetingState(options.containerPath || "");
    }
    if (view === "resources") {
      return resourceFlow.collection({
        type: options.type == null ? null : String(options.type),
        topic: options.topic == null ? null : String(options.topic),
      });
    }
    if (view === "record-resources") {
      return resourceFlow.recordResources({ containerPath: options.containerPath || "" });
    }
    if (view === "projects") {
      return projectFlow.projectRows({
        includeArchived: options.includeArchived === true,
        day: options.day || deps.clock.day(),
      });
    }
    if (view === portfolio.PORTFOLIO_VIEW) {
      return portfolioQuery({
        containerPath: options.containerPath || null,
        sortKey: options.sortKey ? String(options.sortKey) : "title",
        sortDirection: options.sortDirection === "desc" ? "desc" : "asc",
      });
    }
    if (view === "clients" || view === "contacts") {
      const type = view === "clients" ? "client" : "contact";
      const loaded = await projectFlow.loadRecordRows(/** @type {any} */ (type));
      const rows = options.includeArchived
        ? loaded.rows
        : loaded.rows.filter((row) => !row.archived);
      return result(STATE.SUCCESS, {
        view,
        rows,
        integrity: { errors: loaded.errors },
      });
    }
    if (view === "project-alerts") {
      return projectAlertsQuery(options.day || deps.clock.day());
    }
    // Ticket 13 C8: the selected week's completed-work evidence, grouped by the
    // actual completion week (performed_at) with observed-only and
    // date-unavailable outcomes kept separate and skip distinct from complete.
    if (view === "review-reflect") {
      const weekStart = dates.weekStart(
        options.weekStart ? String(options.weekStart) : options.day || deps.clock.day()
      );
      const loaded = await loadTaskRows();
      const evidence = await outcomeEvidence({});
      const groups = weeklyReviewModule.reflectGroups({
        weekStart,
        tasks: loaded.rows,
        evidence,
        dayOf: clockDayOf(deps.clock),
      });
      return result(STATE.SUCCESS, {
        view,
        weekStart,
        confirmed: groups.confirmed,
        observed: groups.observed,
        dateUnavailable: groups.dateUnavailable,
        outsideWeek: groups.outsideWeek,
        skipped: groups.skipped,
        integrity: { errors: loaded.errors },
      });
    }
    const day = options.day || deps.clock.day();
    if (view !== "overdue" && view !== "today") {
      if (!taskSelectors.isGlobalView(view)) {
        return result(STATE.VALIDATION_ERROR, {
          errors: [{ field: "view", message: "Unknown view: " + String(view) }],
        });
      }
      const loaded = await loadTaskRows();
      const filters = taskSelectors.normalizeFilters(options.filters);
      const resolvedIds = await resolveFilterIds(filters);
      const selected = taskSelectors.selectTaskView(view, {
        rows: loaded.rows,
        day,
        archived: options.archived,
      });
      const rows = taskSelectors.applyFilters(selected, filters, resolvedIds);
      /** @type {Record<string, unknown>} */
      const response = {
        state: STATE.SUCCESS,
        view,
        day,
        rows,
        filters,
        activeFilters: taskSelectors.describeFilters(filters),
        integrity: { errors: loaded.errors },
      };
      if (view === "archived") {
        response.archived = taskSelectors.normalizeArchived(options.archived);
      }
      return response;
    }
    const loaded = await loadTaskRows();
    const filters = taskSelectors.normalizeFilters(options.filters);
    const resolvedIds = await resolveFilterIds(filters);
    const overdue = loaded.rows.filter((row) => qualifiesOverdue(row, day));
    const today = loaded.rows.filter((row) => qualifiesToday(row, day));
    const selected = view === "overdue" ? overdue : today;
    const rows = taskSelectors
      .applyFilters(/** @type {any} */ (selected), filters, resolvedIds)
      .map((row) => decorateRow(/** @type {any} */ (row), day));
    // Within dated groups: earliest attention date, then title, then ID.
    rows.sort(
      (a, b) =>
        String(a.attentionDate || "").localeCompare(String(b.attentionDate || "")) ||
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id || "").localeCompare(String(b.id || ""))
    );
    return {
      state: STATE.SUCCESS,
      view,
      day,
      rows,
      filters,
      activeFilters: taskSelectors.describeFilters(filters),
      integrity: { errors: loaded.errors },
    };
  }

  /**
   * Projects portfolio query: one shared record set for the Cards, Table, and
   * Board layouts, with the page's Area/Client filters applied by resolved
   * record identity (C2/C6). The selected layout is remembered in the page
   * marker; context filters are in-memory and reset on a native open (C5).
   * @param {{ containerPath?: string | null, sortKey?: string, sortDirection?: string }} [options]
   */
  async function portfolioQuery(options = {}) {
    const pagePath = options.containerPath
      ? String(options.containerPath)
      : portfolio.PORTFOLIO_PAGE;
    const sortKey = options.sortKey ? String(options.sortKey) : "title";
    const sortDirection = options.sortDirection === "desc" ? "desc" : "asc";
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: {
          code: "missing-page",
          message: "Projects dashboard page not found: " + pagePath,
        },
      });
    }
    const layout = portfolio.readPortfolioLayout(await deps.vault.read(pagePath));
    const stored = portfolioFilters.get(pagePath) || {
      filters: { areas: [], clients: [] },
      resolvedIds: { areas: [], clients: [] },
    };
    const projects = await projectFlow.projectRows({ day: deps.clock.day() });
    const filtered = portfolio.filterProjects(projects.rows, stored.filters, stored.resolvedIds);
    const rows = portfolio.sortProjects(filtered, sortKey, sortDirection);
    const board = portfolio.groupBoard(rows);
    const context = await projectFlow.contextOptions();
    const areas = context.state === STATE.SUCCESS ? context.areas || [] : [];
    const clients = context.state === STATE.SUCCESS ? context.clients || [] : [];
    /** @type {Record<string, string>} */
    const titleByLink = {};
    for (const entry of areas.concat(clients)) {
      const key = taskSelectors.normalizeLink(entry.link);
      if (key) titleByLink[key] = entry.title ? String(entry.title) : key;
    }
    // Task-level relationship findings are surfaced in full, including child
    // tasks excluded from the normalized rows by a duplicate or missing id:
    // they must never read as an empty project.
    /** @type {Array<Record<string, unknown>>} */
    const projectErrors =
      projects.integrity && Array.isArray(projects.integrity.errors)
        ? projects.integrity.errors
        : [];
    const taskErrors = Array.isArray(projects.taskIntegrity) ? projects.taskIntegrity : [];
    return result(STATE.SUCCESS, {
      view: portfolio.PORTFOLIO_VIEW,
      pagePath,
      day: projects.day || deps.clock.day(),
      layout: layout.view,
      layoutFound: layout.found,
      sortKey,
      sortDirection,
      layouts: portfolio.PORTFOLIO_LAYOUTS,
      tableColumns: portfolio.TABLE_COLUMNS,
      boardColumns: portfolio.BOARD_COLUMNS,
      terminalStatuses: portfolio.TERMINAL_STATUSES,
      openStatusOrder: portfolio.OPEN_STATUS_ORDER,
      scheduleWindow: projects.scheduleWindow || portfolio.scheduleWindow(deps.clock.day()),
      statuses: projectsModule.PROJECT_STATUSES,
      rows,
      working: board.working,
      terminal: board.terminal,
      columns: board.columns,
      filters: stored.filters,
      activeFilters: portfolio.describePortfolioFilters(stored.filters, titleByLink),
      filterOptions: {
        areas: areas.map((row) => ({ id: row.id, title: row.title, link: row.link })),
        clients: clients.map((row) => ({ id: row.id, title: row.title, link: row.link })),
      },
      integrity: { errors: projectErrors.concat(taskErrors) },
    });
  }

  /**
   * Apply (or reset) the Projects portfolio's Area/Client filters. Values must
   * resolve to real, working Area/Client records; the filter alters only the
   * portfolio query result, never shared task membership (C5).
   * @param {string} pagePath
   * @param {Record<string, unknown>} filters
   */
  async function setPortfolioFilters(pagePath, filters) {
    return deps.serializer.run("portfolio-filters:" + pagePath, async () => {
      if (!(await deps.vault.exists(pagePath))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Projects dashboard page not found: " + pagePath },
        });
      }
      const normalized = portfolio.normalizePortfolioFilters(filters);
      /** @type {Array<{ field: string, message: string }>} */
      const errors = [];
      /** @type {Record<string, string[]>} */
      const resolvedIds = { areas: [], clients: [] };
      const checks = [
        ["areas", "area"],
        ["clients", "client"],
      ];
      for (const [kind, expectType] of checks) {
        for (const value of normalized[kind] || []) {
          const located = await resolveRecordLink(value, pagePath, /** @type {any} */ (expectType));
          if (located.state !== "found" || !located.record) {
            errors.push({ field: kind, message: "Unknown filter record: " + value });
            continue;
          }
          if (located.path && archive.isArchivedPath(located.path)) {
            errors.push({
              field: kind,
              message: "Archived records cannot filter working views: " + value,
            });
            continue;
          }
          resolvedIds[kind].push(String(located.record.id));
        }
      }
      if (errors.length > 0) {
        return result(STATE.VALIDATION_ERROR, { pagePath, filters: normalized, errors });
      }
      if (!portfolio.hasPortfolioFilters(normalized)) portfolioFilters.delete(pagePath);
      else portfolioFilters.set(pagePath, { filters: normalized, resolvedIds });
      return result(STATE.SUCCESS, {
        pagePath,
        filters: normalized,
        activeFilters: portfolio.describePortfolioFilters(normalized),
      });
    });
  }

  /**
   * Read the remembered Projects layout from the page marker. A page missing
   * the recognized marker is reported, never regenerated (C7).
   * @param {string} pagePath
   */
  async function portfolioLayoutState(pagePath) {
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Projects dashboard page not found: " + pagePath },
      });
    }
    const layout = portfolio.readPortfolioLayout(await deps.vault.read(pagePath));
    return result(STATE.SUCCESS, {
      pagePath,
      layout: layout.view,
      found: layout.found,
      layouts: portfolio.PORTFOLIO_LAYOUTS,
    });
  }

  /**
   * Remember the selected Projects layout by replacing only the recognized
   * marker line. An unrecognized structure is a conflict, not permission to
   * regenerate the page, and the write is a no-op when already current.
   * @param {string} pagePath
   * @param {string} layout
   */
  async function setPortfolioLayout(pagePath, layout) {
    if (!portfolio.isPortfolioLayout(layout)) {
      return result(STATE.VALIDATION_ERROR, {
        errors: [{ field: "layout", message: "Unknown portfolio layout: " + String(layout) }],
      });
    }
    return deps.serializer.run("portfolio-layout:" + pagePath, async () => {
      if (!(await deps.vault.exists(pagePath))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Projects dashboard page not found: " + pagePath },
        });
      }
      const content = await deps.vault.read(pagePath);
      const written = portfolio.writePortfolioLayout(content, String(layout));
      if (!written.ok) {
        return result(STATE.CONFLICT, {
          pagePath,
          error: {
            code: written.reason || "unrecognized-projects-structure",
            message: "The Projects page does not carry its recognized layout marker.",
          },
        });
      }
      if (written.changed) await deps.vault.write(pagePath, written.content);
      return result(STATE.SUCCESS, { pagePath, layout: String(layout), changed: written.changed });
    });
  }

  /**
   * Dated alerts for unfinished tasks whose known project is not Active. The
   * native dated views keep their membership; this returns the same dated rows
   * decorated with the project's actual status so a paused or uncommitted
   * project cannot hide a scheduled date or deadline (contract C5).
   * @param {string} day
   */
  async function projectAlertsQuery(day) {
    const loaded = await loadTaskRows();
    const rows = loaded.rows
      .filter((row) => qualifiesOverdue(row, day) || qualifiesToday(row, day))
      .filter((row) => row.projectStatus === "inactive")
      .map((row) => decorateRow(row, day))
      .map((row) =>
        Object.assign({}, row, {
          projectStatusLabel: projectsModule.projectStatusLabel(row.projectStatusValue),
        })
      );
    rows.sort(
      (a, b) =>
        String(a.attentionDate || "").localeCompare(String(b.attentionDate || "")) ||
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id || "").localeCompare(String(b.id || ""))
    );
    return {
      state: STATE.SUCCESS,
      view: "project-alerts",
      day,
      rows,
      integrity: { errors: loaded.errors },
    };
  }

  /**
   * Created Today: initialized user records whose stored creation day matches,
   * regardless of later moves. Excludes the containing daily note itself and
   * system/tracker assets.
   * @param {string} day
   * @param {string | null} containerPath
   */
  async function createdTodayQuery(day, containerPath) {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<{ id: string, path: string, type: string, title: unknown, dateCreated: string }>} */
    const candidates = [];
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (containerPath && path === containerPath) continue;
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || !frontmatter.id) continue;
      if (asDay(frontmatter.created_day, deps.clock) !== day) continue;
      const type = String(frontmatter.type || "");
      if (SYSTEM_TYPES.has(type)) continue;
      const readiness = await inspectInitialized(path, {
        kind: type,
        id: String(frontmatter.id),
      });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Record is not initialized: " + readiness.reason,
        });
        continue;
      }
      candidates.push({
        id: String(frontmatter.id),
        path,
        type,
        title: frontmatter.title || null,
        dateCreated: String(frontmatter.dateCreated || ""),
      });
    }
    /** @type {Map<string, string[]>} */
    const byId = new Map();
    for (const candidate of candidates) {
      const existing = byId.get(candidate.id) || [];
      existing.push(candidate.path);
      byId.set(candidate.id, existing);
    }
    const rows = candidates.filter((candidate) => {
      const pathsForId = byId.get(candidate.id) || [];
      if (pathsForId.length > 1) {
        if (!errors.some((error) => error.code === "duplicate-id" && error.id === candidate.id)) {
          errors.push({
            code: "duplicate-id",
            id: candidate.id,
            paths: pathsForId,
            message: "More than one record has id " + candidate.id,
          });
        }
        return false;
      }
      return true;
    });
    rows.sort(
      (a, b) =>
        String(a.dateCreated).localeCompare(String(b.dateCreated)) ||
        String(a.path).localeCompare(String(b.path))
    );
    return {
      state: STATE.SUCCESS,
      view: "created-today",
      day,
      rows,
      integrity: { errors },
    };
  }

  /**
   * Existing weekly records plus the current week identity for the weekly
   * selector (C3). Only initialized Sunday-named records are listed; malformed
   * or non-Sunday files are reported as integrity errors instead.
   * @param {string} day reference day for the current week
   */
  async function weeklyPeriodsQuery(day) {
    const currentWeekStart = dates.weekStart(day);
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<{ id: string, path: string, week_start: string, title: unknown, dateCreated: string }>} */
    const rows = [];
    // Identity resolution spans every user record, not only files inside the
    // weekly folder: a copied or malformed second file is an integrity error.
    const identity = await userRecordIdentityMap();
    const files = await deps.vault.listFiles(weeklyFolder);
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const name = path.slice(path.lastIndexOf("/") + 1, -3);
      if (!dates.parseDay(name)) {
        errors.push({
          code: "unexpected-weekly-file",
          path,
          message: "Weekly notes are named by their Sunday date: " + name,
        });
        continue;
      }
      if (dates.weekStart(name) !== name) {
        errors.push({ code: "not-week-start", path, message: name + " is not a Sunday." });
        continue;
      }
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "weekly" || !frontmatter.id) {
        errors.push({
          code: "missing-id",
          path,
          message: "Weekly record is missing its identity.",
        });
        continue;
      }
      const id = String(frontmatter.id);
      const pathsForId = identity.get(id) || [path];
      if (pathsForId.length > 1) {
        errors.push({
          code: "duplicate-record-identity",
          id,
          paths: pathsForId,
          message: "More than one record carries the id " + id + ": " + pathsForId.join(", "),
        });
        continue;
      }
      const readiness = await inspectInitialized(path, {
        kind: "weekly",
        id,
        weekStart: name,
      });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Weekly record is not initialized: " + readiness.reason,
        });
        continue;
      }
      rows.push({
        id,
        path,
        week_start: name,
        title: frontmatter.title || null,
        dateCreated: String(frontmatter.dateCreated || ""),
      });
    }
    rows.sort((a, b) => String(b.week_start).localeCompare(String(a.week_start)));
    return {
      state: STATE.SUCCESS,
      view: "weekly-periods",
      day,
      week_start: currentWeekStart,
      rows,
      integrity: { errors },
    };
  }

  /** @returns {Promise<{ rows: Array<ReturnType<typeof normalizeTaskRow>>, errors: Array<Record<string, unknown>> }>} */
  async function loadTaskRows() {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<{ id: string, row: ReturnType<typeof normalizeTaskRow> }>} */
    const entries = [];
    // Identity is vault-wide: a duplicate UUID in any user record (any folder,
    // any type, initialized or not) makes the task identity ambiguous before
    // readiness or membership filtering (contract C2).
    const identity = await userRecordIdentityMap();
    const files = await deps.vault.listFiles(paths.taskFolder);
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "task") continue;
      if (!frontmatter.id) {
        errors.push({ code: "missing-id", path, message: "Task record has no id." });
        continue;
      }
      const id = String(frontmatter.id);
      const identityPaths = identity.get(id) || [];
      if (identityPaths.length > 1) {
        if (!errors.some((error) => error.code === "duplicate-id" && error.id === id)) {
          errors.push({
            code: "duplicate-id",
            id,
            paths: identityPaths.slice().sort(),
            message: "More than one user record has id " + id,
          });
        }
        continue;
      }
      const readiness = await inspectInitialized(path, {
        kind: "task",
        id,
      });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Task record is not initialized: " + readiness.reason,
        });
        continue;
      }
      entries.push({ id, row: normalizeTaskRow(path, frontmatter) });
    }
    /** @type {Map<string, string[]>} */
    const byId = new Map();
    for (const entry of entries) {
      const existing = byId.get(entry.id) || [];
      existing.push(entry.row.path);
      byId.set(entry.id, existing);
    }
    const rows = [];
    for (const entry of entries) {
      const pathsForId = byId.get(entry.id) || [];
      if (pathsForId.length > 1) {
        if (!errors.some((error) => error.code === "duplicate-id" && error.id === entry.id)) {
          errors.push({
            code: "duplicate-id",
            id: entry.id,
            paths: pathsForId,
            message: "More than one task record has id " + entry.id,
          });
        }
        continue;
      }
      rows.push(entry.row);
    }
    // A standalone client task implies the Clients area (C6): resolve the one
    // working Clients area record only when a task actually needs it.
    let clientsArea = { state: "missing" };
    if (
      rows.some(
        (row) => !taskSelectors.declaresProject(row) && row.client && !row.area
      )
    ) {
      clientsArea = await projectFlow.findClientsArea();
    }
    await annotateTaskProjectState(rows, errors, identity, clientsArea);
    return { rows, errors };
  }

  /**
   * Resolve each task's project links against the vault and keep the result on
   * the row, together with the effective area/client classification (standalone
   * value or the value inherited through the resolved project, contract C6).
   * Malformed, missing, ambiguous, invalid, or duplicate-identity targets fail
   * closed: the task stays visible in dated alerts/All Tasks but never enters
   * Next Actions as if it were standalone (contract C2).
   * @param {Array<Record<string, any>>} rows
   * @param {Array<Record<string, unknown>>} errors
   * @param {Map<string, string[]>} identity vault-wide user-record id index
   * @param {{ state: string, row?: Record<string, any> }} clientsArea resolved Clients area (C6)
   */
  async function annotateTaskProjectState(rows, errors, identity, clientsArea) {
    /** @type {Map<string, { state: string, id?: string, status?: string, reason?: string, detail?: string | null, paths?: string[], area?: string | null, client?: string | null, path?: string }>} */
    const resolved = new Map();
    /** @type {Map<string, any>} */
    const linkIdCache = new Map();

    /**
     * Resolve an area link to a record id. Missing/ambiguous/invalid identity
     * resolves to null for the effective classification (06 semantics).
     * @param {string} link
     * @param {string} sourcePath
     * @returns {Promise<string | null>}
     */
    async function linkedRecordId(link, sourcePath) {
      const normalized = taskSelectors.normalizeLink(link);
      if (!normalized) return null;
      const key = "area\u0000" + normalized;
      if (linkIdCache.has(key)) return /** @type {string | null} */ (linkIdCache.get(key));
      const located = /** @type {any} */ (
        typeof deps.vault.resolveLink === "function"
          ? await deps.vault.resolveLink(normalized, sourcePath)
          : { state: "missing" }
      );
      let id = null;
      if (located.state === "found" && located.path) {
        const frontmatter = await deps.vault.getFrontmatter(located.path);
        if (frontmatter && frontmatter.type === "area" && frontmatter.id) {
          const paths = identity.get(String(frontmatter.id)) || [];
          if (paths.length <= 1) id = String(frontmatter.id);
        }
      }
      linkIdCache.set(key, id);
      return id;
    }

    /**
     * Strict client relationship resolution (corrected 07 rule): a supplied
     * client link must resolve to exactly one initialized client record. Any
     * other outcome is an integrity error, never an empty relationship.
     * @param {string | null} link
     * @param {string} sourcePath
     * @param {string} ownerPath task path the relationship belongs to
     * @returns {Promise<{ id: string | null, error: Record<string, unknown> | null }>}
     */
    async function linkedClientId(link, sourcePath, ownerPath) {
      if (link == null || link === "") return { id: null, error: null };
      const normalized = taskSelectors.normalizeLink(link);
      if (!normalized) {
        return {
          id: null,
          error: {
            code: "malformed-client-link",
            path: ownerPath,
            entries: [String(link)],
            message: "Task client link is malformed.",
          },
        };
      }
      const key = "client\u0000" + normalized;
      if (linkIdCache.has(key)) return linkIdCache.get(key);
      const located = /** @type {any} */ (
        typeof deps.vault.resolveLink === "function"
          ? await deps.vault.resolveLink(normalized, sourcePath)
          : { state: "missing" }
      );
      /** @type {{ id: string | null, error: Record<string, unknown> | null }} */
      let outcome;
      if (located.state === "ambiguous") {
        const candidates = Array.isArray(located.candidates)
          ? located.candidates.map((candidate) => String(candidate)).sort()
          : [];
        outcome = {
          id: null,
          error: {
            code: "ambiguous-client-link",
            path: ownerPath,
            link: normalized,
            paths: [ownerPath].concat(candidates),
            message: "Task client link matches more than one record: " + normalized,
          },
        };
      } else if (located.state !== "found" || !located.path) {
        outcome = {
          id: null,
          error: {
            code: "unresolved-client",
            path: ownerPath,
            link: normalized,
            message: "Task client link is unresolved: " + normalized,
          },
        };
      } else {
        const frontmatter = await deps.vault.getFrontmatter(located.path);
        if (!frontmatter || frontmatter.type !== "client" || !frontmatter.id) {
          outcome = {
            id: null,
            error: {
              code: "invalid-client-record",
              path: ownerPath,
              link: normalized,
              recordPath: located.path,
              message: "Task client link is not a client record: " + normalized,
            },
          };
        } else {
          const id = String(frontmatter.id);
          const paths = identity.get(id) || [];
          if (paths.length > 1) {
            outcome = {
              id: null,
              error: {
                code: "duplicate-client-id",
                path: ownerPath,
                link: normalized,
                id,
                paths: [ownerPath].concat(paths.slice().sort()),
                message: "Client id " + id + " is carried by more than one record.",
              },
            };
          } else {
            const readiness = await inspectInitialized(located.path, { kind: "client", id });
            if (!readiness.ok) {
              outcome = {
                id: null,
                error: {
                  code: "uninitialized-client",
                  path: ownerPath,
                  recordPath: located.path,
                  reason: readiness.reason,
                  message:
                    "Task client relationship is not initialized: " + readiness.reason,
                },
              };
            } else {
              outcome = { id, error: null };
            }
          }
        }
      }
      linkIdCache.set(key, outcome);
      return outcome;
    }

    /**
     * Resolve a contact link to a contact record id for contact-page task
     * lists. Involved-people links report integrity findings but never assign
     * task ownership.
     * @param {string} link
     * @param {string} sourcePath
     * @param {string} ownerPath
     * @returns {Promise<{ id: string | null, error: Record<string, unknown> | null }>}
     */
    async function linkedContactId(link, sourcePath, ownerPath) {
      const normalized = taskSelectors.normalizeLink(link);
      if (!normalized) {
        return {
          id: null,
          error: {
            code: "malformed-contact-link",
            path: ownerPath,
            entries: [String(link)],
            message: "Task contact link is malformed.",
          },
        };
      }
      const key = "contact\u0000" + normalized;
      if (linkIdCache.has(key)) return linkIdCache.get(key);
      const located = /** @type {any} */ (
        typeof deps.vault.resolveLink === "function"
          ? await deps.vault.resolveLink(normalized, sourcePath)
          : { state: "missing" }
      );
      /** @type {{ id: string | null, error: Record<string, unknown> | null }} */
      let outcome;
      if (located.state === "ambiguous") {
        const candidates = Array.isArray(located.candidates)
          ? located.candidates.map((candidate) => String(candidate)).sort()
          : [];
        outcome = {
          id: null,
          error: {
            code: "ambiguous-contact-link",
            path: ownerPath,
            link: normalized,
            paths: [ownerPath].concat(candidates),
            message: "Task contact link matches more than one record: " + normalized,
          },
        };
      } else if (located.state !== "found" || !located.path) {
        outcome = {
          id: null,
          error: {
            code: "unresolved-contact",
            path: ownerPath,
            link: normalized,
            message: "Task contact link is unresolved: " + normalized,
          },
        };
      } else {
        const frontmatter = await deps.vault.getFrontmatter(located.path);
        if (!frontmatter || frontmatter.type !== "contact" || !frontmatter.id) {
          outcome = {
            id: null,
            error: {
              code: "invalid-contact-record",
              path: ownerPath,
              link: normalized,
              recordPath: located.path,
              message: "Task contact link is not a contact record: " + normalized,
            },
          };
        } else {
          const id = String(frontmatter.id);
          const paths = identity.get(id) || [];
          if (paths.length > 1) {
            outcome = {
              id: null,
              error: {
                code: "duplicate-contact-id",
                path: ownerPath,
                link: normalized,
                id,
                paths: [ownerPath].concat(paths.slice().sort()),
                message: "Contact id " + id + " is carried by more than one record.",
              },
            };
          } else {
            const readiness = await inspectInitialized(located.path, { kind: "contact", id });
            if (!readiness.ok) {
              outcome = {
                id: null,
                error: {
                  code: "uninitialized-contact",
                  path: ownerPath,
                  recordPath: located.path,
                  reason: readiness.reason,
                  message:
                    "Task contact relationship is not initialized: " + readiness.reason,
                },
              };
            } else {
              outcome = { id, error: null };
            }
          }
        }
      }
      linkIdCache.set(key, outcome);
      return outcome;
    }

    /**
     * Resolve a task's optional meeting link to a meeting record id for the
     * meeting page's follow-up list. A missing, ambiguous, wrong-type, or
     * duplicated link is an integrity finding, never an empty relationship.
     * @param {string} link
     * @param {string} sourcePath
     * @param {string} ownerPath
     * @returns {Promise<{ id: string | null, error: Record<string, unknown> | null }>}
     */
    async function linkedMeetingId(link, sourcePath, ownerPath) {
      const normalized = taskSelectors.normalizeLink(link);
      if (!normalized) {
        return {
          id: null,
          error: {
            code: "malformed-meeting-link",
            path: ownerPath,
            entries: [String(link)],
            message: "Task meeting link is malformed.",
          },
        };
      }
      const key = "meeting\u0000" + normalized;
      if (linkIdCache.has(key)) return linkIdCache.get(key);
      const located = /** @type {any} */ (
        typeof deps.vault.resolveLink === "function"
          ? await deps.vault.resolveLink(normalized, sourcePath)
          : { state: "missing" }
      );
      /** @type {{ id: string | null, error: Record<string, unknown> | null }} */
      let outcome;
      if (located.state === "ambiguous") {
        const candidates = Array.isArray(located.candidates)
          ? located.candidates.map((candidate) => String(candidate)).sort()
          : [];
        outcome = {
          id: null,
          error: {
            code: "ambiguous-meeting-link",
            path: ownerPath,
            link: normalized,
            paths: [ownerPath].concat(candidates),
            message: "Task meeting link matches more than one record: " + normalized,
          },
        };
      } else if (located.state !== "found" || !located.path) {
        outcome = {
          id: null,
          error: {
            code: "unresolved-meeting",
            path: ownerPath,
            link: normalized,
            message: "Task meeting link is unresolved: " + normalized,
          },
        };
      } else {
        const frontmatter = await deps.vault.getFrontmatter(located.path);
        if (!frontmatter || frontmatter.type !== "meeting" || !frontmatter.id) {
          outcome = {
            id: null,
            error: {
              code: "invalid-meeting-record",
              path: ownerPath,
              link: normalized,
              recordPath: located.path,
              message: "Task meeting link is not a meeting record: " + normalized,
            },
          };
        } else {
          const id = String(frontmatter.id);
          const paths = identity.get(id) || [];
          if (paths.length > 1) {
            outcome = {
              id: null,
              error: {
                code: "duplicate-meeting-id",
                path: ownerPath,
                link: normalized,
                id,
                paths: [ownerPath].concat(paths.slice().sort()),
                message: "Meeting id " + id + " is carried by more than one record.",
              },
            };
          } else {
            const readiness = await inspectInitialized(located.path, { kind: "meeting", id });
            if (!readiness.ok) {
              outcome = {
                id: null,
                error: {
                  code: "uninitialized-meeting",
                  path: ownerPath,
                  recordPath: located.path,
                  reason: readiness.reason,
                  message: "Task meeting relationship is not initialized: " + readiness.reason,
                },
              };
            } else {
              outcome = { id, error: null };
            }
          }
        }
      }
      linkIdCache.set(key, outcome);
      return outcome;
    }

    for (const row of rows) {
      row.projectId = null;
      row.projectStatus = "none";
      row.projectStatusValue = null;
      row.projectArea = null;
      row.projectClient = null;
      row.projectAreaId = null;
      row.projectClientId = null;
      row.contactIds = [];
      row.meetingId = null;
      row.impliedArea = null;
      row.needsReview = false;
      const malformed = Array.isArray(row.malformedProjectLinks)
        ? row.malformedProjectLinks
        : [];
      const links = Array.isArray(row.projects) ? row.projects : [];
      if (malformed.length > 0) {
        row.projectStatus = "unresolved";
        row.needsReview = true;
        errors.push({
          code: "malformed-project-link",
          path: row.path,
          entries: malformed.slice(),
          message:
            "Task project link is malformed: " +
            malformed.map((entry) => JSON.stringify(entry)).join(", "),
        });
      } else if (links.length > 1) {
        row.projectStatus = "unresolved";
        row.needsReview = true;
        errors.push({
          code: "multiple-project-links",
          path: row.path,
          links: links.slice(),
          message: "Task links more than one project.",
        });
      } else if (links.length === 1) {
        const link = links[0];
        let target = resolved.get(link);
        if (!target) {
          const located =
            typeof deps.vault.resolveLink === "function"
              ? await deps.vault.resolveLink(link, row.path)
              : { state: "missing" };
          const locatedPath =
            located.state === "found" && /** @type {any} */ (located).path
              ? String(/** @type {any} */ (located).path)
              : null;
          if (located.state === "ambiguous") {
            const candidates = Array.isArray(/** @type {any} */ (located).candidates)
              ? /** @type {any} */ (located).candidates
                  .map((candidate) => String(candidate))
                  .sort()
              : [];
            target = { state: "unresolved", reason: "ambiguous-link", paths: candidates };
          } else if (locatedPath) {
            const frontmatter = await deps.vault.getFrontmatter(locatedPath);
            if (!frontmatter || frontmatter.type !== "project" || !frontmatter.id) {
              target = { state: "unresolved", reason: "invalid-project-record" };
            } else {
              const id = String(frontmatter.id);
              // Duplicate identity is a user-record-wide integrity error, not a
              // project-folder scan (contract C2).
              const identityPaths = identity.get(id) || [];
              if (identityPaths.length > 1) {
                target = {
                  state: "unresolved",
                  reason: "duplicate-project-identity",
                  id,
                  paths: identityPaths.slice().sort(),
                };
              } else {
                // Shared readiness stays authoritative for relationships too:
                // a project record missing its marker/metadata cannot make its
                // children eligible or classify them as active (C2/C7).
                const projectReadiness = await inspectInitialized(locatedPath, {
                  kind: "project",
                  id,
                });
                if (!projectReadiness.ok) {
                  target = {
                    state: "unresolved",
                    reason: "uninitialized-project-record",
                    detail: projectReadiness.reason,
                    path: locatedPath,
                  };
                } else {
                  target = {
                    state: "resolved",
                    id,
                    status: String(frontmatter.status || ""),
                    path: locatedPath,
                    area: frontmatter.area ? taskSelectors.normalizeLink(frontmatter.area) : null,
                    client: frontmatter.client
                      ? taskSelectors.normalizeLink(frontmatter.client)
                      : null,
                  };
                }
              }
            }
          } else {
            target = { state: "unresolved", reason: "missing-target" };
          }
          resolved.set(link, target);
        }
        if (target.state !== "resolved") {
          row.projectStatus = "unresolved";
          row.needsReview = true;
          if (target.reason === "ambiguous-link") {
            errors.push({
              code: "ambiguous-project-link",
              path: row.path,
              link,
              paths: [row.path].concat(target.paths || []),
              message: "Task project link matches more than one record: " + link,
            });
          } else if (target.reason === "duplicate-project-identity") {
            errors.push({
              code: "duplicate-project-id",
              path: row.path,
              link,
              id: target.id,
              paths: [row.path].concat(target.paths || []),
              message: "Project id " + target.id + " is carried by more than one record.",
            });
          } else if (target.reason === "uninitialized-project-record") {
            errors.push({
              code: "uninitialized-project",
              path: row.path,
              link,
              recordPath: target.path || null,
              reason: target.detail || null,
              message:
                "Task project link points at an uninitialized project record: " + link,
            });
          } else {
            errors.push({
              code: "unresolved-project",
              path: row.path,
              link,
              reason: target.reason,
              message: "Task project link is unresolved: " + link,
            });
          }
        } else {
          row.projectId = target.id;
          row.projectStatusValue = target.status;
          row.projectStatus = target.status === "active" ? "active" : "inactive";
          row.projectArea = target.area || null;
          row.projectClient = target.client || null;
          if (target.area) {
            row.projectAreaId = await linkedRecordId(
              target.area,
              target.path || row.path
            );
          }
          if (target.client) {
            const projectClient = await linkedClientId(
              target.client,
              target.path || row.path,
              row.path
            );
            row.projectClientId = projectClient.id;
            if (projectClient.error) {
              errors.push(Object.assign({ projectPath: target.path || null }, projectClient.error));
            }
          }
          row.needsReview = false;
        }
      }

      // Effective classification: standalone values remain authoritative for
      // standalone tasks; a project task resolves them through its project.
      row.areaId = row.area ? await linkedRecordId(row.area, row.path) : null;
      for (const entry of Array.isArray(row.malformedClientLinks) ? row.malformedClientLinks : []) {
        errors.push({
          code: "malformed-client-link",
          path: row.path,
          entries: [String(entry)],
          message: "Task client link is malformed.",
        });
      }
      const clientLink = await linkedClientId(row.client, row.path, row.path);
      row.clientId = clientLink.id;
      if (clientLink.error) errors.push(clientLink.error);
      for (const entry of Array.isArray(row.malformedContactLinks) ? row.malformedContactLinks : []) {
        errors.push({
          code: "malformed-contact-link",
          path: row.path,
          entries: [String(entry)],
          message: "Task contact link is malformed.",
        });
      }
      for (const link of Array.isArray(row.contacts) ? row.contacts : []) {
        const contact = await linkedContactId(link, row.path, row.path);
        if (contact.id) row.contactIds.push(contact.id);
        if (contact.error) errors.push(contact.error);
      }
      // A follow-up TaskNote's optional meeting link resolves to the meeting
      // identity, so the meeting page lists exactly the canonical tasks whose
      // meeting link points at that record (C2/C7).
      if (row.meeting) {
        const meeting = await linkedMeetingId(row.meeting, row.path, row.path);
        row.meetingId = meeting.id;
        if (meeting.error) errors.push(meeting.error);
      }
      // Effective classification: when a project is declared (resolved or
      // not) it is authoritative (C6/C2), and any competing standalone field
      // is reported as integrity evidence instead of overriding the inherited
      // filters or leaking unresolved-project work into standalone contexts.
      const projectDeclared = taskSelectors.declaresProject(row);
      if (projectDeclared) {
        if (row.areaId) {
          errors.push({
            code: "competing-area-ownership",
            path: row.path,
            link: row.area,
            message:
              "Task carries a standalone area beside its project; the project's area is authoritative.",
          });
        }
        if (row.clientId) {
          errors.push({
            code: "competing-client-ownership",
            path: row.path,
            link: row.client,
            message:
              "Task carries a standalone client beside its project; the project's client is authoritative.",
          });
        }
        row.effectiveAreaId = row.projectAreaId || null;
        row.effectiveClientId = row.projectClientId || null;
      } else {
        row.effectiveAreaId = row.areaId || null;
        row.effectiveClientId = row.clientId || null;
      }
      // A direct client on a standalone task implies the Clients area (C6).
      // The resolved Clients area is required; a missing one is an integrity
      // error rather than a silently unclassified client task.
      if (!projectDeclared && row.effectiveClientId && !row.effectiveAreaId) {
        if (clientsArea && clientsArea.state === "found" && clientsArea.row) {
          row.effectiveAreaId = clientsArea.row.id;
          row.impliedArea = taskSelectors.normalizeLink(clientsArea.row.link);
        } else {
          errors.push({
            code: "missing-clients-area",
            path: row.path,
            message:
              "A standalone client task needs the Clients area record (" +
              (clientsArea && clientsArea.state === "conflict"
                ? "duplicate area key"
                : "no area with key clients") +
              ").",
          });
        }
      }
    }
  }

  /**
   * @param {ReturnType<typeof normalizeTaskRow>} row
   * @param {string} day
   */
  function qualifiesOverdue(row, day) {
    if (row.terminal) return false;
    const scheduledPast = !!row.scheduled && String(row.scheduled) < day;
    const duePast = !!row.due && String(row.due) < day;
    return scheduledPast || duePast;
  }

  /**
   * One authoritative daily row: work that qualifies for both sections stays in
   * Overdue with both date labels.
   * @param {ReturnType<typeof normalizeTaskRow>} row
   * @param {string} day
   */
  function qualifiesToday(row, day) {
    if (row.terminal) return false;
    if (qualifiesOverdue(row, day)) return false;
    const scheduledToday = !!row.scheduled && String(row.scheduled) === day;
    const dueToday = !!row.due && String(row.due) === day;
    return scheduledToday || dueToday;
  }

  /** @param {ReturnType<typeof normalizeTaskRow>} row @param {string} day */
  function decorateRow(row, day) {
    const scheduled = row.scheduled ? String(row.scheduled) : null;
    const due = row.due ? String(row.due) : null;
    /** @type {string[]} */
    const attention = [];
    if (scheduled && scheduled < day) attention.push("scheduled-past");
    if (due && due < day) attention.push("deadline-past");
    if (scheduled && scheduled === day) attention.push("scheduled-today");
    if (due && due === day) attention.push("deadline-today");
    const attentionDates = [scheduled, due].filter(Boolean);
    attentionDates.sort();
    return Object.assign({}, row, {
      scheduled_past: !!scheduled && scheduled < day,
      scheduled_today: scheduled === day,
      deadline_past: !!due && due < day,
      deadline_today: due === day,
      attentionDate: attentionDates[0] || null,
      attention,
    });
  }

  /**
   * Daily roster snapshot for the history recorder (C4): the shared daily
   * selection for one day (Overdue + Today), normalized once with occurrence
   * identity and observed outcome. Read-only; it never writes task state and
   * needs no open daily page.
   * @param {string} day
   */
  async function historySampleDay(day) {
    const loaded = await loadTaskRows();
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    for (const row of loaded.rows) {
      if (!qualifiesOverdue(row, day) && !qualifiesToday(row, day)) continue;
      const history = historyRow(row);
      const key = history.taskId;
      if (!key) continue;
      const identity = history.occurrenceDate ? key + "@" + history.occurrenceDate : key;
      if (seen.has(identity)) continue;
      seen.add(identity);
      rows.push(history);
    }
    return result(STATE.SUCCESS, { day, rows, integrity: { errors: loaded.errors } });
  }

  /**
   * Refresh one already-observed row by immutable ID (C4). The stored
   * occurrence identity is preserved, so a parent that advanced past the
   * observed occurrence still reports that occurrence's outcome. A missing or
   * ambiguous identity is reported, never rewritten into the frozen row.
   * @param {string} taskId
   * @param {string | null} [occurrenceDate]
   */
  async function historyTaskRow(taskId, occurrenceDate) {
    const located = await resolveTaskPath(taskId);
    if (located.state !== STATE.SUCCESS) {
      return result(located.state, {
        recordId: String(taskId),
        error: located.error || {
          code: "task-not-found",
          message: "No task record currently has id " + String(taskId),
        },
      });
    }
    const path = String(located.path);
    const frontmatter = await deps.vault.getFrontmatter(path);
    if (
      !frontmatter ||
      frontmatter.type !== "task" ||
      !frontmatter.id ||
      String(frontmatter.id) !== String(taskId)
    ) {
      return result(STATE.CONFLICT, {
        recordId: String(taskId),
        path,
        error: {
          code: "identity-mismatch",
          message: "The current record at " + path + " is not task " + String(taskId),
        },
      });
    }
    const row = normalizeTaskRow(path, frontmatter);
    return result(STATE.SUCCESS, {
      recordId: String(taskId),
      path,
      row: historyRow(row, occurrenceDate || undefined),
    });
  }

  /**
   * Freeze the task region of past daily notes (C4). A day the recorder
   * observed renders the read-only history view; a day it never observed
   * keeps the explicit missing-history state. An already-rendered history
   * region and any unrecognized structure are left untouched, so authored
   * writing is always preserved. Called at startup and at day rollover.
   */
  async function sweepPastDailyRegions() {
    const today = deps.clock.day();
    const files = await deps.vault.listFiles(paths.dailyFolder);
    let checked = 0;
    let replaced = 0;
    let upgraded = 0;
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const name = path.slice(path.lastIndexOf("/") + 1, -3);
      if (!dates.parseDay(name) || name >= today) continue;
      checked += 1;
      const content = await deps.vault.read(path);
      if (HISTORY_REGION_PATTERN.test(content)) continue;
      const hasRecord = deps.history ? await deps.history.hasDay(name) : false;
      if (hasLiveTaskRegion(content) && TASKS_REGION_PATTERN.test(content)) {
        const replacement = hasRecord ? historyRegion(name) : MISSING_HISTORY_REGION;
        const next = content.replace(TASKS_REGION_PATTERN, replacement);
        if (next !== content) {
          await deps.vault.write(path, next);
          replaced += 1;
          if (hasRecord) emit({ type: "history-rendered", path, day: name });
          else emit({ type: "history-placeholder-applied", path });
        }
        continue;
      }
      // An existing missing-history placeholder upgrades once observations
      // exist; a day that was never observed stays explicit.
      if (hasRecord && content.includes(MISSING_HISTORY_REGION)) {
        const next = content.replace(MISSING_HISTORY_REGION, historyRegion(name));
        if (next !== content) {
          await deps.vault.write(path, next);
          upgraded += 1;
          emit({ type: "history-rendered", path, day: name, upgraded: true });
        }
      }
    }
    return { state: STATE.SUCCESS, checked, replaced, upgraded, day: today };
  }

  /** @param {(event: Record<string, unknown>) => void} listener */
  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /** @returns {Promise<string[]>} paths of tasks passing the readiness predicate */
  async function listInitializedTaskPaths() {
    /** @type {Array<{ id: string, path: string }>} */
    const entries = [];
    const files = await deps.vault.listFiles(paths.taskFolder);
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "task" || !frontmatter.id) continue;
      const readiness = await inspectInitialized(path, {
        kind: "task",
        id: String(frontmatter.id),
      });
      if (readiness.ok) entries.push({ id: String(frontmatter.id), path });
    }
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const entry of entries) {
      counts.set(entry.id, (counts.get(entry.id) || 0) + 1);
    }
    return entries
      .filter((entry) => (counts.get(entry.id) || 0) === 1)
      .map((entry) => entry.path)
      .sort();
  }

  /**
   * Compose one task-list surface into shared-ordered native runs and
   * recurring rows using the same shared query the renderer calls.
   * @param {{ surface: "daily" | "tasks" | "record" | "review", section?: string | null, day?: string | null, weekStart?: string | null, containerPath?: string | null }} input
   */
  async function taskListPlans(input) {
    const surface = String(input.surface || "");
    const day = input.day ? String(input.day) : deps.clock.day();
    const sortFor = (key) => (String(key).endsWith("upcoming") ? "upcoming" : "default");
    if (surface === "daily") {
      const section = String(input.section || "");
      if (section !== "overdue" && section !== "today") {
        return result(STATE.VALIDATION_ERROR, {
          errors: [{ field: "section", message: "Unknown daily section: " + section }],
        });
      }
      const queried = await query(section, { day });
      if (queried.state !== STATE.SUCCESS) return queried;
      const surfaceKey = "daily:" + section + ":" + day;
      return result(STATE.SUCCESS, {
        plans: [
          {
            surfaceKey,
            runs: taskListModule.planRuns(queried.rows, surfaceKey),
            segments: taskListModule.segmentFiles(queried.rows, surfaceKey),
            sort: sortFor(surfaceKey),
            errors: (queried.integrity && queried.integrity.errors) || [],
          },
        ],
      });
    }
    if (surface === "tasks") {
      const pagePath = input.containerPath
        ? String(input.containerPath)
        : taskViews.TASKS_PAGE_PATH;
      const dashboard = await taskDashboardState(pagePath);
      if (dashboard.state !== STATE.SUCCESS) return dashboard;
      /** @type {Array<Record<string, any>>} */
      const plans = [];
      for (const descriptor of taskListModule.tasksQueries(
        /** @type {Record<string, any>} */ (dashboard),
        day
      )) {
        const queried = await query(
          /** @type {any} */ (descriptor.view),
          Object.assign({ day }, descriptor.options)
        );
        if (queried.state !== STATE.SUCCESS) return queried;
        const surfaceKey = "dashboard:" + descriptor.view;
        plans.push({
          surfaceKey,
          runs: taskListModule.planRuns(queried.rows, surfaceKey),
          segments: taskListModule.segmentFiles(queried.rows, surfaceKey),
          sort: sortFor(surfaceKey),
          errors: (queried.integrity && queried.integrity.errors) || [],
        });
      }
      return result(STATE.SUCCESS, { plans });
    }
    if (surface === "record") {
      const containerPath = input.containerPath ? String(input.containerPath) : "";
      if (!containerPath) {
        return result(STATE.VALIDATION_ERROR, {
          errors: [{ field: "containerPath", message: "A record page is required." }],
        });
      }
      const queried = await query("record-tasks", { containerPath });
      if (queried.state !== STATE.SUCCESS) return queried;
      const frontmatter = await deps.vault.getFrontmatter(containerPath);
      const recordId = frontmatter && frontmatter.id ? String(frontmatter.id) : containerPath;
      const surfaceKey = "record:" + recordId + ":tasks";
      const groups = new Map();
      if (frontmatter && frontmatter.type === "area") {
        for (const row of queried.rows) {
          const projects = row.projects && row.projects.length ? row.projects : [""];
          for (const project of new Set(projects)) {
            if (!groups.has(project)) groups.set(project, []);
            groups.get(project).push(row);
          }
        }
      } else {
        groups.set(null, queried.rows);
      }
      if (!groups.size) groups.set(null, []);
      const plans = Array.from(groups.entries())
        .sort(([a], [b]) => a === "" ? 1 : b === "" ? -1 : String(a).localeCompare(String(b)))
        .map(([project, rows], index) => {
          const key = project == null ? surfaceKey : surfaceKey + ":project:" + project;
          return {
            surfaceKey: key,
            groupLabel: project == null ? null : project || "No project",
            runs: taskListModule.planRuns(rows, key),
            segments: taskListModule.segmentFiles(rows, key),
            sort: sortFor(surfaceKey),
            errors: index === 0 ? (queried.integrity && queried.integrity.errors) || [] : [],
          };
        });
      return result(STATE.SUCCESS, { plans });
    }
    // Ticket 13 C8 review lists: Clear and Review describe today on every
    // query (never a day frozen into the page), while Plan derives its
    // following-week range from the selected written week. Membership comes
    // from the one shared query per section, then the reviewed pure filters.
    if (surface === "review") {
      const sectionId = input.section ? String(input.section) : "";
      const section =
        weeklyReviewModule.TAB_IDS.map((tab) => weeklyReviewModule.taskSection(tab, sectionId)).find(
          Boolean
        ) || null;
      if (!section || section.kind !== "task-list") {
        return result(STATE.VALIDATION_ERROR, {
          errors: [{ field: "section", message: "Unknown review section: " + sectionId }],
        });
      }
      const referenceDay = deps.clock.day();
      const requested = input.weekStart ? String(input.weekStart) : null;
      const weekStart =
        requested && dates.parseDay(requested)
          ? /** @type {string} */ (dates.weekStart(requested))
          : /** @type {string} */ (dates.weekStart(referenceDay));
      const ranges = weeklyReviewModule.reviewRanges(referenceDay, weekStart);
      const queried = await query(/** @type {any} */ (section.view), { day: referenceDay });
      if (queried.state !== STATE.SUCCESS) return queried;
      const rows = weeklyReviewModule.filterRows(
        section.filter || "none",
        queried.rows,
        ranges,
{ dayOf: clockDayOf(deps.clock) }
      );
      const surfaceKey = "review:" + sectionId + ":" + weekStart;
      return result(STATE.SUCCESS, {
        plans: [
          {
            surfaceKey,
            runs: taskListModule.planRuns(rows, surfaceKey),
            segments: taskListModule.segmentFiles(rows, surfaceKey),
            sort: section.sort === "upcoming" ? "upcoming" : "default",
            errors: (queried.integrity && queried.integrity.errors) || [],
          },
        ],
      });
    }
    return result(STATE.VALIDATION_ERROR, {
      errors: [{ field: "surface", message: "Unknown task-list surface: " + surface }],
    });
  }

  /**
   * Ensure the native run files a plan needs exist. Hash-keyed content makes
   * this idempotent and safe to call from a render.
   * @param {Array<Record<string, any>>} plans
   */
  async function ensureTaskSegments(plans) {
    /** @type {Record<string, { paths: string[], ids: string[], sort?: "upcoming" | "default" }>} */
    const segments = {};
    for (const plan of Array.isArray(plans) ? plans : []) {
      for (const [path, segment] of Object.entries(plan.segments || {})) {
        segments[path] = {
          paths: /** @type {string[]} */ (segment.paths || []),
          ids: /** @type {string[]} */ (segment.ids || []),
          sort: plan.sort,
        };
      }
    }
    if (Object.keys(segments).length === 0) return result(STATE.SUCCESS, { published: 0 });
    const published = await views.publishSegments(deps.vault, segments);
    return result(STATE.SUCCESS, published);
  }

  /**
   * Publish the native run files for every task-list surface so the renderer
   * can compose them with the recurring rows in shared order.
   * @param {Array<Record<string, any>>} records
   */
  async function refreshTaskSegments(records) {
    /** @type {Array<Record<string, any>>} */
    const plans = [];
    for (const section of ["overdue", "today"]) {
      const plan = /** @type {Record<string, any>} */ (
        await taskListPlans({ surface: "daily", section, day: deps.clock.day() })
      );
      if (plan.state === STATE.SUCCESS) plans.push(...(plan.plans || []));
    }
    const dashboard = /** @type {Record<string, any>} */ (
      await taskListPlans({
        surface: "tasks",
        containerPath: taskViews.TASKS_PAGE_PATH,
      })
    );
    if (dashboard.state === STATE.SUCCESS) plans.push(...(dashboard.plans || []));
    for (const record of records || []) {
      const plan = /** @type {Record<string, any>} */ (
        await taskListPlans({ surface: "record", containerPath: record.path })
      );
      if (plan.state === STATE.SUCCESS) plans.push(...(plan.plans || []));
    }
    return ensureTaskSegments(plans);
  }

  /**
   * Regenerate the shared task views so native embeds show exactly the
   * initialized records the shared query exposes: the daily views plus one
   * native Base per Tasks dashboard tab, each allowlisted by its shared
   * selector. Dashboard-scoped views carry the in-memory context filters and
   * one native task list per project/area record. Serialized so concurrent
   * file events cannot interleave writes.
   */
  function refreshTaskViews() {
    return deps.serializer.run("views", async () => {
      const loaded = await loadTaskRows();
      const initialized = loaded.rows.map((row) => row.path).sort();
      const day = deps.clock.day();
      /** @type {Record<string, string[]>} */
      const selections = {};
      for (const definition of taskViews.TASK_VIEW_FILES) {
        if (
          definition.id === "archived" ||
          definition.id === "completed" ||
          definition.id === "cancelled"
        ) {
          continue;
        }
        selections[definition.id] = taskSelectors
          .selectTaskView(definition.id, { rows: loaded.rows, day })
          .map((row) => row.path)
          .sort();
      }
      selections.completed = taskSelectors
        .selectTaskView("archived", { rows: loaded.rows, day, archived: ["completed"] })
        .map((row) => row.path)
        .sort();
      selections.cancelled = taskSelectors
        .selectTaskView("archived", { rows: loaded.rows, day, archived: ["cancelled"] })
        .map((row) => row.path)
        .sort();
      selections.archived = Array.from(
        new Set(selections.completed.concat(selections.cancelled))
      ).sort();
      const published = await views.publishTaskViews(deps.vault, initialized, selections);

      // Tasks dashboard views: same selectors with the page's explicit filters.
      const stored = dashboardFilters.get(taskViews.TASKS_PAGE_PATH) || null;
      const filtered = (/** @type {Array<Record<string, any>>} */ rows) =>
        taskSelectors.applyFilters(
          rows,
          stored ? stored.filters : {},
          stored ? stored.resolvedIds : {}
        );
      /** @type {Record<string, string[]>} */
      const dashboardSelections = {};
      for (const definition of taskViews.TASK_VIEW_FILES) {
        if (
          definition.id === "archived" ||
          definition.id === "completed" ||
          definition.id === "cancelled"
        ) {
          continue;
        }
        dashboardSelections[definition.id] = filtered(
          taskSelectors.selectTaskView(definition.id, { rows: loaded.rows, day })
        )
          .map((row) => row.path)
          .sort();
      }
      dashboardSelections.completed = filtered(
        taskSelectors.selectTaskView("archived", {
          rows: loaded.rows,
          day,
          archived: ["completed"],
        })
      )
        .map((row) => row.path)
        .sort();
      dashboardSelections.cancelled = filtered(
        taskSelectors.selectTaskView("archived", {
          rows: loaded.rows,
          day,
          archived: ["cancelled"],
        })
      )
        .map((row) => row.path)
        .sort();
      dashboardSelections.archived = Array.from(
        new Set(dashboardSelections.completed.concat(dashboardSelections.cancelled))
      ).sort();
      dashboardSelections["today-overdue"] = filtered(
        loaded.rows.filter((row) => qualifiesOverdue(row, day))
      )
        .map((row) => row.path)
        .sort();
      dashboardSelections["today-today"] = filtered(
        loaded.rows.filter((row) => qualifiesToday(row, day))
      )
        .map((row) => row.path)
        .sort();
      const dashboardPublished = await views.publishTasksDashboardViews(
        deps.vault,
        dashboardSelections
      );

      // One native task list per entity record: projects, areas, clients
      // (inherited plus standalone work), and contacts (related people).
      // Archived records keep their page view; task eligibility is unchanged
      // by the move.
      /** @type {Array<Record<string, any>>} */
      const recordRows = [];
      for (const type of projectsModule.ENTITY_TYPES) {
        const state = await projectFlow.loadRecordRows(/** @type {any} */ (type));
        recordRows.push(...state.rows);
      }
      /** @type {Record<string, string[]>} */
      const recordSelections = {};
      for (const record of recordRows) {
        recordSelections[record.id] = loaded.rows
          .filter((row) => !row.terminal && projectFlow.matchesRecordTask(record, row))
          .map((row) => row.path)
          .sort();
      }
      const recordsPublished = await views.publishRecordTaskViews(deps.vault, recordSelections);
      const segmentsPublished = await refreshTaskSegments(recordRows);

      const resultCounts = {
        changed: published.changed,
        published: published.published,
      };
      emit({ type: "views-refreshed", changed: resultCounts.changed, count: initialized.length });
      // Dataview repaint request: immutable hash-keyed native run files cannot
      // repaint themselves when filters or membership change, so the host asks
      // Dataview to re-render its blocks (Dataview owns per-block component
      // disposal). Only a refresh that actually changed generated content asks;
      // a no-op refresh is silent, so this cannot feed back into a loop.
      const viewCounts = [published, dashboardPublished, recordsPublished, segmentsPublished];
      const anyChanged = viewCounts.some((counts) => counts && counts.changed > 0);
      if (anyChanged && typeof deps.announceTaskViewsRefreshed === "function") {
        try {
          deps.announceTaskViewsRefreshed();
        } catch (error) {
          // announcement is best effort; the refresh result still stands
        }
      }
      return Object.assign({ count: initialized.length }, resultCounts, {
        dashboards: dashboardPublished,
        records: recordsPublished,
        segments: segmentsPublished,
      });
    });
  }

  /**
   * Read the Tasks dashboard page's marked embed region. The selected view
   * lives in the page itself, so it survives reloads; context filters are
   * in-memory only and reset when the dashboard is opened through the native
   * leaf (contract C5). Page-scoped selections are returned for the control
   * view so tab changes keep using the dashboard's own generated views.
   * @param {string} pagePath
   */
  async function taskDashboardState(pagePath) {
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
      });
    }
    const content = await deps.vault.read(pagePath);
    const state = taskViews.dashboardState(content);
    if (state.state !== "success") return state;
    const stored = dashboardFilters.get(pagePath) || null;
    const filters = stored ? stored.filters : {};
    const tabs = state.tabs.map((tab) =>
      Object.assign({}, tab, {
        dashboardSelection:
          tab.id === "archived"
            ? taskViews.dashboardArchivedSelection(state.archived.activeFilterIds)
            : taskViews.dashboardTabSelection(tab.id),
      })
    );
    return Object.assign({}, state, {
      dashboardId: taskViews.TASKS_DASHBOARD_ID,
      filters,
      activeFilters: taskSelectors.describeFilters(filters),
      tabs,
      archived: Object.assign({}, state.archived, {
        dashboardSelection: taskViews.dashboardArchivedSelection(
          state.archived.activeFilterIds
        ),
      }),
    });
  }

  /**
   * Apply (or reset) the Tasks dashboard's context filters. Values must
   * resolve to real, working Area/Project records; the filters alter only the
   * dashboard-scoped generated views. The active tab is migrated to its
   * page-scoped embed so filtered membership renders immediately.
   * @param {string} pagePath
   * @param {Record<string, unknown>} filters
   */
  async function setTaskDashboardFilters(pagePath, filters) {
    return deps.serializer.run("filters:" + pagePath, async () => {
      if (!(await deps.vault.exists(pagePath))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
        });
      }
      const content = await deps.vault.read(pagePath);
      const state = taskViews.dashboardState(content);
      if (state.state !== "success") return state;
      const normalized = taskSelectors.normalizeFilters(filters);
      /** @type {Array<{ field: string, message: string }>} */
      const errors = [];
      /** @type {Record<string, string[]>} */
      const resolvedIds = { areas: [], projects: [], clients: [] };
      const checks = [
        ["areas", "area"],
        ["projects", "project"],
        ["clients", "client"],
      ];
      for (const [kind, expectType] of checks) {
        for (const value of normalized[kind] || []) {
          const located = await resolveRecordLink(value, pagePath, /** @type {any} */ (expectType));
          if (located.state !== "found" || !located.record) {
            errors.push({ field: kind, message: "Unknown filter record: " + value });
            continue;
          }
          if (located.path && archive.isArchivedPath(located.path)) {
            errors.push({
              field: kind,
              message: "Archived records cannot filter working views: " + value,
            });
            continue;
          }
          resolvedIds[kind].push(located.record.id);
        }
      }
      if (errors.length > 0) {
        return result(STATE.VALIDATION_ERROR, { pagePath, filters: normalized, errors });
      }
      if (Object.keys(normalized).length === 0) dashboardFilters.delete(pagePath);
      else dashboardFilters.set(pagePath, { filters: normalized, resolvedIds });

      await refreshTaskViews();
      const selection =
        state.activeTab === "archived"
          ? taskViews.dashboardArchivedSelection(state.archived.activeFilterIds)
          : taskViews.dashboardTabSelection(state.activeTab);
      const written = await setTaskDashboardSelection(pagePath, selection);
      if (written.state !== STATE.SUCCESS) return written;
      return result(STATE.SUCCESS, {
        pagePath,
        selection: written.selection,
        filters: normalized,
        activeFilters: taskSelectors.describeFilters(normalized),
      });
    });
  }

  /**
   * A dashboard page became the workspace's active file (native leaf open).
   * C5 context filters default to none per open while the selected tab stays:
   * this is only called from the native file-open signal, never from a
   * Dataview redraw or a filter action.
   * @param {string} pagePath
   */
  async function dashboardOpened(pagePath) {
    try {
      if (!pagePath) {
        return result(STATE.SUCCESS, { pagePath: null, reset: false });
      }
      /** @type {Record<string, any>} */
      let response = { pagePath, reset: false };
      if (dashboardFilters.has(pagePath)) {
        const cleared = /** @type {Record<string, any>} */ (
          await setTaskDashboardFilters(pagePath, {})
        );
        if (cleared.state !== STATE.SUCCESS) return cleared;
        response = Object.assign({}, response, {
          reset: true,
          selection: cleared.selection,
          filters: cleared.filters,
        });
      }
      // The Projects portfolio resets its context filters the same way; the
      // remembered layout stays in the page (C5).
      if (portfolioFilters.has(pagePath)) {
        portfolioFilters.delete(pagePath);
        response = Object.assign({}, response, {
          reset: true,
          portfolioReset: true,
          portfolioFilters: { areas: [], clients: [] },
        });
      }
      // The Resources collection keeps its visible Type/Topic filters only
      // until the page is opened again through the native leaf (C5).
      if (resourcesFilters.delete(pagePath)) {
        response = Object.assign({}, response, { reset: true, resourcesReset: true });
      }
      // Area Projects-tab filters (status + client) reset the same way.
      if (areaFilters.delete(pagePath)) {
        response = Object.assign({}, response, { reset: true, areaReset: true });
      }
      // The archived-record browse keeps its Type filter the same way.
      if (archiveFilters.delete(pagePath)) {
        response = Object.assign({}, response, { reset: true, archiveReset: true });
      }
      return result(STATE.SUCCESS, response);
    } catch (error) {
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        pagePath,
        error: {
          code: "dashboard-open-reset-failed",
          message: error && error.message ? error.message : String(error),
        },
      });
    }
  }

  /**
   * Read a project/area page's record region (active tab). The record's own
   * frontmatter and identity are read separately through `query("record")`.
   * @param {string} pagePath
   */
  async function recordViewState(pagePath) {
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Record page not found: " + pagePath },
      });
    }
    const frontmatter = await deps.vault.getFrontmatter(pagePath);
    const type = frontmatter ? String(frontmatter.type || "") : "";
    if (!frontmatter || !projectsModule.ENTITY_TYPES.includes(type)) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "unsupported-record", message: "Not an entity record page." },
      });
    }
    const tabs = projectFlow.tabsForRecord(type);
    const content = await deps.vault.read(pagePath);
    const state = taskViews.recordDashboardState(content, String(frontmatter.id || ""), tabs);
    if (state.state !== "success") return state;
    return result(STATE.SUCCESS, {
      pagePath,
      recordId: String(frontmatter.id || ""),
      recordType: type,
      tabs,
      activeTab: state.activeTab,
    });
  }

  /**
   * Switch a project/area page between its generated tabs by replacing only
   * the marked record region. Unknown structure is a conflict.
   * @param {string} pagePath
   * @param {string} tabId
   */
  async function setRecordViewTab(pagePath, tabId) {
    return deps.serializer.run("page:" + pagePath, async () => {
      const record = /** @type {Record<string, any>} */ (await recordViewState(pagePath));
      if (record.state !== STATE.SUCCESS) return record;
      // Area mutations share the area identity/readiness gate with the area
      // dashboard: a duplicated UUID or a page missing its layout is refused
      // before any rewrite (C2/C7).
      if (record.recordType === "area") {
        const gate = await areaIntegrityConflict(pagePath, String(record.recordId || ""));
        if (gate) return gate;
      }
      const replaced = taskViews.replaceRecordRegion(await deps.vault.read(pagePath), {
        recordId: record.recordId,
        tab: tabId,
        allowedTabs: record.tabs,
      });
      if (!replaced.ok) {
        return result(STATE.CONFLICT, {
          pagePath,
          error: {
            code: replaced.reason || "unrecognized-record-structure",
            message: taskViews.RECORD_UNAVAILABLE_MESSAGE,
          },
        });
      }
      const content = await deps.vault.read(pagePath);
      if (replaced.content !== content) {
        await deps.vault.write(pagePath, /** @type {string} */ (replaced.content));
      }
      emit({ type: "record-tab-selected", pagePath, tab: replaced.tab });
      return result(STATE.SUCCESS, { pagePath, activeTab: replaced.tab, recordId: record.recordId });
    });
  }

  /**
   * Select the native Base shown by the dashboard by replacing only the
   * marked region. An unknown/missing region is a conflict, never permission
   * to rewrite the page.
   * @param {string} pagePath
   * @param {unknown} selection
   */
  async function setTaskDashboardSelection(pagePath, selection) {
    return deps.serializer.run("page:" + pagePath, async () => {
      if (!(await deps.vault.exists(pagePath))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
        });
      }
      const content = await deps.vault.read(pagePath);
      const replaced = taskViews.replaceRegion(content, selection);
      if (!replaced.ok) {
        return result(STATE.CONFLICT, {
          pagePath,
          error: { code: replaced.reason, message: taskViews.UNAVAILABLE_MESSAGE },
        });
      }
      if (replaced.content !== content) {
        await deps.vault.write(pagePath, replaced.content);
      }
      emit({ type: "task-dashboard-selected", pagePath, selection: replaced.selection });
      return result(STATE.SUCCESS, { pagePath, selection: replaced.selection });
    });
  }

  /**
   * The Resources collection's stored Type/Topic filters plus the filtered
   * collection result. Filters are in-memory per page and reset when the page
   * is opened through the native leaf, exactly like the task dashboard's
   * context filters; a Dataview rerender reads them back instead of starting
   * over. No page content is rewritten.
   * @param {string} pagePath
   */
  async function resourcesDashboardState(pagePath) {
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
      });
    }
    const stored = resourcesFilters.get(pagePath) || { type: null, topic: null };
    const collection = await resourceFlow.collection({
      type: stored.type,
      topic: stored.topic,
    });
    if (collection.state !== STATE.SUCCESS) return collection;
    return Object.assign({}, collection, {
      pagePath,
      filters: { type: stored.type, topic: stored.topic },
    });
  }

  /**
   * Apply or reset the Resources collection's Type/Topic filters. Values are
   * normalized against the single five-value Type list; a reset removes the
   * stored state. Returns the refreshed collection so the caller repaints from
   * one authoritative snapshot.
   * @param {string} pagePath
   * @param {Record<string, unknown>} filters
   */
  async function setResourcesFilters(pagePath, filters) {
    return deps.serializer.run("resources-filters:" + pagePath, async () => {
      if (!(await deps.vault.exists(pagePath))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
        });
      }
      const raw = filters || {};
      const requestedType = raw.type == null || raw.type === "" ? null : String(raw.type);
      if (requestedType && !resourcesModule.isResourceType(requestedType)) {
        return result(STATE.VALIDATION_ERROR, {
          pagePath,
          errors: [{ field: "type", message: "Unknown resource type: " + requestedType }],
        });
      }
      const requestedTopic = raw.topic == null || raw.topic === "" ? null : String(raw.topic);
      if (requestedType === null && requestedTopic === null) resourcesFilters.delete(pagePath);
      else resourcesFilters.set(pagePath, { type: requestedType, topic: requestedTopic });
      return resourcesDashboardState(pagePath);
    });
  }

  /**
   * Archived-record browse: the stored Type filter plus the archive rows. Like
   * the Resources collection, the filter is in-memory per page and resets when
   * the page is opened through the native leaf; no page content is rewritten.
   * @param {string} pagePath
   */
  async function archiveBrowserState(pagePath) {
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
      });
    }
    const stored = archiveFilters.get(pagePath) || { type: null };
    const browser = await archiveFlow.browse({ type: stored.type });
    if (browser.state !== STATE.SUCCESS) return browser;
    return Object.assign({}, browser, {
      pagePath,
      filters: { type: stored.type },
    });
  }

  /**
   * Apply or reset the archived-record Type filter. Values are normalized
   * against the three archivable types; a reset removes the stored state.
   * @param {string} pagePath
   * @param {Record<string, unknown>} filters
   */
  async function setArchiveFilters(pagePath, filters) {
    return deps.serializer.run("archive-filters:" + pagePath, async () => {
      if (!(await deps.vault.exists(pagePath))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
        });
      }
      const raw = filters || {};
      const requestedType = raw.type == null || raw.type === "" ? null : String(raw.type);
      if (requestedType && !archiveFlow.isArchivableType(requestedType)) {
        return result(STATE.VALIDATION_ERROR, {
          pagePath,
          errors: [{ field: "type", message: "Unknown archive type: " + requestedType }],
        });
      }
      if (requestedType === null) archiveFilters.delete(pagePath);
      else archiveFilters.set(pagePath, { type: requestedType });
      return archiveBrowserState(pagePath);
    });
  }

  /**
   * Archive state for a containing record page (project/client): whether the
   * explicit Archive action applies, whether it already moved, and the
   * filename-preserving destination the confirmation names.
   * @param {string} pagePath
   */
  async function recordArchiveState(pagePath) {
    return archiveFlow.recordState(pagePath);
  }

  /**
   * Shared derived repair feedback for the visible dashboards: every integrity
   * finding in the task read model, with links to the affected records. It is
   * recomputed on each render, never persisted, and rendered as a compact
   * notice so a broken or duplicate record is distinguishable from a
   * genuinely empty view (contracts C2/C5).
   */
  async function integrityFeedback() {
    const loaded = await loadTaskRows();
    /** @type {Array<Record<string, unknown>>} */
    const items = [];

    /**
     * @param {Record<string, any>} error
     */
    async function addError(error) {
      const paths = Array.isArray(error.paths)
        ? error.paths.map((path) => String(path))
        : error.path
          ? [String(error.path)]
          : [];
      /** @type {Array<{ path: string, title: string }>} */
      const links = [];
      for (const path of paths) {
        const frontmatter = await deps.vault.getFrontmatter(path);
        const title =
          frontmatter && frontmatter.title
            ? String(frontmatter.title)
            : path.split("/").pop().replace(/\.md$/, "");
        links.push({ path, title });
      }
      items.push({
        code: error.code,
        message: error.message || "Record needs review.",
        links,
        needsReview:
          error.code === "unresolved-project" || error.code === "multiple-project-links",
      });
    }

    for (const error of loaded.errors) await addError(error);

    // Closed projects that still carry unfinished children: a raw property
    // edit bypassed the shared closure guard. Surface the inconsistency for
    // review; children are never changed automatically (contract C6).
    const projectState = /** @type {Record<string, any>} */ (
      await projectFlow.projectRows({ includeArchived: true })
    );
    for (const error of projectState.integrity.errors) await addError(error);
    /** @type {Map<string, Record<string, any>>} */
    const taskById = new Map(
      loaded.rows.map((row) => [String(row.id), row])
    );
    for (const project of projectState.rows) {
      if (!project.inconsistentClosed) continue;
      /** @type {Array<{ path: string, title: string }>} */
      const links = [{ path: project.path, title: String(project.title || project.path) }];
      for (const id of project.unresolvedTaskIds || []) {
        const row = taskById.get(String(id));
        if (row) links.push({ path: row.path, title: String(row.title || row.path) });
      }
      for (const entry of project.declaredUnresolved || []) {
        links.push({
          path: String(entry.path),
          title: entry.title ? String(entry.title) : String(entry.path),
        });
      }
      const unresolvedCount =
        Number(project.openTaskCount || 0) + (project.declaredUnresolved || []).length;
      items.push({
        code: "closed-project-with-open-tasks",
        message:
          "Project is " +
          String(project.statusLabel || project.status) +
          " with " +
          unresolvedCount +
          " unfinished " +
          (unresolvedCount === 1 ? "task" : "tasks") +
          ".",
        links,
        needsReview: true,
      });
    }
    return result(STATE.SUCCESS, { count: items.length, items });
  }

  /**
   * Native rename/delete/edit events change task membership (a renamed task
   * leaves the old allowlist; a corrupted body must stop counting as ready).
   * The app layer wires the events to a coalesced refresh callback.
   * @param {() => void} callback
   */
  function watchTaskFiles(callback) {
    return deps.watch ? deps.watch(callback) : null;
  }

  /**
   * Resolve a task's current path by immutable id (C2). Task-list actions
   * never trust a possibly stale rendered path.
   * @param {string} taskId
   */
  async function resolveTaskPath(taskId) {
    const id = String(taskId || "");
    if (!id) {
      return result(STATE.VALIDATION_ERROR, {
        errors: [{ field: "taskId", message: "A task ID is required." }],
      });
    }
    const located = await deps.plugins.tasknotes.findPathById(id);
    if (located.state === "conflict") {
      return result(STATE.CONFLICT, {
        recordId: id,
        error: {
          code: "duplicate-task-id",
          message: "More than one task record has id " + id,
        },
      });
    }
    if (located.state === "missing") {
      return result(STATE.CONFLICT, {
        recordId: id,
        error: {
          code: "task-not-found",
          message: "No task record currently has id " + id,
        },
      });
    }
    return result(STATE.SUCCESS, { recordId: id, path: located.path });
  }

  /**
   * Evidence-pending operations retained in the durable journal. The
   * renderer offers an actionable retry with the original captured identity
   * and occurrence date even after that occurrence leaves the visible list,
   * and the retry repairs evidence without a second native toggle.
   */
  async function pendingOutcomeOperations() {
    const operations = await deps.journal.allOperations();
    const rows = Object.values(operations)
      .filter((operation) => operation.state === "evidence-pending")
      .map((operation) => {
        const evidence = operation.evidence || {};
        const input = operation.input || {};
        return {
          operationId: operation.operationId,
          kind: operation.kind,
          taskId: evidence.taskId || input.taskId || operation.recordId || null,
          occurrenceDate: evidence.occurrenceDate || input.occurrenceDate || null,
          action: evidence.action || input.action || null,
          requestedStatus: input.status || null,
          performedAt: evidence.performedAt || null,
          updatedAt: operation.updatedAt || null,
        };
      });
    return result(STATE.SUCCESS, { rows });
  }

  function dispose() {
    listeners.clear();
  }

  // Ticket 05 capture flow: note/journal records are created through the
  // QuickAdd Template route with the same durable journal and readiness rules.
  const noteFlow = notes.createNoteFlow({
    deps,
    paths,
    STATE,
    captureChoices: deps.captureChoices,
    dailyPathFor,
    openPeriod,
    journalRecord,
    waitForInitialized,
    inspectInitialized,
    emit,
    asDay: (value) => asDay(value, deps.clock),
    markerPattern: MARKER_PATTERN,
    resolveContext: (kind, fields, context) =>
      resolveRelationshipFields(/** @type {"note" | "journal"} */ (kind), fields, context),
  });

  // Ticket 06 flow: area/project records, guarded closure, and record
  // queries share the same journal/readiness rules as every other capture.
  const projectFlow = projectsModule.createProjectFlow({
    deps,
    paths,
    STATE,
    captureChoices: deps.captureChoices,
    dailyPathFor,
    openPeriod,
    journalRecord,
    waitForInitialized,
    inspectInitialized,
    creationSections,
    identityMap: userRecordIdentityMap,
    loadTaskRows,
    resolveLink: (link, sourcePath) =>
      typeof deps.vault.resolveLink === "function"
        ? deps.vault.resolveLink(link, sourcePath)
        : { state: "missing" },
    asDay: (value) => asDay(value, deps.clock),
    emit,
    ensureRecordView: (recordId) =>
      views.ensureRecordTaskView(deps.vault, recordId).then(() => undefined),
    refreshTaskViews,
    migrateRecordPage,
  });

  // Ticket 14 flow: explicit non-task Archive moves share the journal,
  // serializer, identity, and readiness rules and reuse the native move
  // adapter plus the path-based archive predicate from 06.
  const archiveFlow = archiveRecordsModule.createArchiveFlow({
    deps,
    paths,
    STATE,
    journalRecord,
    identityMap: userRecordIdentityMap,
    inspectInitialized,
    recordState: projectFlow.recordState,
    loadRecordRows: projectFlow.loadRecordRows,
    normalizeResourceRow: resourcesModule.normalizeResourceRow,
    emit,
  });

  // Ticket 10 flow: reusable resources share the same journal/readiness rules
  // and the same relationship resolvers as tasks, notes, and entity records.
  const resourceFlow = resourcesModule.createResourceFlow({
    deps,
    paths,
    STATE,
    captureChoices: deps.captureChoices,
    dailyPathFor,
    openPeriod,
    journalRecord,
    waitForInitialized,
    inspectInitialized,
    identityMap: userRecordIdentityMap,
    recordState: projectFlow.recordState,
    resolveContextSource: projectFlow.resolveContextSource,
    relationships: {
      resolveLink: (link, sourcePath) =>
        typeof deps.vault.resolveLink === "function"
          ? deps.vault.resolveLink(link, sourcePath)
          : { state: "missing" },
      resolveClientLink: projectFlow.resolveClientLink,
      resolveContactLinks: projectFlow.resolveContactLinks,
      relatedContactsForClient: projectFlow.relatedContactsForClient,
      selectClientContacts: projectFlow.selectClientContacts,
      normalizeRecordRow: projectsModule.normalizeRecordRow,
    },
    emit,
  });

  // Ticket 08 flow: meeting reads (daily event-day membership, record pages,
  // and the content-preserving daily Meetings region) share the same identity,
  // readiness, and relationship rules as every other record query.
  const meetingFlow = meetingsModule.createMeetingFlow({
    deps,
    STATE,
    dailyFolder: paths.dailyFolder,
    markerPattern: MARKER_PATTERN,
    projectFlow,
    identityMap: userRecordIdentityMap,
    asDay: (value) => asDay(value, deps.clock),
    emit,
  });

  // Ticket 11 flow: the reusable area layout. It owns only the
  // content-preserving upgrade of area pages; tab, project, and task state
  // come from the shared record/view/query seams above.
  const areaFlow = areasModule.createAreaFlow({ deps, emit });

  // Ticket 13 flow: the guided weekly review. Pure model/ranges live in
  // weeklyReview.js, the generated page region in weeklyReviewViews.js, and
  // the three note actions in noteFiling.js; this seam owns the page read/
  // write, per-week checklist persistence, the C7 progress upgrade, and the
  // shared resolveLink/identity/readiness rules for filing.
  const weeklyReviewFlow = weeklyReviewFlowModule.createWeeklyReviewFlow({
    deps: /** @type {any} */ (deps),
    paths,
    STATE,
    journalRecord,
    identityMap: userRecordIdentityMap,
    inspectInitialized,
    resolveLink: (
      /** @type {unknown} */ link,
      /** @type {string | null} */ sourcePath
    ) =>
      typeof deps.vault.resolveLink === "function"
        ? deps.vault.resolveLink(
            String(link == null ? "" : link),
            sourcePath == null ? "" : sourcePath
          )
        : { state: "missing" },
    query,
  });

  /**
   * Shared area identity/readiness gate (C2/C7): a duplicated area UUID (a
   * copy under Inbox, say) or an area page missing its required layout is a
   * conflict for every area read and mutation, never a silent success.
   * @param {string} pagePath
   * @param {string} areaId
   * @returns {Promise<Record<string, any> | null>} the conflict, or null when
   *   the page is a complete, unambiguous area.
   */
  async function areaIntegrityConflict(pagePath, areaId) {
    const located = await projectFlow.findRecordById(areaId, "area");
    if (located.state === "conflict") {
      return result(STATE.CONFLICT, {
        pagePath,
        recordId: areaId,
        error: {
          code: "duplicate-record-identity",
          message: "More than one area record carries the id " + areaId,
        },
      });
    }
    const readiness = await inspectInitialized(pagePath, {
      kind: "area",
      id: areaId,
      sections: AREA_REQUIRED_SECTIONS,
    });
    if (!readiness.ok) {
      return result(STATE.CONFLICT, {
        pagePath,
        recordId: areaId,
        error: {
          code: "record-not-initialized",
          message: "Area dashboard is unavailable: " + readiness.reason,
        },
      });
    }
    return null;
  }

  /**
   * One area page's dashboard snapshot: the record, its four tabs, the active
   * tab, the visible Projects filters, the filtered project rows, and the
   * at-a-glance counts. Every part comes from a shared query/selector, so the
   * area view cannot diverge from the global dashboards.
   * @param {string} pagePath
   */
  async function areaDashboardState(pagePath) {
    if (!(await deps.vault.exists(pagePath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Dashboard page not found: " + pagePath },
      });
    }
    const record = await projectFlow.recordState(pagePath);
    if (record.state !== STATE.SUCCESS) return record;
    if (record.record.type !== "area") {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "unsupported-record", message: "Not an area record page." },
      });
    }
    // Shared identity and full readiness first: a duplicated area UUID (a copy
    // under Inbox, say) and an area page missing its layout are integrity
    // conflicts, never a working dashboard (C2/C7).
    const gate = await areaIntegrityConflict(pagePath, String(record.record.id || ""));
    if (gate) return gate;
    const view = /** @type {Record<string, any>} */ (await recordViewState(pagePath));
    if (view.state !== STATE.SUCCESS) return view;
    const stored = areasModule.normalizeAreaFilters(areaFilters.get(pagePath));
    const resolved = await resolveFilterIds(/** @type {any} */ (stored));
    const projects = await projectFlow.recordProjects({ containerPath: pagePath });
    const tasks = await projectFlow.recordTasks({ containerPath: pagePath });
    const allProjects = projects.state === STATE.SUCCESS ? projects.rows : [];
    const allTasks = tasks.state === STATE.SUCCESS ? tasks.rows : [];
    /** @type {Record<string, string>} */
    const titleByLink = {};
    for (const row of allProjects) {
      if (row.client) titleByLink[taskSelectors.normalizeLink(row.client)] = row.clientTitle || null;
    }
    return result(STATE.SUCCESS, {
      pagePath,
      record: record.record,
      tabs: view.tabs,
      activeTab: view.activeTab,
      filters: stored,
      activeFilters: areasModule.describeAreaFilters(stored, titleByLink),
      clientOptions: areasModule.clientOptions(allProjects),
      statusOptions: areasModule.areaProjectStatusOptions(),
      projects: areasModule.filterAreaProjects(allProjects, stored, resolved.clients),
      summary: {
        tasks: areasModule.summarizeAreaTasks(allTasks),
        projects: areasModule.summarizeAreaProjects(allProjects),
      },
      integrity: {
        errors: (projects.integrity && Array.isArray(projects.integrity.errors)
          ? projects.integrity.errors
          : []
        ).concat(
          tasks.integrity && Array.isArray(tasks.integrity.errors) ? tasks.integrity.errors : []
        ),
      },
    });
  }

  /**
   * Apply or reset one area page's Projects-tab filters. Unknown statuses and
   * unresolvable or archived clients are validation errors, never silently
   * dropped; a reset removes the stored state.
   * @param {string} pagePath
   * @param {Record<string, unknown>} filters
   */
  async function setAreaFilters(pagePath, filters) {
    return deps.serializer.run("area-filters:" + pagePath, async () => {
      const frontmatter = (await deps.vault.exists(pagePath))
        ? await deps.vault.getFrontmatter(pagePath)
        : null;
      if (!frontmatter || String(frontmatter.type || "") !== "area") {
        return result(STATE.VALIDATION_ERROR, {
          pagePath,
          error: { code: "unsupported-record", message: "Not an area record page." },
        });
      }
      // The shared identity/readiness gate runs before anything is stored, so
      // an unready area never accumulates filter state.
      const current = await areaDashboardState(pagePath);
      if (current.state !== STATE.SUCCESS) return current;
      const raw = filters || {};
      const requestedStatus =
        raw.status == null || raw.status === "" ? null : String(raw.status);
      if (requestedStatus && !areasModule.isAreaStatus(requestedStatus)) {
        return result(STATE.VALIDATION_ERROR, {
          pagePath,
          errors: [{ field: "status", message: "Unknown project status: " + requestedStatus }],
        });
      }
      const requestedClients = taskSelectors.normalizeLinkList(raw.clients);
      /** @type {Array<{ field: string, message: string }>} */
      const errors = [];
      for (const value of requestedClients) {
        const located = await resolveRecordLink(value, pagePath, "client");
        if (located.state !== "found" || !located.record) {
          errors.push({ field: "clients", message: "Unknown filter record: " + value });
          continue;
        }
        if (located.path && archive.isArchivedPath(located.path)) {
          errors.push({
            field: "clients",
            message: "Archived records cannot filter working views: " + value,
          });
        }
      }
      if (errors.length > 0) return result(STATE.VALIDATION_ERROR, { pagePath, errors });
      const normalized = {
        status: requestedStatus,
        clients: requestedClients.map((value) => taskSelectors.normalizeLink(value)),
      };
      if (!areasModule.hasAreaFilters(normalized)) areaFilters.delete(pagePath);
      else areaFilters.set(pagePath, normalized);
      return areaDashboardState(pagePath);
    });
  }

  /**
   * Template metadata for every capture kind; note/journal are owned by the
   * capture flow, entity records by the project flow, resources by the
   * resource flow.
   * @param {string} path
   * @param {string} kind
   */
  async function getCaptureMetadata(path, kind) {
    if (
      kind === "project" ||
      kind === "area" ||
      kind === "client" ||
      kind === "contact" ||
      kind === "meeting"
    ) {
      return projectFlow.getCaptureMetadata(path, kind);
    }
    if (kind === "resource") return resourceFlow.getCaptureMetadata(path, kind);
    return noteFlow.getCaptureMetadata(path, kind);
  }

  /**
   * Daily section upgrade (C7): the journal region (05) and the Meetings
   * region (08) are inserted separately, so each slice reports its own
   * checked/upgraded/conflict counts and the existing journal result is
   * unchanged.
   */
  async function upgradeDailySections() {
    const journal = await noteFlow.upgradeDailySections();
    const meetings = await meetingFlow.upgradeDailyMeetings();
    const taskLists = await migrateSharedTaskLists();
    return Object.assign({}, journal, { meetings, taskLists });
  }

  /**
   * One entity page's task list: the recognized legacy native Base embed is
   * replaced by the shared ordered list. Meetings keep their authored
   * Agenda/Notes/Decisions/Follow-ups sections; project/contact/client/area
   * pages keep their generated record region. Unrecognized structure is a
   * conflict, never permission to regenerate.
   * @param {string} path
   * @param {Record<string, any>} frontmatter
   * @param {string} content
   * @returns {Promise<{ status: "current" | "upgraded" | "conflict", reason?: string, content?: string }>}
   */
  async function migrateEntityTaskList(path, frontmatter, content) {
    if (String(frontmatter.type || "") === "meeting") {
      if (taskViews.hasSharedTaskListBlock(content)) return { status: "current" };
      const legacy =
        "![[" + taskViews.recordTaskViewPath(String(frontmatter.id || "")) + "]]";
      const count = content.split(legacy).length - 1;
      if (count !== 1) {
        return {
          status: "conflict",
          reason: count === 0 ? "missing-meeting-task-list" : "duplicate-meeting-task-list",
        };
      }
      return { status: "upgraded", content: content.replace(legacy, taskViews.recordTasksListBlock()) };
    }
    const starts = content.split(taskViews.RECORD_REGION_START).length - 1;
    const ends = content.split(taskViews.RECORD_REGION_END).length - 1;
    if (starts !== 1 || ends !== 1) {
      return { status: "conflict", reason: "malformed-or-duplicate-record-region" };
    }
    const record = /** @type {Record<string, any>} */ (await recordViewState(path));
    if (record.state !== STATE.SUCCESS) {
      return {
        status: "conflict",
        reason: (record.error && record.error.code) || "unrecognized-record-structure",
      };
    }
    if (record.activeTab !== "tasks" || taskViews.hasSharedTaskListBlock(content)) {
      return { status: "current" };
    }
    const replaced = taskViews.replaceRecordRegion(content, {
      recordId: record.recordId,
      tab: "tasks",
      allowedTabs: record.tabs,
    });
    if (!replaced.ok) {
      return { status: "conflict", reason: replaced.reason || "unrecognized-record-structure" };
    }
    return { status: "upgraded", content: replaced.content };
  }

  /**
   * Creation-time migration: a record created from its template receives the
   * shared composition immediately instead of waiting for the next startup
   * sweep. Recognized structures only; authored writing is preserved.
   * @param {string} path
   */
  async function migrateRecordPage(path) {
    if (!(await deps.vault.exists(path))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Record page not found: " + path },
      });
    }
    const frontmatter = await deps.vault.getFrontmatter(path);
    if (!frontmatter || !projectsModule.ENTITY_TYPES.includes(String(frontmatter.type || ""))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "unsupported-record", message: "Not an entity record page." },
      });
    }
    const content = await deps.vault.read(path);
    const outcome = await migrateEntityTaskList(path, frontmatter, content);
    if (outcome.status === "conflict") {
      return result(STATE.CONFLICT, {
        path,
        error: {
          code: outcome.reason || "unrecognized-record-structure",
          message: taskViews.RECORD_UNAVAILABLE_MESSAGE,
        },
      });
    }
    if (outcome.status === "upgraded" && outcome.content && outcome.content !== content) {
      await deps.vault.write(path, outcome.content);
      emit({ type: "record-task-list-migrated", path });
    }
    return result(STATE.SUCCESS, { path, status: outcome.status });
  }

  /**
   * Approved C3/C7 recurring-row exception: migrate the Tasks dashboard
   * region and record-page Tasks tabs from the legacy native Base embeds to
   * the shared ordered task list. Only recognized generated regions are
   * rewritten; unmatched structure is reported, never regenerated.
   */
  async function migrateSharedTaskLists() {
    let checked = 0;
    let upgraded = 0;
    /** @type {Array<{ path: string, reason: string }>} */
    const conflicts = [];
    if (await deps.vault.exists(taskViews.TASKS_PAGE_PATH)) {
      const content = await deps.vault.read(taskViews.TASKS_PAGE_PATH);
      const starts = content.split(taskViews.REGION_START).length - 1;
      const ends = content.split(taskViews.REGION_END).length - 1;
      if (starts !== 1 || ends !== 1) {
        conflicts.push({
          path: taskViews.TASKS_PAGE_PATH,
          reason: "malformed-or-duplicate-tasks-region",
        });
      } else {
        const state = taskViews.dashboardState(content);
        if (state.state !== "success") {
          conflicts.push({
            path: taskViews.TASKS_PAGE_PATH,
            reason:
              (state.error && state.error.code) || "malformed-or-duplicate-tasks-region",
          });
        } else if (!taskViews.hasTasksStateMarker(content)) {
          checked += 1;
          const replaced = taskViews.replaceRegion(content, state.selection);
          if (replaced.ok && replaced.content !== content) {
            await deps.vault.write(taskViews.TASKS_PAGE_PATH, /** @type {string} */ (replaced.content));
            upgraded += 1;
            emit({ type: "task-dashboard-migrated", path: taskViews.TASKS_PAGE_PATH });
          }
        }
      }
    }
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (NON_RECORD_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (
        !frontmatter ||
        !projectsModule.ENTITY_TYPES.includes(String(frontmatter.type || ""))
      ) {
        continue;
      }
      const content = await deps.vault.read(path);
      const outcome = await migrateEntityTaskList(path, frontmatter, content);
      checked += 1;
      if (outcome.status === "conflict") {
        conflicts.push({ path, reason: outcome.reason || "unrecognized-record-structure" });
        continue;
      }
      if (outcome.status === "upgraded" && outcome.content && outcome.content !== content) {
        await deps.vault.write(path, outcome.content);
        upgraded += 1;
        emit({ type: "record-task-list-migrated", path });
      }
    }
    return { state: STATE.SUCCESS, checked, upgraded, conflicts };
  }

  /**
   * Content-preserving startup upgrade (C7): entity pages gain the scoped
   * dashboard class, and the seeded Clients area gains the ticket-07 directory
   * embed when its known generated structure is recognized.
   */
  async function upgradeRecordPages() {
    const records = await projectFlow.upgradeRecordPages();
    const directory = await projectFlow.upgradeClientsDirectory();
    // Ticket 10's standalone area panel runs before 11's shared layout so a
    // pre-10 area page is first normalized to a recognized shape; the layout
    // migration then owns the final area composition. An already-migrated
    // area is skipped by both.
    const panels = await resourceFlow.upgradeAreaPanels();
    const areas = await areaFlow.upgradeAreaLayouts();
    // C7 for weekly records: written weeks that predate `review_progress` get
    // the eight stable keys unchecked; writing, existing progress, and a
    // malformed mapping are never overwritten (a malformed one is reported).
    const weekly = await weeklyReviewFlow.upgradeWeeklyReviewProgress();
    /**
     * The same rejected page can be reported by more than one migration; a
     * user-facing finding is one path plus one reason.
     * @type {Array<{ path: string, reason: string }>}
     */
    const conflicts = [];
    const seen = new Set();
    for (const conflict of (records.conflicts || [])
      .concat(directory.conflicts || [])
      .concat(panels.conflicts || [])
      .concat(areas.conflicts || [])
      .concat(weekly.conflicts || [])) {
      const key = String(conflict.path) + "|" + String(conflict.reason);
      if (seen.has(key)) continue;
      seen.add(key);
      conflicts.push(conflict);
    }
    return Object.assign({}, records, {
      checked:
        (records.checked || 0) +
        (directory.checked || 0) +
        (panels.checked || 0) +
        (areas.checked || 0) +
        (weekly.checked || 0),
      upgraded:
        (records.upgraded || 0) +
        (directory.upgraded || 0) +
        (panels.upgraded || 0) +
        (areas.upgraded || 0) +
        (weekly.upgraded || 0),
      conflicts,
    });
  }

  return {
    openPeriod,
    createRecord,
    changeTask,
    changeProject: projectFlow.changeProject,
    resolveOccurrence,
    pendingOutcomeOperations,
    taskListPlans,
    ensureTaskSegments,
    resolveTaskPath,
    query,
    subscribe,
    dispose,
    sweepPastDailyRegions,
    refreshTaskViews,
    migrateRecordPage,
    taskDashboardState,
    setTaskDashboardSelection,
    setTaskDashboardFilters,
    setPortfolioFilters,
    portfolioLayoutState,
    setPortfolioLayout,
    dashboardOpened,
    canonicalLink: taskSelectors.normalizeLink,
    recordViewState,
    setRecordViewTab,
    areaDashboardState,
    setAreaFilters,
    resourcesDashboardState,
    setResourcesFilters,
    archiveRecord: archiveFlow.archiveRecord,
    archiveBrowserState,
    setArchiveFilters,
    recordArchiveState,
    integrityFeedback,
    watchTaskFiles,
    listInitializedTaskPaths,
    observeRecurringEvent,
    startOutcomeObservation,
    syncOutcomes,
    outcomeEvidence,
    outcomeState,
    historySampleDay,
    historyTaskRow,
    upgradeDailySections,
    upgradeRecordPages,
    getWeeklyReview: weeklyReviewFlow.getWeeklyReview,
    setWeeklyReviewView: weeklyReviewFlow.setWeeklyReviewView,
    setReviewProgress: weeklyReviewFlow.setReviewProgress,
    fileNote: weeklyReviewFlow.fileNote,
    pendingNoteFilings: weeklyReviewFlow.pendingNoteFilings,
    resourceTypeOptions: weeklyReviewFlow.resourceTypeOptions,
    getCaptureMetadata,
    getPendingPeriod: (path) => deps.journal.getPeriod(path),
    newOperationId: () => uuid(),
    dailyPath: dailyPathFor,
    inspectInitialized,
    isArchivedPath: archive.isArchivedPath,
    STATE,
  };
}

module.exports = {
  createWorkflow,
  STATE,
  MARKER_PATTERN,
  LIVE_EMBED_PREFIX,
  TASKS_REGION_PATTERN,
  MISSING_HISTORY_REGION,
  HISTORY_REGION_PATTERN,
  REQUIRED_DAILY_SECTIONS,
  REQUIRED_WEEKLY_SECTIONS,
};
