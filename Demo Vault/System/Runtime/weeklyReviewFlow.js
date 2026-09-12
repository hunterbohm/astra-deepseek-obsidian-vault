"use strict";

/**
 * Weekly Review runtime composition (ticket 13, contract C8).
 *
 * Pure logic lives in `weeklyReview.js` (model, ranges, checklist) and
 * `weeklyReviewViews.js` (page region). This module is the vault-facing seam:
 * it reads/writes the review page's marked region, persists one checklist key
 * on the selected written week without overwriting writing or existing
 * progress, upgrades written weeks that predate the field (C7), and exposes
 * the shared `fileNote` operation for the three approved note actions.
 *
 * Injected by workflow.js: the vault/journal/serializer deps, the workflow's
 * journal entry builder, its identity map and readiness check, the link
 * resolver, and the shared query for written weeks.
 */

const review = require("./weeklyReview.js");
const views = require("./weeklyReviewViews.js");
const noteFiling = require("./noteFiling.js");
const resources = require("./resources.js");
const dates = require("./dates.js");

const PROGRESS_KIND = "set-review-progress";
const DEFAULT_WEEKLY_FOLDER = "Planning/Weekly";

/**
 * @typedef {object} WeeklyReviewEnv
 * @property {{
 *   vault: import("./workflow.js").WorkflowDeps["vault"],
 *   journal: ReturnType<typeof import("./journal.js").createJournal>,
 *   serializer: ReturnType<typeof import("./serialize.js").createSerializer>,
 *   clock: { day: () => string, dayOf?: (value: string) => string | null, timestamp: () => string }
 * }} deps
 * @property {{ weeklyFolder?: string, resourcesFolder?: string, archiveFolder?: string }} paths
 * @property {Record<string, string>} STATE
 * @property {(operationId: string, kind: string, state: string, fields: Record<string, any>) => Promise<unknown>} journalRecord
 * @property {() => Promise<Map<string, string[]>>} identityMap
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} inspectInitialized
 * @property {(link: unknown, sourcePath: string | null) => Promise<Record<string, any>> | Record<string, any>} [resolveLink]
 * @property {(view: string, options?: Record<string, unknown>) => Promise<Record<string, any>>} query
 */

/**
 * @param {WeeklyReviewEnv} env
 */
