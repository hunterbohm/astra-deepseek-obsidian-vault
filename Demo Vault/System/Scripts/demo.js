"use strict";

/**
 * Templater user script. Loads the shared vault runtime through vault APIs and
 * exposes the small helpers the Daily/Task/startup templates call. One runtime
 * instance exists per vault; a failed initialization leaves no pending promise,
 * and a replaced instance starts a fresh daily opener.
 *
 * The runtime modules are plain CommonJS files under System/Runtime and are
 * evaluated here with a tiny module loader, because user scripts cannot
 * resolve the Obsidian module by name.
 */

const RUNTIME_ROOT = "System/Runtime";
const RUNTIME_VERSION_EXPECTED = "1.0.0";
const RUNTIME_MODULES = [
  "ids.js",
  "dates.js",
  "metadata.js",
  "schemas.js",
  "archive.js",
  "recurrence.js",
  "history.js",
  "outcomes.js",
  "taskSelectors.js",
  "taskViews.js",
  "sidecar.js",
  "serialize.js",
  "journal.js",
  "views.js",
  "taskList.js",
  "notes.js",
  "meetings.js",
  "portfolio.js",
  "projects.js",
  "areas.js",
  "resources.js",
  "archiveRecords.js",
  "weeklyReview.js",
  "weeklyReviewViews.js",
  "noteFiling.js",
  "weeklyReviewFlow.js",
  "workflow.js",
  "index.js",
  "adapters/obsidian.js",
];

/** @param {string} fromRel @param {string} request */
function resolveRelative(fromRel, request) {
  if (!request.startsWith(".")) {
    throw new Error("Unsupported runtime require: " + request);
  }
  const baseDir = fromRel.includes("/") ? fromRel.slice(0, fromRel.lastIndexOf("/")) : "";
  const parts = (baseDir ? baseDir.split("/") : []).concat(request.split("/"));
  const out = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  let key = out.join("/");
  if (!key.endsWith(".js")) key += ".js";
  return key;
}

/** @param {any} app */
async function loadRuntimeModules(app) {
  /** @type {Map<string, string>} */
  const sources = new Map();
  for (const rel of RUNTIME_MODULES) {
    sources.set(rel, await app.vault.adapter.read(RUNTIME_ROOT + "/" + rel));
  }
  /** @type {Map<string, { exports: any }>} */
  const modules = new Map();

  /** @param {string} key */
  function requireModule(key) {
    if (!sources.has(key)) throw new Error("Runtime module not found: " + key);
    if (!modules.has(key)) {
      const module = { exports: {} };
      modules.set(key, module);
      const wrapper = new Function("require", "module", "exports", sources.get(key));
      wrapper((request) => requireModule(resolveRelative(key, request)), module, module.exports);
    }
    return modules.get(key).exports;
  }

  return { requireModule };
}

/**
 * Wait for the workspace layout and required plugins before the runtime is
 * initialized. Templater runs startup templates on layout ready; this is the
 * explicit readiness gate for lazy loads as well.
 * @param {any} app
 * @param {number} timeoutMs
 */
