"use strict";

/**
 * C5: the demo's weeks are Sunday-based, but Obsidian's language (and
 * therefore the active Moment locale) is an app-level setting and Periodic
 * Notes 0.0.17 has no week-start setting of its own. The vault therefore pins
 * the active locale's week start to Sunday with Moment's supported API before
 * any period work, and the adapter verifies it before the native route is
 * used. No plugin internals are patched.
 * @param {any} moment
 * @returns {{ pinned: boolean, locale: string | null, firstDayOfWeek: number | null }}
 */
function ensureSundayWeekStart(moment) {
  if (!moment || typeof moment.localeData !== "function") {
    return { pinned: false, locale: null, firstDayOfWeek: null };
  }
  const locale = typeof moment.locale === "function" ? moment.locale() : null;
  const before = moment.localeData().firstDayOfWeek();
  if (before === 0) return { pinned: false, locale, firstDayOfWeek: 0 };
  if (typeof moment.updateLocale === "function" && locale) {
    moment.updateLocale(locale, { week: { dow: 0, doy: 6 } });
  }
  return { pinned: true, locale, firstDayOfWeek: moment.localeData().firstDayOfWeek() };
}

/**
 * Thin Obsidian adapters. Everything here goes through `app` and the injected
 * namespace objects; no `obsidian` module import is required, because user
 * scripts inside this vault may not resolve it. Frontmatter reads use the
 * metadata cache and writes use the file manager, so Obsidian's own YAML
 * implementation is the authority.
 *
 * @param {{ app: any, moment: any, notice?: any }} input
 */

const sidecar = require("./../sidecar.js");

const NON_RECORD_PATH_PREFIXES = ["System/", ".obsidian/", ".scratch/", "build docs/"];

/**
 * @param {string} path
 * @returns {boolean}
 */