function createWeeklyReviewFlow(env) {
  const deps = env.deps;
  const STATE = env.STATE;
  const weeklyFolder = (env.paths && env.paths.weeklyFolder) || DEFAULT_WEEKLY_FOLDER;

  /** @param {string} state @param {Record<string, unknown>} extra */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /** @param {string} weekStart */
  function weeklyPath(weekStart) {
    return weeklyFolder.replace(/\/+$/, "") + "/" + weekStart + ".md";
  }

  const filing = noteFiling.createNoteFilingFlow({
    deps: /** @type {any} */ (deps),
    paths: env.paths,
    STATE,
    journalRecord: env.journalRecord,
    identityMap: env.identityMap,
    inspectInitialized: env.inspectInitialized,
    resolveLink: env.resolveLink,
  });

  /**
   * The written weeks plus the selected week's stored progress. The selected
   * tab and week come from the page's own region marker, so the selection
   * survives a reload without a new frontmatter field.
   * @param {string} pagePath
   */
  async function getWeeklyReview(pagePath) {
    const path = String(pagePath || views.REVIEW_PAGE_PATH);
    if (!(await deps.vault.exists(path))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Weekly review page not found: " + path },
      });
    }
    const content = await deps.vault.read(path);
    const region = views.reviewRegionState(content);
    if (region.state !== "success") {
      return result(STATE.CONFLICT, { pagePath: path, error: region.error });
    }
    const weekly = await env.query("weekly-periods", { day: deps.clock.day() });
    if (!weekly || weekly.state !== STATE.SUCCESS) return weekly;
    const selectedRow =
      (weekly.rows || []).find((row) => row.week_start === region.weekStart) || null;
    let progress = null;
    if (selectedRow && selectedRow.path) {
      const frontmatter = await deps.vault.getFrontmatter(selectedRow.path);
      progress = frontmatter ? frontmatter[review.REVIEW_PROGRESS_FIELD] : null;
    }
    const model = review.reviewModel({
      referenceDay: deps.clock.day(),
      selectedWeekStart: region.weekStart,
      weeks: weekly.rows || [],
      activeTab: region.tab,
      progress,
    });
    if (!model) {
      return result(STATE.VALIDATION_ERROR, {
        pagePath: path,
        error: { code: "invalid-region", message: views.UNAVAILABLE_MESSAGE },
      });
    }
    return result(STATE.SUCCESS, {
      pagePath: path,
      tab: model.activeTab,
      selectedWeekStart: model.selectedWeekStart,
      ranges: model.ranges,
      weeks: model.weeks,
      selectedWeekPath: selectedRow ? String(selectedRow.path) : null,
      selectedWeekExists: !!selectedRow,
      tabs: model.tabs,
      checklist: model.checklist,
      progressMissing: model.progressMissing,
      progressMalformed: model.progressMalformed,
      integrity:
        weekly.integrity && Array.isArray(weekly.integrity.errors)
          ? { errors: weekly.integrity.errors }
          : { errors: [] },
    });
  }

  /**
   * Replace only the review page's marked region with the requested tab and
   * written week. The selected week must be a real Sunday start.
   * @param {string} pagePath
   * @param {{ tab?: unknown, weekStart?: unknown }} selection
   */
  async function setWeeklyReviewView(pagePath, selection) {
    const path = String(pagePath || views.REVIEW_PAGE_PATH);
    const requested = selection || {};
    return deps.serializer.run("page:" + path, async () => {
      if (!(await deps.vault.exists(path))) {
        return result(STATE.VALIDATION_ERROR, {
          error: { code: "missing-page", message: "Weekly review page not found: " + path },
        });
      }
      const content = await deps.vault.read(path);
      const replaced = views.replaceReviewRegion(content, {
        tab: requested.tab,
        weekStart: requested.weekStart,
      });
      if (!replaced.ok) {
        return result(STATE.CONFLICT, {
          pagePath: path,
          error: { code: replaced.reason, message: views.UNAVAILABLE_MESSAGE },
        });
      }
      if (replaced.content !== content) await deps.vault.write(path, replaced.content);
      return result(STATE.SUCCESS, {
        pagePath: path,
        tab: replaced.selection.tab,
        weekStart: replaced.selection.weekStart,
      });
    });
  }

  /**
   * Locate a retained weekly record by its immutable identity (C2). A moved
   * note still resolves; a missing or duplicated identity is reported instead
   * of writing to a path.
   * @param {string} recordId
   */
  async function locateWeeklyRecord(recordId) {
    const id = String(recordId || "");
    if (!id) return { state: "missing", paths: [] };
    const map = await env.identityMap();
    const paths = map.get(id) || [];
    if (paths.length === 1) return { state: "found", path: paths[0], paths };
    if (paths.length === 0) return { state: "missing", paths };
    return { state: "conflict", paths: paths.slice().sort() };
  }

  /**
   * Did a newer successful operation record a different value for this week's
   * item? Used only to decide whether an interrupted plan is still current, so
   * a stale retry can never overwrite a later recorded change (C3).
   * @param {string} weekStart
   * @param {string} key
   * @param {number | undefined} seq durable sequence of the pending operation
   * @param {unknown} currentValue the value the record shows right now
   */
  async function newerOperationChanged(weekStart, key, seq, currentValue) {
    if (!deps.journal || typeof deps.journal.allOperations !== "function") return false;
    const operations = await deps.journal.allOperations();
    const baseSeq = typeof seq === "number" ? seq : 0;
    return Object.values(operations).some((operation) => {
      if (!operation || operation.kind !== PROGRESS_KIND) return false;
      if (operation.state !== STATE.SUCCESS) return false;
      if (typeof operation.seq !== "number" || operation.seq <= baseSeq) return false;
      const recorded = operation.input || {};
      if (String(recorded.weekStart) !== weekStart) return false;
      if (String(recorded.key) !== key) return false;
      return (recorded.value === true) === (currentValue === true);
    });
  }

  /**
   * Persist one checklist key on the selected written week. Missing keys are
   * initialized unchecked first; writing and existing progress are untouched.
   * An explicit operation ID binds the request durably (C3): the same ID is
   * idempotent for the same week, item, and value, and conflicts for anything
   * else. A replay returns the recorded outcome without writing again, and
   * never reapplies a value that a later edit changed.
   * @param {Record<string, any>} input
   */
  async function setReviewProgress(input = {}) {
    const key = String(input.key || "");
    const weekStart = review.normalizeDay(input.weekStart);
    // Only a caller-supplied ID is a durable operation identity; the derived
    // label preserves messages and journal correlation for id-less callers.
    const providedId = input.operationId ? String(input.operationId) : null;
    const operationId =
      providedId || "review-progress:" + String(weekStart) + ":" + key;
    if (!weekStart) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        error: { code: "invalid-week", message: "A written week start is required." },
      });
    }
    if (!review.checklistItem(key)) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        weekStart,
        error: { code: "unknown-checklist-key", message: "Unknown checklist key: " + key },
      });
    }
    const value = input.value === true;
    const pagePath = input.pagePath ? String(input.pagePath) : null;
    /** @type {string} */
    let path = weeklyPath(weekStart);

    async function applyProgress() {
      // Durable operation binding (C3): an operation ID is reusable only for
      // the exact same week, item, and value. A reused ID that targets another
      // week or another checkbox state is a conflict, never an unrelated
      // success.
      const prior =
        providedId && deps.journal ? await deps.journal.getOperation(providedId) : null;
      if (prior && prior.kind !== PROGRESS_KIND) {
        return result(STATE.CONFLICT, {
          operationId,
          error: {
            code: "operation-id-reused",
            message: "This operation ID already belongs to a different operation.",
          },
        });
      }
      if (prior) {
        const priorInput = prior.input || {};
        const sameRequest =
          String(priorInput.weekStart) === weekStart &&
          String(priorInput.key) === key &&
          (priorInput.value === true) === value;
        if (!sameRequest) {
          return result(STATE.CONFLICT, {
            operationId,
            weekStart,
            recordId: prior.recordId || null,
            error: {
              code: "operation-input-changed",
              message:
                "This operation already set a different week, checklist item, or value; start a new operation.",
            },
          });
        }
        if (prior.state === STATE.SUCCESS) {
          // A repeated submission returns the recorded outcome without writing
          // again, and only while the record still shows that outcome. The
          // record is re-resolved by identity so a rename cannot return a
          // stale path, and a deleted or duplicated target is reported.
          const located = await locateWeeklyRecord(prior.recordId || "");
          if (located.state === "missing") {
            return result(STATE.CONFLICT, {
              operationId,
              weekStart,
              path: null,
              key,
              value,
              prior: prior.result || null,
              error: {
                code: "original-target-missing",
                message:
                  "The weekly note for this completed operation is no longer present; no value was reapplied.",
              },
            });
          }
          if (located.state === "conflict") {
            return result(STATE.CONFLICT, {
              operationId,
              weekStart,
              path: null,
              duplicatePaths: located.paths,
              error: {
                code: "duplicate-record-identity",
                message: "More than one weekly note has id " + String(prior.recordId || ""),
              },
            });
          }
          const retainedPath = /** @type {string} */ (located.path);
          const retainedFm = await deps.vault.getFrontmatter(retainedPath);
          const current = review.normalizeReviewProgress(
            retainedFm ? retainedFm[review.REVIEW_PROGRESS_FIELD] : null
          );
          if (current.progress[key] === value) {
            const recorded =
              prior.result && typeof prior.result === "object" ? prior.result : {};
            return Object.assign({}, recorded, {
              state: STATE.SUCCESS,
              operationId,
              pagePath: input.pagePath ? String(input.pagePath) : recorded.pagePath || null,
              weekStart,
              path: retainedPath,
              key,
              value,
              checked: value,
              progress: review.initializeReviewProgress(current.progress),
              replayed: true,
            });
          }
          // A later intentional change wins. The replay reports the current
          // value and never overwrites it with the historical one.
          return result(STATE.CONFLICT, {
            operationId,
            weekStart,
            path: retainedPath,
            key,
            value,
            checked: current.progress[key] === true,
            progress: review.initializeReviewProgress(current.progress),
            error: {
              code: "operation-superseded",
              message:
                "A later change superseded this operation; the recorded value was not reapplied.",
            },
          });
        }
        // A pending or failed earlier attempt for the exact same request
        // resumes below under the same operation ID.
      }

      // Resume against the identity the operation recorded, so a rename still
      // resolves and a deleted or duplicated record is reported rather than
      // written through (C2).
      if (prior && prior.recordId) {
        const located = await locateWeeklyRecord(prior.recordId);
        if (located.state === "missing") {
          return result(STATE.CONFLICT, {
            operationId,
            weekStart,
            path: null,
            key,
            value,
            prior: prior.result || null,
            error: {
              code: "original-target-missing",
              message:
                "The weekly note for this operation is no longer present; no value was applied.",
            },
          });
        }
        if (located.state === "conflict") {
          return result(STATE.CONFLICT, {
            operationId,
            weekStart,
            path: null,
            duplicatePaths: located.paths,
            error: {
              code: "duplicate-record-identity",
              message: "More than one weekly note has id " + String(prior.recordId),
            },
          });
        }
        path = String(located.path);
      }

      if (!(await deps.vault.exists(path))) {
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          weekStart,
          path,
          error: {
            code: "missing-weekly-record",
            message: "No written weekly note exists for " + weekStart + ".",
          },
        });
      }
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "weekly" || !frontmatter.id) {
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          weekStart,
          path,
          error: {
            code: "weekly-not-initialized",
            message: "The weekly note is not initialized.",
          },
        });
      }
      const recordId = String(frontmatter.id);
      // C2: a duplicated identity means this path is not the unique record, so
      // no checklist value is written against it.
      const identity = await locateWeeklyRecord(recordId);
      if (identity.state === "conflict") {
        return result(STATE.CONFLICT, {
          operationId,
          weekStart,
          recordId,
          path,
          duplicatePaths: identity.paths,
          error: {
            code: "duplicate-record-identity",
            message: "More than one weekly note has id " + recordId,
          },
        });
      }
      // C7 readiness: a page that merely looks like a weekly note (missing or
      // mismatched marker, absent creation metadata, wrong week identity) is
      // never written to.
      const readiness = await env.inspectInitialized(path, {
        kind: "weekly",
        id: recordId,
        weekStart,
      });
      if (!readiness.ok) {
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          weekStart,
          recordId,
          path,
          error: {
            code: "weekly-not-initialized",
            message: "The weekly note is not initialized: " + readiness.reason,
          },
        });
      }
      const current = review.normalizeReviewProgress(
        frontmatter[review.REVIEW_PROGRESS_FIELD]
      );
      const journalInput = { pagePath, weekStart, key, value };

      // Resume of an interrupted attempt: the pending plan is already durable,
      // so the record itself is the only evidence. A record that already shows
      // the intended value proves the write landed before its success binding
      // did, and re-binding must not write a second time. A newer recorded
      // change to this item means the interrupted plan is stale and is never
      // reapplied over it (C3).
      if (prior && prior.state !== STATE.SUCCESS) {
        if (current.progress[key] === value) {
          const recovered = result(STATE.SUCCESS, {
            operationId,
            pagePath,
            weekStart,
            path,
            key,
            value,
            checked: value,
            progress: review.initializeReviewProgress(
              frontmatter[review.REVIEW_PROGRESS_FIELD]
            ),
            replayed: true,
            recovered: true,
          });
          await env.journalRecord(operationId, PROGRESS_KIND, STATE.SUCCESS, {
            input: journalInput,
            recordId,
            targetPath: path,
            result: recovered,
          });
          return recovered;
        }
        if (await newerOperationChanged(weekStart, key, prior.seq, current.progress[key])) {
          return result(STATE.CONFLICT, {
            operationId,
            weekStart,
            path,
            key,
            value,
            checked: current.progress[key] === true,
            progress: review.initializeReviewProgress(
              frontmatter[review.REVIEW_PROGRESS_FIELD]
            ),
            error: {
              code: "operation-superseded",
              message:
                "A later change superseded this interrupted operation; no value was reapplied.",
            },
          });
        }
      }

      const applied = review.applyReviewProgress(
        review.initializeReviewProgress(frontmatter[review.REVIEW_PROGRESS_FIELD]),
        key,
        value
      );
      if (!applied.ok) {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          weekStart,
          error: {
            code: "invalid-checklist-key",
            message: "Unknown checklist key: " + key,
          },
        });
      }
      // C3: persist the plan before mutating, so a retry can either recover the
      // binding (the value is already present) or report the interrupted
      // attempt. A lost success binding can then never make a later intent
      // overwritable by a blind reapply.
      try {
        await env.journalRecord(operationId, PROGRESS_KIND, "pending", {
          input: journalInput,
          recordId,
          targetPath: path,
          result: null,
          error: null,
        });
      } catch (error) {
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          weekStart,
          path,
          retryable: true,
          error: {
            code: "journal-unavailable",
            message:
              "The checklist write was not started: " +
              (error && error.message ? String(error.message) : String(error)),
          },
        });
      }
      await deps.vault.updateFrontmatter(path, (updated) => {
        updated[review.REVIEW_PROGRESS_FIELD] = applied.progress;
      });
      const success = result(STATE.SUCCESS, {
        operationId,
        pagePath,
        weekStart,
        path,
        key,
        value,
        checked: applied.value,
        progress: applied.progress,
      });
      try {
        await env.journalRecord(operationId, PROGRESS_KIND, STATE.SUCCESS, {
          input: journalInput,
          recordId,
          targetPath: path,
          result: success,
        });
      } catch (error) {
        // The value is written but not durably bound; the pending plan recovers
        // it on retry without a second write.
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          weekStart,
          path,
          key,
          value,
          checked: applied.value,
          retryable: true,
          error: {
            code: "journal-unavailable",
            message:
              "The checklist value was written but not durably bound: " +
              (error && error.message ? String(error.message) : String(error)),
          },
        });
      }
      return success;
    }

    // The operation-ID lock is outermost so two racing submissions of one ID
    // (even for different weeks) cannot both observe "no prior operation"; the
    // week lock then orders different operations on the same record (C3).
    return deps.serializer.run("review-progress-op:" + operationId, () =>
      deps.serializer.run("week:" + weekStart, () => applyProgress())
    );
  }

  /**
   * C7 upgrade for written weeks that predate `review_progress`: add the eight
   * keys unchecked without touching writing, existing progress, or a malformed
   * mapping (which is reported instead of overwritten). The shared identity and
   * readiness predicates gate every file, and the missing keys are merged into
   * the authored mapping so unknown keys survive.
   */
  async function upgradeWeeklyReviewProgress() {
    const files = await deps.vault.listFiles(weeklyFolder);
    let checked = 0;
    let upgraded = 0;
    /** @type {Array<Record<string, any>>} */
    const conflicts = [];
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "weekly" || !frontmatter.id) continue;
      checked += 1;
      const recordId = String(frontmatter.id);
      // C2: a duplicated identity is never migrated through, exactly as the
      // shared record queries treat it.
      const identity = await locateWeeklyRecord(recordId);
      if (identity.state === "conflict") {
        conflicts.push({
          path,
          recordId,
          reason: "duplicate-record-identity",
          paths: identity.paths,
        });
        continue;
      }
      // C7: the shared readiness predicate every consumer uses. A page that
      // merely looks like a weekly note (missing or mismatched marker, absent
      // creation metadata, wrong week identity) is reported, never migrated.
      const weekStart = review.normalizeDay(frontmatter.week_start) || undefined;
      const readiness = await env.inspectInitialized(path, {
        kind: "weekly",
        id: recordId,
        weekStart,
      });
      if (!readiness.ok) {
        conflicts.push({ path, recordId, reason: String(readiness.reason || "not-initialized") });
        continue;
      }
      const raw = frontmatter[review.REVIEW_PROGRESS_FIELD];
      if (raw !== null && raw !== undefined && (typeof raw !== "object" || Array.isArray(raw))) {
        conflicts.push({ path, recordId, reason: "review_progress-malformed" });
        continue;
      }
      const normalized = review.normalizeReviewProgress(raw);
      if (normalized.missing.length === 0) continue;
      // Merge the missing keys into the authored mapping so unknown keys and
      // authored values survive the migration untouched.
      const merged = review.initializeReviewProgress(raw);
      await deps.vault.updateFrontmatter(path, (updated) => {
        updated[review.REVIEW_PROGRESS_FIELD] = merged;
      });
      upgraded += 1;
    }
    return { checked, upgraded, conflicts };
  }

  return {
    getWeeklyReview,
    setWeeklyReviewView,
    setReviewProgress,
    fileNote: filing.fileNote,
    pendingNoteFilings: filing.pendingNoteFilings,
    destinationsFor: filing.destinationsFor,
    upgradeWeeklyReviewProgress,
    resourceTypeOptions() {
      return resources.RESOURCE_TYPES.map((type) => ({ value: type.value, label: type.label }));
    },
  };
}

module.exports = { createWeeklyReviewFlow, PROGRESS_KIND };
