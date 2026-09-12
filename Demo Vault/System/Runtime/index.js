"use strict";

const sidecar = require("./sidecar.js");
const { createWorkflow } = require("./workflow.js");
const { createJournal } = require("./journal.js");
const { createOutcomeStore } = require("./outcomes.js");
const { createHistoryStore, createHistoryRecorder } = require("./history.js");
const taskList = require("./taskList.js");
const weeklyReview = require("./weeklyReview.js");
const { createSerializer } = require("./serialize.js");
const taskViews = require("./taskViews.js");
const dates = require("./dates.js");

const RUNTIME_VERSION = "1.0.0";

/**
 * Post-execution validation bounds. Templater's hook runs ~1 ms after its own
 * write, before the metadata cache is rebuilt; 20 checks at 150 ms settle a
 * normal vault without holding the hook open.
 */
const VERIFY_ATTEMPTS = 20;
const VERIFY_DELAY_MS = 150;
/** Templater's user-template opener. A rendered note must contain none. */
const TEMPLATE_TOKEN = "<%";

/** @param {number} ms */
function sleepFor(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One runtime instance per vault. `initialize` loads the durable journal and
 * runs the startup maintenance (daily-history observation and freezing,
 * history-placeholder sweep, and view refresh) before resolving, so failures
 * are surfaced instead of leaving stale views. Task-file events re-run the
 * view refresh and schedule a history observation, coalesced and serialized.
 * `dispose` removes listeners, watchers, timers, and handler subscriptions.
 *
 * @param {import("./workflow.js").WorkflowDeps & {
 *   workspace?: {
 *     findContainingPath: (element: any) => string | null,
 *     onFileOpen?: (callback: (path: string) => unknown) => (() => void) | null
 *   },
 *   schedule?: (delayMs: number, callback: () => void) => unknown,
 *   cancelSchedule?: (handle: unknown) => void,
 *   sweepOnStart?: boolean,
 *   historyIntervalMs?: number,
 *   historyRecorder?: ReturnType<typeof import("./history.js").createHistoryRecorder>
 * }} deps
 */
function createRuntime(deps) {
  const journal =
    deps.journal ||
    createJournal({ vault: deps.vault, path: deps.paths.journalPath });
  const outcomes =
    deps.outcomes ||
    createOutcomeStore({
      vault: deps.vault,
      path: deps.paths.outcomesPath || "System/Data/outcomes.json",
      clock: deps.clock,
    });
  const history =
    deps.history ||
    createHistoryStore({
      vault: deps.vault,
      path: deps.paths.historyPath || "System/Data/history.json",
      clock: deps.clock,
    });
  const serializer = deps.serializer || createSerializer();
  const workflow = createWorkflow(
    Object.assign({}, deps, { journal, serializer, outcomes, history })
  );
  // Ticket 04 recorder: extends the same startup runtime. It observes the
  // shared daily selection whether or not the daily page is open, freezes
  // persisted past days before observing the current day, and consumes
  // workflow change events plus the periodic pass. `deps.schedule` supplies
  // the interval in the app; without it the host drives `historyTick`.
  const historyRecorder =
    deps.historyRecorder ||
    createHistoryRecorder({
      store: history,
      clock: deps.clock,
      sampleDay: (day) => workflow.historySampleDay(day),
      readTask: (taskId, occurrenceDate) => workflow.historyTaskRow(taskId, occurrenceDate),
      subscribe: (listener) => workflow.subscribe(listener),
      schedule: deps.schedule,
      cancelSchedule: deps.cancelSchedule,
      intervalMs: deps.historyIntervalMs,
      notify: deps.notify,
    });

  /** Repaint committed UI selections without waiting for Dataview's timer.
   * @template {{state?: string}} T
   * @param {Promise<T>} operation
   * @returns {Promise<T>}
   */
  async function presentSelection(operation) {
    const result = await operation;
    if (result && result.state === "success" && deps.announceTaskViewsRefreshed) {
      deps.announceTaskViewsRefreshed(true);
    }
    return result;
  }

  let initialized = false;
  let disposed = false;
  /** Stable dispose promise: repeated dispose calls (an already-disposed
   * runtime while the first drain is pending) return the same promise.
   * @type {Promise<void> | null} */
  let disposeDrain = null;
  /** @type {unknown} */
  let midnightHandle = null;
  /** @type {(() => void) | null} */
  let watchDisposer = null;
  /** @type {(() => void) | null} */
  let openDisposer = null;
  /** @type {(() => void) | null} */
  let outcomeDisposer = null;
  /** @type {unknown} */
  let refreshTimer = null;
  let refreshRunning = false;
  let refreshQueued = false;
  /** @type {{ at: string, sweep: unknown, sections: unknown, outcomes: unknown, views: unknown, error: string | null } | null} */
  let maintenance = null;

  /** @param {string} message */
  function maintenanceError(message) {
    maintenance = Object.assign(
      maintenance ||
        { at: deps.clock.timestamp(), sweep: null, sections: null, outcomes: null, views: null, error: null },
      { at: deps.clock.timestamp(), error: message }
    );
    if (typeof deps.notify === "function") {
      deps.notify("Vault maintenance failed: " + message);
    }
  }

  /** Refresh only the generated task views; failures are surfaced. */
  async function runViewRefresh() {
    if (disposed) return;
    if (refreshRunning) {
      refreshQueued = true;
      return;
    }
    refreshRunning = true;
    try {
      const published = await workflow.refreshTaskViews();
      maintenance = Object.assign(
        maintenance ||
          { at: deps.clock.timestamp(), sweep: null, sections: null, outcomes: null, views: null, error: null },
        { at: deps.clock.timestamp(), views: published }
      );
    } catch (error) {
      maintenanceError("views: " + (error && error.message ? error.message : String(error)));
    } finally {
      refreshRunning = false;
      if (refreshQueued) {
        refreshQueued = false;
        scheduleViewRefresh();
      }
    }
  }

  /** Coalesce bursts of file events into one refresh. */
  function scheduleViewRefresh() {
    if (disposed) return;
    if (refreshTimer != null) {
      refreshQueued = true;
      return;
    }
    if (!deps.schedule) {
      void runViewRefresh();
      return;
    }
    refreshTimer = deps.schedule(300, () => {
      refreshTimer = null;
      void runViewRefresh();
    });
  }

  /**
   * Startup and rollover maintenance: record the current day's observations
   * (freezing persisted past days first), then freeze past daily regions and
   * regenerate the native view allowlists. Failures are recorded and
   * surfaced, never swallowed.
   */
  async function runMaintenance() {
    /** @type {{ at: string, history: any, sweep: unknown, sections: unknown, outcomes: unknown, records: unknown, views: unknown, error: string | null }} */
    const result = {
      at: deps.clock.timestamp(),
      history: null,
      sweep: null,
      sections: null,
      outcomes: null,
      records: null,
      views: null,
      error: null,
    };
    // History observation runs after freezing persisted past days. A failed
    // sample is surfaced as a maintenance error instead of being swallowed.
    try {
      result.history = await historyRecorder.tick();
      if (result.history && result.history.state === "sample-unavailable") {
        const detail =
          result.history.error && result.history.error.message
            ? result.history.error.message
            : "sample unavailable";
        const message = "history: " + detail;
        result.error = result.error ? result.error + "; " + message : message;
      }
    } catch (error) {
      const message = "history: " + (error && error.message ? error.message : String(error));
      result.error = result.error ? result.error + "; " + message : message;
    }
    if (deps.sweepOnStart !== false) {
      try {
        result.sweep = await workflow.sweepPastDailyRegions();
      } catch (error) {
        result.error = "sweep: " + (error && error.message ? error.message : String(error));
      }
      try {
        result.sections = await workflow.upgradeDailySections();
      } catch (error) {
        const message = "sections: " + (error && error.message ? error.message : String(error));
        result.error = result.error ? result.error + "; " + message : message;
      }
    }
    try {
      result.outcomes = await workflow.syncOutcomes();
    } catch (error) {
      const message = "outcomes: " + (error && error.message ? error.message : String(error));
      result.error = result.error ? result.error + "; " + message : message;
    }
    // Content-preserving presentation upgrade for existing project/area
    // records (C7): a reload applies the scoped dashboard class without
    // touching authored fields or body.
    try {
      result.records = await workflow.upgradeRecordPages();
    } catch (error) {
      const message = "records: " + (error && error.message ? error.message : String(error));
      result.error = result.error ? result.error + "; " + message : message;
    }
    try {
      result.views = await workflow.refreshTaskViews();
    } catch (error) {
      const message = "views: " + (error && error.message ? error.message : String(error));
      result.error = result.error ? result.error + "; " + message : message;
    }
    maintenance = result;
    if (result.error) maintenanceError(result.error);
    return result;
  }

  /** @param {Date} now */
  function msUntilNextMidnight(now) {
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2, 0);
    return Math.max(1000, next.getTime() - now.getTime());
  }

  function scheduleMidnightSweep() {
    if (disposed || !deps.schedule) return;
    midnightHandle = deps.schedule(msUntilNextMidnight(deps.clock.now()), async () => {
      if (disposed) return;
      await runMaintenance();
      scheduleMidnightSweep();
    });
  }

  const api = {
    version: RUNTIME_VERSION,
    dates,
    async initialize() {
      if (initialized) return api;
      await journal.load();
      await outcomes.load();
      await history.load();
      initialized = true;
      watchDisposer = workflow.watchTaskFiles
        ? workflow.watchTaskFiles(() => {
            scheduleViewRefresh();
            historyRecorder.onEvent({ type: "views-refreshed" });
          })
        : null;
      // C5: context filters default to none per dashboard open. The native
      // leaf-open signal resets them without touching Dataview redraws or
      // filter actions; the selected tab stays in the page region.
      openDisposer =
        deps.workspace && typeof deps.workspace.onFileOpen === "function"
          ? deps.workspace.onFileOpen((path) => workflow.dashboardOpened(path))
          : null;
      try {
        outcomeDisposer = workflow.startOutcomeObservation();
      } catch (error) {
        maintenanceError(
          "outcomes: " + (error && error.message ? error.message : String(error))
        );
      }
      // One recorder instance per runtime: `start` is idempotent, and
      // `dispose` removes the subscription and timers so a reloaded instance
      // cannot double-observe.
      historyRecorder.start();
      await runMaintenance();
      scheduleMidnightSweep();
      return api;
    },
    dispose() {
      if (disposeDrain) return disposeDrain;
      disposed = true;
      initialized = false;
      if (midnightHandle != null && deps.cancelSchedule) {
        deps.cancelSchedule(midnightHandle);
      }
      midnightHandle = null;
      if (refreshTimer != null && deps.cancelSchedule) {
        deps.cancelSchedule(refreshTimer);
      }
      refreshTimer = null;
      if (watchDisposer) {
        watchDisposer();
        watchDisposer = null;
      }
      if (openDisposer) {
        openDisposer();
        openDisposer = null;
      }
      if (outcomeDisposer) {
        outcomeDisposer();
        outcomeDisposer = null;
      }
      // Drain pending history writes so a replacement runtime cannot race an
      // old instance's persistence. The promise is cached so repeat calls
      // (including one made while this drain is pending) return the same one.
      const historyDrain = historyRecorder.stop();
      workflow.dispose();
      disposeDrain = Promise.resolve(historyDrain).then(
        () => undefined,
        () => undefined
      );
      return disposeDrain;
    },
    isDisposed() {
      return disposed;
    },
    openPeriod: workflow.openPeriod,
    createRecord: workflow.createRecord,
    changeTask: workflow.changeTask,
    changeProject: workflow.changeProject,
    resolveOccurrence: workflow.resolveOccurrence,
    query: workflow.query,
    subscribe: workflow.subscribe,
    sweepPastDailyRegions: workflow.sweepPastDailyRegions,
    refreshTaskViews: workflow.refreshTaskViews,
    scheduleViewRefresh,
    listInitializedTaskPaths: workflow.listInitializedTaskPaths,
    upgradeDailySections: workflow.upgradeDailySections,
    upgradeRecordPages: workflow.upgradeRecordPages,
    getCaptureMetadata: workflow.getCaptureMetadata,
    runMaintenance,
    getMaintenance: () => maintenance,
    getPendingPeriod: workflow.getPendingPeriod,
    getTaskDashboard: (pagePath) => workflow.taskDashboardState(pagePath),
    setTaskDashboard: (pagePath, selection) =>
      presentSelection(workflow.setTaskDashboardSelection(pagePath, selection)),
    setTaskDashboardFilters: (pagePath, filters) =>
      presentSelection(workflow.setTaskDashboardFilters(pagePath, filters)),
    setPortfolioFilters: (pagePath, filters) =>
      workflow.setPortfolioFilters(pagePath, filters),
    getPortfolioLayout: (pagePath) => workflow.portfolioLayoutState(pagePath),
    setPortfolioLayout: (pagePath, layout) =>
      workflow.setPortfolioLayout(pagePath, layout),
    dashboardOpened: (pagePath) => workflow.dashboardOpened(pagePath),
    canonicalLink: (value) => workflow.canonicalLink(value),
    recordTasksListBlock: () => taskViews.recordTasksListBlock(),
    migrateRecordPage: (pagePath) => workflow.migrateRecordPage(pagePath),
    getRecordView: (pagePath) => workflow.recordViewState(pagePath),
    setRecordTab: (pagePath, tabId) => presentSelection(workflow.setRecordViewTab(pagePath, tabId)),
    getAreaDashboard: (pagePath) => workflow.areaDashboardState(pagePath),
    setAreaFilters: (pagePath, filters) => workflow.setAreaFilters(pagePath, filters),
    getResourcesDashboard: (pagePath) => workflow.resourcesDashboardState(pagePath),
    setResourcesFilters: (pagePath, filters) => workflow.setResourcesFilters(pagePath, filters),
    archiveRecord: (input) => workflow.archiveRecord(input),
    getArchiveBrowser: (pagePath) => workflow.archiveBrowserState(pagePath),
    setArchiveFilters: (pagePath, filters) => workflow.setArchiveFilters(pagePath, filters),
    getRecordArchiveState: (pagePath) => workflow.recordArchiveState(pagePath),
    isArchivedPath: (path) => workflow.isArchivedPath(path),
    integrityFeedback: () => workflow.integrityFeedback(),
    outcomeEvidence: (filter) => workflow.outcomeEvidence(filter),
    outcomeState: (taskId) => workflow.outcomeState(taskId),
    syncOutcomes: () => workflow.syncOutcomes(),
    outcomesPath: outcomes.path,
    historyPath: history.path,
    historyDay: (day) => history.readDay(day),
    historyDays: () => history.listDays(),
    historyStats: () => history.stats(),
    historyTick: () => historyRecorder.tick(),
    taskListModel: taskList,
    taskListPlans: (input) => workflow.taskListPlans(input),
    getWeeklyReview: (pagePath) => workflow.getWeeklyReview(pagePath),
    setWeeklyReviewView: (pagePath, selection) =>
      presentSelection(workflow.setWeeklyReviewView(pagePath, selection)),
    setReviewProgress: (input) => workflow.setReviewProgress(input),
    fileNote: (input) => workflow.fileNote(input),
    pendingNoteFilings: () => workflow.pendingNoteFilings(),
    resourceTypeOptions: () => workflow.resourceTypeOptions(),
    initialReviewProgress: () => weeklyReview.initializeReviewProgress(null),
    ensureTaskSegments: (plans) => workflow.ensureTaskSegments(plans),
    resolveTaskPath: (taskId) => workflow.resolveTaskPath(taskId),
    pendingOutcomeOperations: () => workflow.pendingOutcomeOperations(),
    taskTabs: () => taskViews.TASK_TABS,
    taskTabSelection: (tabId) => taskViews.tabSelection(tabId),
    dashboardArchivedSelection: (activeFilterIds) =>
      taskViews.dashboardArchivedSelection(activeFilterIds),
    taskArchivedSelection: (filterIds) => taskViews.archivedSelection(filterIds),
    toggleTaskArchivedFilter: (filterId, filterIds) =>
      taskViews.toggleArchivedFilter(filterId, filterIds),
    inspectInitialized: workflow.inspectInitialized,
    /**
     * Record that template processing completed for a record: the sidecar
     * readiness proof is written only here, at the end of the template, and
     * canonical generated regions are seeded so reads stay logical.
     * @param {{ kind: string, recordId: string, day?: string, timezone?: string }} input
     */
    async initializeDocument(input) {
      if (!deps.sidecar || typeof deps.sidecar.initializeDocument !== "function") return false;
      await deps.sidecar.initializeDocument(input);
      return true;
    },
    /**
     * Validate the final physical template output before the post-execution
     * hook records readiness.
     *
     * Templater fires that hook about 1 ms after its own write, while Obsidian
     * has invalidated but not yet rebuilt the metadata cache, so a single
     * `getFrontmatter` read can return null for a correctly rendered file. This
     * waits, bounded, for the cache to settle while requiring the persisted
     * bytes themselves to be complete: no unrendered template tokens, and the
     * expected record identity and type. A definitively different identity now
     * fails immediately; a file that stays unreadable, tokened or unseen by the
     * cache fails after the bound, so readiness is never recorded early. An
     * adapter without a byte reader fails closed: it is a broken adapter, not a
     * degraded mode, and readiness is never derived from the cache alone.
     * @param {{ kind: string, recordId: string, path: string }} input
     * @param {{ attempts?: number, delayMs?: number }} [options]
     */
    async verifyTemplateOutput(input, options) {
      const path = String(input.path || "");
      const expectedId = String(input.recordId == null ? "" : input.recordId);
      const expectedKind = String(input.kind || "");
      if (!path || !expectedId || !expectedKind) return false;
      if (typeof deps.vault.exists !== "function" || !(await deps.vault.exists(path))) return false;
      const attempts = Math.max(1, Number(options && options.attempts) || VERIFY_ATTEMPTS);
      const delayMs = Math.max(
        0,
        Number(options && options.delayMs != null ? options.delayMs : VERIFY_DELAY_MS)
      );
      const canRead = typeof deps.vault.read === "function";
      // `read` is required by the shared workflow's vault adapter; a missing
      // reader is a broken adapter, not a supported degraded mode. Never fall
      // back to cache-only readiness.
      if (!canRead) return false;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (attempt > 0) await sleepFor(delayMs);
        // The persisted bytes are the source of truth for identity and
        // rendered-ness; the metadata cache only has to agree before marking.
        let rawReady = false;
        let raw = null;
        try {
          raw = await deps.vault.read(path);
        } catch (error) {
          raw = null;
        }
        if (typeof raw === "string") {
          try {
            const physical = sidecar.splitContent(raw).physical;
            if (!physical.includes(TEMPLATE_TOKEN)) {
              const id = String(sidecar.extractFrontmatterId(raw) || "");
              const type = String(sidecar.extractFrontmatterType(raw) || "");
              if (id && id !== expectedId) return false;
              if (type && type !== expectedKind) return false;
              rawReady = id === expectedId && type === expectedKind;
            }
          } catch (error) {
            rawReady = false;
          }
        }
        if (!rawReady) continue;
        const frontmatter = await deps.vault.getFrontmatter(path);
        if (
          frontmatter &&
          String(frontmatter.id == null ? "" : frontmatter.id) === expectedId &&
          String(frontmatter.type || "") === expectedKind
        ) {
          return true;
        }
      }
      return false;
    },
    /**
     * Record immutable creation metadata from the operation plan, before the
     * template render. This is not readiness; only the marker is readiness.
     * @param {{ kind: string, recordId: string, day?: string, timezone?: string }} input
     */
    async recordCreation(input) {
      if (!deps.sidecar || typeof deps.sidecar.recordCreation !== "function") return false;
      await deps.sidecar.recordCreation(input);
      return true;
    },
    /**
     * Strip internal creation metadata and empty optional demo fields from a
     * capture's frontmatter before it is serialized into the note.
     * @param {Record<string, unknown>} fields
     * @param {string} kind
     */
    captureFields(fields, kind) {
      const cleaned = Object.assign({}, fields);
      delete cleaned.created_day;
      delete cleaned.created_timezone;
      return sidecar.stripEmptyOptionalFields(cleaned, kind);
    },
    today: () => deps.clock.day(),
    dailyPath: (day) => workflow.dailyPath(day),
    containingPath: (element) =>
      deps.workspace && typeof deps.workspace.findContainingPath === "function"
        ? deps.workspace.findContainingPath(element)
        : null,
    newOperationId: () => workflow.newOperationId(),
    notify(message) {
      if (typeof deps.notify === "function") deps.notify(message);
    },
    STATE: workflow.STATE,
  };
  return api;
}

module.exports = { createRuntime, RUNTIME_VERSION };