function isUserRecordPath(path) {
  if (!path || !path.endsWith(".md")) return false;
  return !NON_RECORD_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/**
 * Relevance predicate for the coalesced view refresh. Task identity and
 * project eligibility depend on every user record, so any user markdown
 * create/delete/rename/metadata change is relevant; a rename out of the user
 * area is still observed through its old path. Generated System/tracker
 * surfaces stay excluded to avoid refresh feedback loops.
 * @param {{ path?: string, oldPath?: string | null }} change
 * @returns {boolean}
 */
function isRefreshRelevant(change) {
  const path = String((change && change.path) || "");
  const oldPath = String((change && change.oldPath) || "");
  return isUserRecordPath(path) || isUserRecordPath(oldPath);
}

/**
 * Merge the shared operation's correlation into the pinned TaskNotes mutation
 * context so native events carry the same operation identity
 * (TaskNotesMutationContext, runtime-api.ts).
 * @param {{ correlationId?: string } | undefined} context
 * @param {string} reason
 */
function mutationContext(context, reason) {
  return {
    source: "demo-runtime",
    reason,
    correlationId:
      context && context.correlationId ? String(context.correlationId) : undefined,
  };
}

function createObsidianAdapters(input) {
  const app = input.app;
  const moment = input.moment;
  const NoticeCtor = input.notice;
  const sidecarPath = String(input.sidecarPath || "System/Data/notes.json");
  ensureSundayWeekStart(moment);

  /** @param {string} path */
  function fileFor(path) {
    return app.vault.getAbstractFileByPath(path);
  }

  /** @param {string} path */
  async function ensureParentFolder(path) {
    const slash = path.lastIndexOf("/");
    if (slash <= 0) return;
    const folder = path.slice(0, slash);
    const parts = folder.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? current + "/" + part : part;
      if (!fileFor(current)) {
        try {
          await app.vault.createFolder(current);
        } catch (error) {
          if (!fileFor(current)) throw error;
        }
      }
    }
  }

  /** @param {any} node @param {string[]} out */
  function collectFiles(node, out) {
    if (!node) return;
    if (node.children) {
      for (const child of node.children) collectFiles(child, out);
    } else if (node.path && node.extension === "md") {
      out.push(node.path);
    } else if (node.path) {
      out.push(node.path);
    }
  }

  /** Raw vault operations, before the System/Data serialization boundary. */
  const rawVault = {
    /** @param {string} path */
    async exists(path) {
      return !!fileFor(path);
    },
    /** @param {string} path */
    async read(path) {
      const file = fileFor(path);
      if (!file) throw new Error("File not found: " + path);
      return app.vault.read(file);
    },
    /** @param {string} path @param {string} content */
    async write(path, content) {
      const file = fileFor(path);
      if (file) {
        await app.vault.modify(file, content);
        return;
      }
      await ensureParentFolder(path);
      await app.vault.create(path, content);
    },
    /** @param {string} from @param {string} to */
    async rename(from, to) {
      const file = fileFor(from);
      if (!file) throw new Error("File not found: " + from);
      await ensureParentFolder(to);
      await app.fileManager.renameFile(file, to);
    },
    /**
     * Update frontmatter through Obsidian's own YAML handling so the body,
     * ordering of untouched keys, and links are preserved. Used for plain
     * records such as project status; TaskNotes fields still go through the
     * TaskNotes API.
     * @param {string} path @param {(frontmatter: Record<string, unknown>) => void} updater
     */
    async updateFrontmatter(path, updater) {
      const file = fileFor(path);
      if (!file) throw new Error("File not found: " + path);
      await app.fileManager.processFrontMatter(file, (frontmatter) => {
        updater(frontmatter);
      });
    },
    /** @param {string} path */
    async ensureFolder(path) {
      const parts = path.split("/").filter(Boolean);
      let current = "";
      for (const part of parts) {
        current = current ? current + "/" + part : part;
        if (!fileFor(current)) {
          try {
            await app.vault.createFolder(current);
          } catch (error) {
            if (!fileFor(current)) throw error;
          }
        }
      }
    },
    /** @param {string} folder */
    async listFiles(folder) {
      const node = fileFor(folder);
      if (!node) return [];
      /** @type {string[]} */
      const out = [];
      collectFiles(node, out);
      return out;
    },
    async listMarkdownFiles() {
      return app.vault.getMarkdownFiles().map((file) => file.path);
    },
    /** @param {string} path */
    async openFile(path) {
      const file = fileFor(path);
      if (!file) throw new Error("File not found: " + path);
      await app.workspace.getLeaf(false).openFile(file);
    },
    /** @param {string} path */
    async getFrontmatter(path) {
      const file = fileFor(path);
      if (!file) return null;
      const cache = app.metadataCache.getFileCache(file);
      return (cache && cache.frontmatter) || null;
    },
    /**
     * Resolve a wikilink target to a current vault path through Obsidian's own
     * link resolution, and fail closed when more than one record matches the
     * same link (contract C2). A target with a folder must match that path;
     * a bare target matches by unique basename. Alias-resolved destinations
     * are included.
     * @param {string} link
     * @param {string} sourcePath
     * @returns {{ state: "found", path: string } | { state: "missing" } | { state: "ambiguous", candidates: string[] }}
     */
    resolveLink(link, sourcePath) {
      const text = String(link || "")
        .trim()
        .replace(/^\[\[|\]\]$/g, "");
      return rawVault._resolveLink(text, sourcePath);
    },
    /**
     * @param {string} text
     * @param {string} sourcePath
     * @returns {{ state: "found", path: string } | { state: "missing" } | { state: "ambiguous", candidates: string[] }}
     */
    _resolveLink(text, sourcePath) {
      const target = text.split("|")[0].split("#")[0].trim();
      if (!target) return { state: "missing" };
      const targetPath = target.replace(/\.md$/, "");
      const hasFolder = targetPath.includes("/");
      /** @type {string[]} */
      const candidates = [];
      for (const file of app.vault.getMarkdownFiles()) {
        const withoutExtension = file.path.replace(/\.md$/, "");
        const basename = withoutExtension.slice(withoutExtension.lastIndexOf("/") + 1);
        if (hasFolder) {
          if (withoutExtension === targetPath || withoutExtension.endsWith("/" + targetPath)) {
            candidates.push(file.path);
          }
        } else if (basename === targetPath) {
          candidates.push(file.path);
        }
      }
      const dest = app.metadataCache.getFirstLinkpathDest(target, sourcePath || "");
      if (dest && !candidates.includes(dest.path)) candidates.push(dest.path);
      if (candidates.length > 1) {
        return { state: "ambiguous", candidates: candidates.slice().sort() };
      }
      if (candidates.length === 1) return { state: "found", path: candidates[0] };
      return { state: "missing" };
    },
  };

  /**
   * The System/Data serialization boundary: human notes never persist the
   * demo implementation comments or internal creation bookkeeping. The runtime
   * still reads and writes the logical representation it always used.
   */
  const boundary = sidecar.createNoteBoundary({
    sidecar: {
      path: sidecarPath,
      exists: async (path) => !!fileFor(path),
      read: async (path) => {
        const file = fileFor(path);
        if (!file) throw new Error("File not found: " + path);
        return app.vault.read(file);
      },
      write: async (path, content) => {
        await rawVault.write(path, content);
      },
    },
    isOwned: isUserRecordPath,
    raw: {
      read: (path) => rawVault.read(path),
      write: (path, content) => rawVault.write(path, content),
      getFrontmatter: (path) => rawVault.getFrontmatter(path),
      updateFrontmatter: (path, updater) => rawVault.updateFrontmatter(path, updater),
      rename: (from, to) => rawVault.rename(from, to),
    },
  });

  const vault = Object.assign({}, rawVault, {
    read: (path) => boundary.read(path),
    write: (path, content) => boundary.write(path, content),
    getFrontmatter: (path) => boundary.getFrontmatter(path),
    updateFrontmatter: (path, updater) => boundary.updateFrontmatter(path, updater),
    rename: (from, to) => boundary.rename(from, to),
    recordKind: (path, kind) => boundary.recordKind(path, kind),
  });

  const clock = {
    now: () => new Date(),
    day: () => moment().format("YYYY-MM-DD"),
    dayOf: (value) => {
      const parsed = moment(value);
      return parsed.isValid() ? parsed.format("YYYY-MM-DD") : null;
    },
    timestamp: () => moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  };

  /** @returns {any} */
  function tasknotesApi() {
    const plugin = app.plugins.plugins["tasknotes"];
    if (!plugin || !plugin.api) {
      throw new Error("TaskNotes runtime API is unavailable.");
    }
    return plugin.api;
  }

  const plugins = {
    periodicNotes: {
      dailyAvailable() {
        const plugin = app.plugins.plugins["periodic-notes"];
        const enabled = !!(plugin && plugin.settings && plugin.settings.daily && plugin.settings.daily.enabled);
        return enabled && !!app.commands.commands["periodic-notes:open-daily-note"];
      },
      async openDaily() {
        if (!app.commands.commands["periodic-notes:open-daily-note"]) {
          return { ok: false, error: "Periodic Notes daily command is not registered." };
        }
        app.commands.executeCommandById("periodic-notes:open-daily-note");
        return { ok: true };
      },
      /**
       * The weekly route requires the one agreed format (filenames are the
       * week's Sunday date, C2/C5) and a verified Sunday week start. The
       * active Moment locale is pinned by ensureSundayWeekStart; this check is
       * the explicit verification, so a failed pin reports the route
       * unavailable instead of creating a non-Sunday week.
       */
      weeklyAvailable() {
        const plugin = app.plugins.plugins["periodic-notes"];
        const weekly = plugin && plugin.settings ? plugin.settings.weekly : null;
        const format = String((weekly && weekly.format) || "");
        const sundayWeek =
          !!moment &&
          typeof moment.localeData === "function" &&
          moment.localeData().firstDayOfWeek() === 0;
        return (
          !!(weekly && weekly.enabled) &&
          format === "YYYY-MM-DD" &&
          sundayWeek &&
          !!app.commands.commands["periodic-notes:open-weekly-note"]
        );
      },
      async openWeekly() {
        if (!app.commands.commands["periodic-notes:open-weekly-note"]) {
          return { ok: false, error: "Periodic Notes weekly command is not registered." };
        }
        app.commands.executeCommandById("periodic-notes:open-weekly-note");
        return { ok: true };
      },
      /**
       * Week start as Periodic Notes resolves it (Moment locale data). The
       * workflow compares this against the pure Sunday resolver so a
       * non-Sunday locale cannot silently create the wrong week.
       * @param {string} day
       */
      weekStartOf(day) {
        const start = moment(day, "YYYY-MM-DD").startOf("week");
        return start && start.isValid() ? start.format("YYYY-MM-DD") : null;
      },
    },
    tasknotes: {
      async ready() {
        await tasknotesApi().lifecycle.ready();
        return true;
      },
      /** @param {Record<string, unknown>} data */
      async create(data) {
        const created = await tasknotesApi().tasks.create(data, {
          source: "demo-runtime",
          reason: "shared workflow task creation",
        });
        return { path: created.path };
      },
      /** @param {string} path */
      async getTask(path) {
        return tasknotesApi().tasks.get(path);
      },
      /**
       * @param {string} path
       * @param {{ correlationId?: string }} [context]
       */
      async complete(path, context) {
        await tasknotesApi().tasks.complete(path, undefined, mutationContext(context, "shared workflow task completion"));
      },
      /** @param {string} path @param {string} status @param {{ correlationId?: string }} [context] */
      async setStatus(path, status, context) {
        await tasknotesApi().tasks.setStatus(
          path,
          status,
          mutationContext(context, "shared workflow task change")
        );
      },
      /** @param {string} path @param {string | null} date @param {{ correlationId?: string }} [context] */
      async setScheduled(path, date, context) {
        const ctx = mutationContext(context, "shared workflow task change");
        if (date) await tasknotesApi().tasks.setScheduled(path, date, ctx);
        else await tasknotesApi().tasks.clearScheduled(path, ctx);
      },
      /** @param {string} path @param {string | null} date @param {{ correlationId?: string }} [context] */
      async setDue(path, date, context) {
        const ctx = mutationContext(context, "shared workflow task change");
        if (date) await tasknotesApi().tasks.setDue(path, date, ctx);
        else await tasknotesApi().tasks.clearDue(path, ctx);
      },
      /**
       * Shared-operation identity resolution (contract C2). A duplicate UUID on
       * any user record makes the identity ambiguous before mutation; a unique
       * UUID resolves at whichever current path carries it when that record is
       * a task. Native explicit-path controls stay native; this is the shared
       * operation target lookup.
       * @param {string} id
       */
      async findPathById(id) {
        /** @type {string[]} */
        const matches = [];
        for (const file of app.vault.getMarkdownFiles()) {
          if (NON_RECORD_PATH_PREFIXES.some((candidate) => file.path.startsWith(candidate))) continue;
          const cache = app.metadataCache.getFileCache(file);
          const frontmatter = cache && cache.frontmatter ? cache.frontmatter : null;
          if (!frontmatter || frontmatter.id == null) continue;
          if (String(frontmatter.id) === String(id)) matches.push(file.path);
        }
        if (matches.length > 1) return { state: "conflict", paths: matches.slice().sort() };
        if (matches.length === 0) return { state: "missing" };
        const path = matches[0];
        const frontmatter = await vault.getFrontmatter(path);
        if (!frontmatter || frontmatter.type !== "task") return { state: "missing" };
        return { state: "found", path };
      },
      /**
       * Native occurrence operations (contract C4). The pinned runtime API
       * resolves the occurrence itself; the shared workflow passes the
       * explicit intended date and its operation context so native events
       * carry the same correlation as the shared mutation.
       * @param {string} path @param {string} date @param {{ correlationId?: string }} [context]
       */
      async toggleCompleteInstance(path, date, context) {
        await tasknotesApi().recurring.toggleCompleteInstance(
          path,
          date,
          mutationContext(context, "shared workflow occurrence completion")
        );
      },
      /** @param {string} path @param {string} date @param {{ correlationId?: string }} [context] */
      async toggleSkippedInstance(path, date, context) {
        await tasknotesApi().recurring.toggleSkippedInstance(
          path,
          date,
          mutationContext(context, "shared workflow occurrence skip")
        );
      },
      /**
       * Native task field update, used for explicit recurrence edits. Native
       * TaskNotes owns DTSTART insertion, schedule advancement, and clearing
       * when the mapped recurrence key is patched with undefined.
       * @param {string} path @param {Record<string, unknown>} patch @param {{ correlationId?: string }} [context]
       */
      async updateTask(path, patch, context) {
        await tasknotesApi().tasks.update(
          path,
          patch,
          mutationContext(context, "shared workflow task change")
        );
      },
      /**
       * Observe TaskNotes task events through the pinned runtime event API.
       * The event `timestamp` is delivery time, so consumers must not treat
       * it as the action time (contract C4).
       * @param {(event: string, payload: Record<string, any>) => void} handler
       * @returns {() => void} disposer
       */
      subscribeRecurringOutcomes(handler) {
        const api = tasknotesApi();
        const names = [
          "recurring.instance.completed",
          "recurring.instance.skipped",
          "task.updated",
        ];
        /** @type {any[]} */
        const refs = names.map((name) => api.events.on(name, (payload) => handler(name, payload)));
        return () => {
          for (const ref of refs) {
            try {
              api.events.off(ref);
            } catch (error) {
              // already detached
            }
          }
        };
      },
    },
    /**
     * QuickAdd Template route (contract C3): the shared workflow dispatches
     * the configured choice with the planned variables; QuickAdd owns file
     * creation and its own single Templater pass.
     */
    quickadd: {
      /** @param {string} choiceName @param {Record<string, unknown>} variables */
      async createFromTemplate(choiceName, variables) {
        const plugin = app.plugins.plugins["quickadd"];
        if (!plugin || !plugin.api || typeof plugin.api.executeChoice !== "function") {
          throw new Error("QuickAdd is unavailable.");
        }
        let choice = null;
        try {
          choice = plugin.getChoiceByName(choiceName);
        } catch (error) {
          choice = null;
        }
        if (!choice) throw new Error("QuickAdd choice not found: " + choiceName);
        await plugin.api.executeChoice(choiceName, variables || {});
      },
    },
  };

  const workspace = {
    /**
     * Resolve the note a rendered block lives in without assuming which leaf
     * is active: the block's DOM node is contained by exactly one leaf.
     * @param {any} element
     * @returns {string | null}
     */
    findContainingPath(element) {
      /** @type {string | null} */
      let found = null;
      if (!element || !app.workspace || typeof app.workspace.iterateAllLeaves !== "function") {
        return null;
      }
      app.workspace.iterateAllLeaves((leaf) => {
        if (found) return;
        const view = leaf && leaf.view;
        if (view && view.containerEl && view.containerEl.contains(element) && view.file) {
          found = view.file.path;
        }
      });
      return found;
    },
    /**
     * Native leaf-open signal: a file becomes the workspace's active file
     * (leaf open or tab switch). Dataview redraws and file writes do not fire
     * these events, so callers can reset per-open state without resetting on
     * every redraw (contract C5 dashboard filters).
     * @param {(path: string) => unknown} callback
     * @returns {() => void} disposer
     */
    onFileOpen(callback) {
      /** @type {any[]} */
      const refs = [];
      const deliver = (/** @type {any} */ file) => {
        if (file && typeof file.path === "string") callback(file.path);
      };
      refs.push(app.workspace.on("file-open", deliver));
      refs.push(
        app.workspace.on("active-leaf-change", () => {
          const file = app.workspace.getActiveFile();
          if (file) deliver(file);
        })
      );
      return () => {
        for (const ref of refs) {
          try {
            app.workspace.offref(ref);
          } catch (error) {
            // already detached
          }
        }
      };
    },
  };

  const watcher = {
    /**
     * Watch every user record through supported vault/metadata events. Task
     * and project membership, duplicate identity, and project eligibility can
     * change from any user markdown file, so the coalesced refresh sees all of
     * them; generated System/Views writes are excluded by the predicate so
     * refreshes cannot feed back into themselves.
     * @param {(path: string) => void} callback
     * @returns {() => void} disposer
     */
    watchTaskFiles(callback) {
      /** @type {any[]} */
      const refs = [];
      const deliver = (file, oldPath) => {
        const path = file && typeof file.path === "string" ? file.path : "";
        if (isRefreshRelevant({ path, oldPath: oldPath || null })) callback(path);
      };
      refs.push(app.vault.on("create", (file) => deliver(file)));
      refs.push(app.vault.on("delete", (file) => deliver(file)));
      refs.push(app.vault.on("rename", (file, oldPath) => deliver(file, oldPath)));
      refs.push(app.metadataCache.on("changed", (file) => deliver(file)));
      return () => {
        for (const ref of refs) {
          try {
            app.vault.offref(ref);
          } catch (error) {
            // already detached
          }
          try {
            app.metadataCache.offref(ref);
          } catch (error) {
            // already detached
          }
        }
      };
    },
  };

  return { vault, clock, plugins, workspace, watcher, sidecar: boundary };
}

module.exports = {
  createObsidianAdapters,
  ensureSundayWeekStart,
  isRefreshRelevant,
  mutationContext,
  NON_RECORD_PATH_PREFIXES,
};