async function waitForAppReady(app, timeoutMs) {
  const required = [
    "tasknotes",
    "periodic-notes",
    "templater-obsidian",
    "quickadd",
    "dataview",
  ];
  const started = Date.now();
  let layoutReady = true;
  if (app.workspace && typeof app.workspace.onLayoutReady === "function") {
    layoutReady = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      app.workspace.onLayoutReady(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }
  for (;;) {
    const missing = required.filter((id) => !app.plugins.plugins[id]);
    if (missing.length === 0 && layoutReady) {
      return { waitedMs: Date.now() - started, missing: [], layoutReady };
    }
    if (Date.now() - started > timeoutMs) {
      return { waitedMs: Date.now() - started, missing, layoutReady };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** @param {any} app */
async function buildRuntime(app) {
  const { requireModule } = await loadRuntimeModules(app);
  const adapters = requireModule("adapters/obsidian.js").createObsidianAdapters({
    app,
    moment: window.moment,
    notice: window.Notice,
    sidecarPath: "System/Data/notes.json",
  });
  const indexModule = requireModule("index.js");
  const runtime = indexModule.createRuntime({
    vault: adapters.vault,
    clock: adapters.clock,
    plugins: adapters.plugins,
    workspace: adapters.workspace,
    sidecar: adapters.sidecar,
    watch: adapters.watcher.watchTaskFiles,
    paths: {
      dailyFolder: "Planning/Daily",
      weeklyFolder: "Planning/Weekly",
      taskFolder: "Planning/Tasks",
      projectsFolder: "Projects",
      areasFolder: "Areas",
      clientsFolder: "Relationships/Clients",
      contactsFolder: "Relationships/Contacts",
      meetingsFolder: "Relationships/Meetings",
      archiveFolder: "Archive",
      journalPath: "System/Data/operations.json",
      outcomesPath: "System/Data/outcomes.json",
      historyPath: "System/Data/history.json",
      inboxFolder: "Inbox",
      journalFolder: "Journal",
      resourcesFolder: "Resources",
    },
    captureChoices: {
      note: "Create Inbox Note file",
      journal: "Create Journal Fragment file",
      project: "Create Project file",
      area: "Create Area file",
      client: "Create Client file",
      contact: "Create Contact file",
      resource: "Create Resource file",
      meeting: "Create Meeting file",
    },
    notify(message) {
      if (window.Notice) new window.Notice(message);
      else console.warn("[demo]", message);
    },
    schedule(delayMs, callback) {
      return window.setTimeout(callback, delayMs);
    },
    announceTaskViewsRefreshed(interactive = false) {
      // Public Dataview refresh event: Dataview re-runs its blocks and owns
      // the per-block component disposal, so old Base views are not retained.
      // A short re-entry guard bounds event storms from cascading writes.
      const state = /** @type {any} */ (window.demoVault = window.demoVault || {});
      if (!interactive && state.taskViewsAnnounceAt && Date.now() - state.taskViewsAnnounceAt < 250) return;
      state.taskViewsAnnounceAt = Date.now();
      if (interactive) {
        // A region rewrite can replace the Markdown embed after the immediate
        // refresh. Repaint that newly mounted block once as well; rapid clicks
        // share one trailing refresh rather than waiting for Dataview's timer.
        if (state.interactiveRepaintTimer) window.clearTimeout(state.interactiveRepaintTimer);
        state.interactiveRepaintTimer = window.setTimeout(() => {
          state.interactiveRepaintTimer = null;
          repaintDataviewViews(app);
        }, 75);
      }
      if (repaintDataviewViews(app)) return;
      // Last-resort event for a bundle without the commands; it is Dataview's
      // own event and is harmless when the revision gate ignores it.
      try {
        if (app.workspace && typeof app.workspace.trigger === "function") {
          app.workspace.trigger("dataview:refresh-views");
        }
      } catch (error) {
        // Dataview may be unavailable; nothing else to repaint.
      }
    },
    cancelSchedule(handle) {
      window.clearTimeout(handle);
    },
  });
  return { runtime, version: indexModule.RUNTIME_VERSION };
}

/** @param {any} app */
async function ensureRuntime(app) {
  const state = /** @type {any} */ (window.demoVault = window.demoVault || {});
  if (state.runtime && !state.runtime.isDisposed() && state.runtimeVersion === RUNTIME_VERSION_EXPECTED) {
    return state.runtime;
  }
  if (state.pending) return state.pending;
  const attempt = (async () => {
    try {
      if (state.runtime && state.runtime.dispose) {
        // Dispose drains any pending history persistence before a replacement
        // runtime is built.
        await state.runtime.dispose();
      }
    } catch (error) {
      // Previous instance already gone.
    }
    // A replaced runtime gets its own daily opener.
    state.openerScheduled = false;
    const boot = await waitForAppReady(app, 15000);
    if (!boot.layoutReady || boot.missing.length > 0) {
      // Boot never became ready: fail initialization so the cleared pending
      // promise can retry, instead of wiring a runtime against missing plugins.
      const error = new Error(
        "Vault not ready: layout=" +
          boot.layoutReady +
          " missingPlugins=" +
          boot.missing.join(",")
      );
      /** @type {any} */ (error).boot = boot;
      throw error;
    }
    state.log = state.log || [];
    state.log.push({
      at: Date.now(),
      event: "startup-app-ready",
      waitedMs: boot.waitedMs,
      missingPlugins: boot.missing,
    });
    const built = await buildRuntime(app);
    await built.runtime.initialize();
    state.runtime = built.runtime;
    state.runtimeVersion = built.version;
    state.instanceCount = (state.instanceCount || 0) + 1;
    state.pending = null;
    return built.runtime;
  })();
  state.pending = attempt.catch((error) => {
    // Clear the failed attempt so a repaired dependency can retry.
    state.pending = null;
    state.runtime = null;
    throw error;
  });
  return state.pending;
}

/**
 * Schedule the daily opener for a runtime instance. The callback re-checks the
 * live instance so a disposed/replaced runtime's opener can never run.
 * @param {any} runtime
 * @param {{ runtime: any, log: Array<Record<string, unknown>> }} state
 * @param {{ setTimer: (fn: () => void, delayMs: number) => unknown, delayMs?: number }} deps
 */
function scheduleOpener(runtime, state, deps) {
  const delayMs = deps.delayMs === undefined ? 500 : deps.delayMs;
  deps.setTimer(async () => {
    const vaultState = /** @type {any} */ (window.demoVault);
    if (vaultState.runtime !== runtime || runtime.isDisposed()) {
      state.log.push({ at: Date.now(), event: "opener-skipped-stale-runtime" });
      return;
    }
    state.log.push({ at: Date.now(), event: "opener-start" });
    try {
      const result = await runtime.openPeriod("daily", runtime.today(), { open: true });
      state.log.push({ at: Date.now(), event: "opener-done", state: result.state });
    } catch (error) {
      state.log.push({
        at: Date.now(),
        event: "opener-error",
        message: error && error.message ? error.message : String(error),
      });
    }
  }, delayMs);
}

/**
 * Shared derived repair feedback renderer. Findings come from the runtime's
 * task read model on every render; nothing is persisted. Renders nothing when
 * there is nothing to repair, so a broken, duplicate, or uninitialized record
 * is never confused with a genuinely empty view.
 * @param {any} dv
 * @param {any} runtime
 */
async function renderIntegrity(dv, runtime) {
  const report = await runtime.integrityFeedback();
  if (!report || !Array.isArray(report.items) || report.items.length === 0) return;
  const box = dv.container.createDiv({ cls: "demo-integrity" });
  box.createEl("p", {
    text: report.count === 1 ? "1 record needs review." : report.count + " records need review.",
  });
  const list = box.createEl("ul");
  for (const item of report.items) {
    const entry = list.createEl("li");
    const links = Array.isArray(item.links) ? item.links : [];
    links.forEach((link, index) => {
      if (index > 0) entry.createSpan({ text: ", " });
      const anchor = entry.createEl("a", {
        text: link.title || link.path,
        cls: "internal-link",
        href: link.path,
      });
      anchor.dataset.href = link.path;
      anchor.addEventListener("click", (event) => {
        event.preventDefault();
        dv.app.workspace.openLinkText(link.path, "", false);
      });
    });
    if (links.length > 0) entry.createSpan({ text: " — " });
    entry.createSpan({ text: item.message });
  }
}

/**
 * Repaint open Dataview blocks through Dataview's own registered command.
 * `dataview-force-refresh-views` bumps Dataview's index revision internally
 * and lets each mounted block re-render in place: native retry proved it
 * repaints with zero file-open and zero active-leaf-change events. The scoped
 * `dataview-rebuild-current-view` command is deliberately not used: it
 * rebuilds the active view, which fires active-leaf-change (Obsidian's native
 * open path) and resets the accepted dashboard context filters. We never
 * touch the index or the view ourselves.
 * @param {any} obsidianApp
 * @returns {string} the command id accepted, or "" when none is available
 */
function repaintDataviewViews(obsidianApp) {
  const commands = obsidianApp && obsidianApp.commands;
  if (!commands || typeof commands.executeCommandById !== "function") return "";
  const id = "dataview:dataview-force-refresh-views";
  const registry =
    commands.commands && typeof commands.commands === "object" ? commands.commands : null;
  if (registry && !registry[id]) return "";
  try {
    // A false return means the command was found but did not run: that is
    // unsupported here, never a claimed repaint.
    return commands.executeCommandById(id) === true ? id : "";
  } catch (error) {
    return "";
  }
}

const helpers = {
  ensureRuntime,
  waitForAppReady,
  scheduleOpener,
  renderIntegrity,

  /** @param {{ sourcePath?: string | null, sourceId?: string | null }} context */
  setCaptureContext(context) {
    const state = /** @type {any} */ (window.demoVault = window.demoVault || {});
    state.pendingCapture = Object.assign({ at: Date.now() }, context);
  },

  /**
   * Shared client-contact choice for every contextual creation route (C6).
   * No related contacts allows company-only creation, one is selected
   * automatically, and several require the user to choose one or more. A
   * dismissed suggester cancels the creation cleanly (the caller returns
   * without dispatching). Returned links are supplied to the shared workflow,
   * which re-validates them against the source client.
   * @param {{ suggester: (labels: string[], values: any[], placeholder?: string) => Promise<any>, yesNoPrompt?: (label: string, description?: string) => Promise<boolean> }} quickAddApi
   * @param {Array<{ link: string, title?: unknown, role?: string | null }>} relatedContacts
   * @returns {Promise<{ contacts: string[], cancelled: boolean }>}
   */
  async pickContacts(quickAddApi, relatedContacts) {
    const related = Array.isArray(relatedContacts) ? relatedContacts : [];
    if (related.length === 0) return { contacts: [], cancelled: false };
    if (related.length === 1) {
      return { contacts: [String(related[0].link)], cancelled: false };
    }
    /** @type {string[]} */
    const chosen = [];
    const remaining = related.slice();
    for (;;) {
      const labels = remaining.map((entry) => {
        const title = String(entry.title || entry.link);
        return entry.role ? title + " \u00b7 " + String(entry.role) : title;
      });
      const selection = await quickAddApi.suggester(
        labels,
        remaining.map((entry) => entry.link),
        chosen.length === 0 ? "Contact" : "Add another contact"
      );
      if (selection === undefined || selection === null) {
        return { contacts: [], cancelled: true };
      }
      chosen.push(String(selection));
      const index = remaining.findIndex((entry) => String(entry.link) === String(selection));
      if (index >= 0) remaining.splice(index, 1);
      if (remaining.length === 0) break;
      if (typeof quickAddApi.yesNoPrompt !== "function") break;
      const more = await quickAddApi.yesNoPrompt("Add another contact?", "");
      if (more !== true) break;
    }
    return { contacts: chosen, cancelled: false };
  },

  /** @returns {{ sourcePath?: string | null, sourceId?: string | null } | null} */
  consumeCaptureContext() {
    const state = /** @type {any} */ (window.demoVault);
    if (!state || !state.pendingCapture) return null;
    const context = state.pendingCapture;
    state.pendingCapture = null;
    return context;
  },

  /**
   * Startup entry: initialize the runtime, schedule the daily opener once, and
   * return immediately. It must not await a newly created note's Templater
   * render while holding startup-template execution.
   * @param {any} tp
   */
  async startup(tp) {
    const state = /** @type {any} */ (window.demoVault = window.demoVault || {});
    state.log = state.log || [];
    const app = tp.app;
    let runtime;
    try {
      runtime = await ensureRuntime(app);
    } catch (error) {
      state.log.push({
        at: Date.now(),
        event: "startup-runtime-error",
        message: error && error.message ? error.message : String(error),
      });
      return "";
    }
    state.log.push({ at: Date.now(), event: "startup-runtime-ready" });
    if (state.openerScheduled) {
      state.log.push({ at: Date.now(), event: "startup-reentrant-skipped" });
      return "";
    }
    state.openerScheduled = true;
    state.log.push({ at: Date.now(), event: "startup-returning" });
    scheduleOpener(runtime, state, { setTimer: (fn, delayMs) => window.setTimeout(fn, delayMs) });
    return "";
  },

  /**
   * Period template helper: read initialization values from the pending
   * operation journal keyed by the exact target path and serialize the
   * identity/creation metadata with Obsidian's YAML inside the single native
   * Templater render.
   * @param {any} tp
   */
  async periodMeta(tp) {
    const runtime = await ensureRuntime(tp.app);
    const path = tp.file.path(true);
    const period = await runtime.getPendingPeriod(path);
    if (!period) {
      throw new Error(
        "Initialization incomplete: no pending period operation for " + path
      );
    }
    const obsidian = tp.obsidian;
    if (!obsidian || typeof obsidian.stringifyYaml !== "function") {
      throw new Error("Initialization incomplete: Obsidian YAML is unavailable.");
    }
    if (period.kind === "weekly") {
      // Creation day stays distinct from the reviewed week: week_start is the
      // Sunday identity, daily links the day the record was created.
      const weekStart = String(period.week_start || period.date);
      const title = runtime.dates.formatWeekRange(weekStart);
      // The daily link uses the path the daily dependency actually ensured; a
      // moved/repair daily must not be linked at a non-existent canonical path.
      const dailyPath = String(
        period.daily_path || runtime.dailyPath(period.created_day)
      ).replace(/\.md$/i, "");
      // C8: a written week starts with the eight stable checklist keys
      // unchecked. An older runtime without the helper leaves the field out;
      // the C7 upgrade then initializes it on the next record upgrade.
      const reviewProgress =
        typeof runtime.initialReviewProgress === "function"
          ? runtime.initialReviewProgress()
          : null;
      await runtime.recordCreation({
        kind: "weekly",
        recordId: String(period.recordId),
        day: String(period.created_day),
        timezone: String(period.created_timezone),
      });
      const frontmatterYaml = obsidian.stringifyYaml({
        id: period.recordId,
        type: "weekly",
        title,
        week_start: weekStart,
        dateCreated: period.dateCreated,
        daily: "[[" + dailyPath + "]]",
        ...(reviewProgress ? { review_progress: reviewProgress } : {}),
        cssclasses: ["demo-weekly"],
      });
      return {
        title,
        recordId: period.recordId,
        kind: "weekly",
        weekStart,
        weekEnd: runtime.dates.addDays(weekStart, 6),
        frontmatterYaml,
      };
    }
    await runtime.recordCreation({
      kind: "daily",
      recordId: String(period.recordId),
      day: String(period.created_day),
      timezone: String(period.created_timezone),
    });
    const frontmatterYaml = obsidian.stringifyYaml({
      id: period.recordId,
      type: "daily",
      title: period.date,
      date: period.date,
      dateCreated: period.dateCreated,
      cssclasses: ["demo-daily"],
    });
    return {
      title: period.date,
      recordId: period.recordId,
      kind: "daily",
      prevDate: runtime.dates.addDays(period.date, -1),
      nextDate: runtime.dates.addDays(period.date, 1),
      frontmatterYaml,
    };
  },

  /**
   * Note/fragment/project/area/client/contact template helper: read the
   * pending capture plan keyed by the exact target path and serialize the
   * identity/creation metadata (plus relationship fields where supplied) with
   * Obsidian's YAML inside the single native render. Throws when no capture
   * operation owns this path, so a stray or duplicate creation fails instead
   * of inventing metadata.
   * @param {any} tp
   * @param {"note" | "journal" | "project" | "area" | "client" | "contact" | "resource" | "meeting"} kind
   */
  async captureMeta(tp, kind) {
    const runtime = await ensureRuntime(tp.app);
    const path = tp.file.path(true);
    const context = await runtime.getCaptureMetadata(path, kind);
    if (!context) {
      throw new Error(
        "Initialization incomplete: no pending capture operation for " + path
      );
    }
    const obsidian = tp.obsidian;
    if (!obsidian || typeof obsidian.stringifyYaml !== "function") {
      throw new Error("Initialization incomplete: Obsidian YAML is unavailable.");
    }
    await runtime.recordCreation({
      kind,
      recordId: String(context.recordId),
      day: String(context.plan.created_day || ""),
      timezone: String(context.plan.created_timezone || ""),
    });
    const frontmatterYaml = obsidian.stringifyYaml(runtime.captureFields(context.fields, kind));
    return {
      title: context.plan.title,
      recordId: context.recordId,
      frontmatterYaml,
    };
  },

  /**
   * Record/meeting template helper: the exact shared task-list composition
   * block the runtime recognizes, so new pages render through the shared
   * ordered list immediately instead of a legacy native Base embed.
   * @param {any} tp
   */
  async sharedTaskListBlock(tp) {
    const runtime = await ensureRuntime(tp.app);
    return runtime.recordTasksListBlock();
  },

  /**
   * Marker helper. The marker is assembled from parts so the source template
   * never contains the rendered comment.
   * @param {any} tp
   * @param {"daily" | "weekly" | "task" | "note" | "journal" | "project" | "area" | "client" | "contact" | "resource" | "meeting"} kind
   */
  async marker(tp, kind) {
    const runtime = await ensureRuntime(tp.app);
    let recordId = null;
    if (kind === "daily" || kind === "weekly") {
      const period = await runtime.getPendingPeriod(tp.file.path(true));
      recordId = period && period.recordId ? period.recordId : null;
    } else if (
      kind === "note" ||
      kind === "journal" ||
      kind === "project" ||
      kind === "area" ||
      kind === "client" ||
      kind === "contact" ||
      kind === "resource" ||
      kind === "meeting"
    ) {
      const context = await runtime.getCaptureMetadata(tp.file.path(true), kind);
      recordId = context && context.recordId ? context.recordId : null;
    } else {
      const frontmatter = tp.frontmatter || {};
      recordId = frontmatter.id || null;
    }
    if (!recordId) {
      throw new Error("Initialization incomplete: no record identity for " + tp.file.path(true));
    }
    const path = tp.file.path(true);
    const hooks = tp.hooks;
    if (!hooks || typeof hooks.on_all_templates_executed !== "function") {
      throw new Error(
        "Initialization incomplete: Templater post-execution hook is unavailable for " + path
      );
    }
    // Ticket 16: readiness is recorded only after Templater has written the
    // final file. The supported post-execution hook validates the physical
    // identity, then records the sidecar proof. A template that fails before
    // this line never registers the hook and remains incomplete.
    hooks.on_all_templates_executed(async () => {
      try {
        const verified = await runtime.verifyTemplateOutput({
          kind,
          recordId: String(recordId),
          path,
        });
        if (!verified) {
          if (typeof runtime.notify === "function") {
            runtime.notify(
              "Record not initialized: template output was not verifiable in time at " + path
            );
          }
          return;
        }
        await runtime.initializeDocument({ kind, recordId: String(recordId), path });
      } catch (error) {
        if (typeof runtime.notify === "function") {
          runtime.notify(
            "Record initialization failed at " +
              path +
              ": " +
              (error && error.message ? error.message : String(error))
          );
        }
      }
    });
    return "";
  },
};

module.exports = helpers;
module.exports.repaintDataviewViews = repaintDataviewViews;

// The shared views and the QuickAdd capture script call these helpers through
// the window; the user script is loaded at startup, before either runs.
if (typeof window !== "undefined") {
  window.demoVault = window.demoVault || {};
  window.demoVault.ensureRuntime = ensureRuntime;
  window.demoVault.renderIntegrity = renderIntegrity;
  window.demoVault.pickContacts = helpers.pickContacts;
  window.demoVault.setCaptureContext = helpers.setCaptureContext;
  window.demoVault.consumeCaptureContext = helpers.consumeCaptureContext;
}
