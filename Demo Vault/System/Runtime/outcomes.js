"use strict";

const { uuid } = require("./ids.js");
const recurrence = require("./recurrence.js");

/**
 * Durable outcome evidence (contract C4).
 *
 * TaskNotes stores occurrence dates, not action timestamps: complete_instances
 * and skipped_instances are date strings. The pinned 4.12.5 runtime API also
 * exposes no occurrence action timestamp: recurring.instance.* event payloads
 * receive `timestamp: new Date().toISOString()` in `buildEventPayloadBase`
 * (delivery time), not the mutation time, and C4 forbids inferring completion
 * time from the schedule or dateModified. Native-observed transitions are
 * therefore recorded as observed-only (performed_at null) with observation
 * time preserved separately.
 *
 * performed_at is recorded only when it is actually known:
 * - a confirmed shared command, whose operation time is the action time;
 * - a non-recurring completion's native `completedDate`, which the pinned
 *   task service sets to the current local day on a status change (`Il()`);
 *   this is a completion day, not a fabricated time.
 *
 * Attribution rule: a stored snapshot is the baseline. A command caller may
 * set `reconcileBefore` after reading the record but before mutating it;
 * the snapshot is then reconciled to that before state as unconfirmed
 * observation, and only the before -> after delta is attributed to the
 * command. Event observers never reconcile: several event names can carry the
 * same mutation's before/after pair, and rewinding the snapshot to a stale
 * before state would fabricate a reversal.
 *
 * This store keeps an append-only record of every observed outcome transition
 * plus the last observed outcome state per task. Reads and writes share one
 * internal queue, so a delayed older write cannot overwrite newer evidence.
 */

const OUTCOMES_VERSION = 1;
const SOURCES = Object.freeze([
  "shared-command",
  "native-event",
  "native-observation",
  "pre-existing",
]);
const EMPTY_STATE = Object.freeze({
  complete: [],
  skipped: [],
  undated: { complete: [], skipped: [] },
});

/**
 * @typedef {object} OutcomeEntry
 * @property {string} id
 * @property {string} taskId
 * @property {string | null} occurrenceDate
 * @property {"complete" | "skip" | "undo"} action
 * @property {"complete" | "skip" | null} undone
 * @property {string | null} operationId
 * @property {string | null} performedAt ISO timestamp or calendar day when actually known
 * @property {string} observedAt
 * @property {string} source
 */

/**
 * @typedef {object} TaskOutcomeState
 * @property {string[]} complete
 * @property {string[]} skipped
 * @property {{ complete: string[], skipped: string[] }} undated
 * @property {string | null} status
 * @property {string | null} completedDate
 * @property {boolean} recurring
 * @property {string} observedAt
 */

/** @param {unknown} value */
function normalizeSource(value) {
  return typeof value === "string" && SOURCES.includes(value) ? value : "native-observation";
}

/**
 * @param {unknown} state
 * @returns {{ complete: string[], skipped: string[], undated: { complete: string[], skipped: string[] } }}
 */
function normalizeState(state) {
  const normalized = recurrence.outcomeInstances(/** @type {any} */ (state));
  return {
    complete: normalized.complete,
    skipped: normalized.skipped,
    undated: normalized.undated,
  };
}

/** @param {TaskOutcomeState} snapshot */
function snapshotState(snapshot) {
  return {
    complete: snapshot.complete || [],
    skipped: snapshot.skipped || [],
    undated: snapshot.undated || { complete: [], skipped: [] },
  };
}

/** @param {unknown} record */
function isRecurringRecord(record) {
  const value = record ? /** @type {any} */ (record).recurrence : null;
  return value != null && String(value) !== "";
}

/**
 * Native completion day for a non-recurring task. The pinned
 * TaskCreationService/task service writes completedDate as a `YYYY-MM-DD`
 * local day; a missing or malformed value stays null (date-unavailable).
 * @param {unknown} value
 * @returns {string | null}
 */
function completedDay(value) {
  if (value == null) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/** @param {unknown} value */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * @param {{ vault: { exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void>, ensureFolder: (p: string) => Promise<void> }, path: string, clock: { timestamp: () => string } }} deps
 */
function createOutcomeStore(deps) {
  const path = deps.path;
  const clock = deps.clock;
  /** @type {{ version: number, tasks: Record<string, TaskOutcomeState>, outcomes: OutcomeEntry[] } | null} */
  let data = null;
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  /**
   * Run one store task at a time. The caller receives the task's promise while
   * the internal chain continues even when a task fails.
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  function run(task) {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async function ensureLoaded() {
    if (data) return data;
    if (await deps.vault.exists(path)) {
      const text = await deps.vault.read(path);
      /** @type {any} */
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw new Error(
          "Outcome evidence is not valid JSON: " +
            (error && error.message ? error.message : String(error))
        );
      }
      if (!parsed || typeof parsed !== "object") {
        throw new Error("Unsupported outcome evidence schema: expected an object");
      }
      if (parsed.version !== OUTCOMES_VERSION) {
        throw new Error(
          "Unsupported outcome evidence version: " +
            String(parsed.version) +
            " (expected " +
            OUTCOMES_VERSION +
            "). No data was changed."
        );
      }
      if (parsed.tasks && typeof parsed.tasks !== "object") {
        throw new Error("Unsupported outcome evidence schema: tasks must be an object");
      }
      if (parsed.outcomes && !Array.isArray(parsed.outcomes)) {
        throw new Error("Unsupported outcome evidence schema: outcomes must be an array");
      }
      data = {
        version: OUTCOMES_VERSION,
        tasks: parsed.tasks || {},
        outcomes: parsed.outcomes || [],
      };
    } else {
      data = { version: OUTCOMES_VERSION, tasks: {}, outcomes: [] };
    }
    return data;
  }

  /**
   * Copy-on-write commit: the durable file receives the candidate snapshot
   * before the in-memory cache is replaced, so a failed write publishes
   * nothing and a retry cannot observe phantom evidence.
   * @param {{ version: number, tasks: Record<string, TaskOutcomeState>, outcomes: OutcomeEntry[] }} candidate
   */
  async function persist(candidate) {
    const slash = path.lastIndexOf("/");
    const dir = slash > 0 ? path.slice(0, slash) : "";
    if (dir) await deps.vault.ensureFolder(dir);
    await deps.vault.write(path, JSON.stringify(candidate, null, 2) + "\n");
    data = candidate;
  }

  /**
   * @param {object} input
   * @param {string} input.taskId
   * @param {string | null} input.occurrenceDate
   * @param {"complete" | "skip" | "undo"} input.action
   * @param {"complete" | "skip" | null} input.undone
   * @param {string | null} input.operationId
   * @param {string | null} input.performedAt
   * @param {string} input.observedAt
   * @param {string} input.source
   * @returns {OutcomeEntry}
   */
  function makeEntry(input) {
    return {
      id: uuid(),
      taskId: String(input.taskId),
      occurrenceDate: input.occurrenceDate || null,
      action: input.action,
      undone: input.undone || null,
      operationId: input.operationId || null,
      performedAt: input.performedAt || null,
      observedAt: input.observedAt,
      source: normalizeSource(input.source),
    };
  }

  /**
   * Record observable outcome transitions for one task.
   *
   * Occurrence transitions come from the native complete_instances /
   * skipped_instances arrays. Completion transitions for non-recurring tasks
   * come from the native status/completedDate pair.
   *
   * @param {string} taskId
   * @param {Record<string, any>} after current frontmatter/task info
   * @param {{ before?: Record<string, any> | null, source?: string, operationId?: string | null, performedAt?: string | null, observedAt?: string | null, reconcileBefore?: boolean }} [context]
   * @returns {Promise<{ added: OutcomeEntry[], state: { complete: string[], skipped: string[], undated: { complete: string[], skipped: string[] } } }>}
   */
  function observe(taskId, after, context = {}) {
    return run(async () => {
      const current = await ensureLoaded();
      const observedAt = context.observedAt || clock.timestamp();
      const id = String(taskId);
      const afterState = normalizeState(after);
      const snapshot = current.tasks[id] || null;
      const tasks = Object.assign({}, current.tasks);
      const outcomes = current.outcomes.slice();
      /** @type {OutcomeEntry[]} */
      const added = [];

      /**
       * @param {{ action: "complete" | "skip" | "undo", occurrenceDate: string | null, undone: "complete" | "skip" | null }} transition
       * @param {{ source: string, operationId: string | null, performedAt: string | null }} attribution
       */
      function pushInstance(transition, attribution) {
        const entry = makeEntry({
          taskId: id,
          occurrenceDate: transition.occurrenceDate,
          action: transition.action,
          undone: transition.undone,
          operationId: attribution.operationId,
          performedAt: attribution.performedAt,
          observedAt,
          source: attribution.source,
        });
        outcomes.push(entry);
        added.push(entry);
        return entry;
      }

      /**
       * @param {{ complete: string[], skipped: string[], undated: { complete: string[], skipped: string[] } }} from
       * @param {{ complete: string[], skipped: string[], undated: { complete: string[], skipped: string[] } }} to
       * @param {{ source: string, operationId: string | null, performedAt: string | null }} attribution
       */
      function recordInstances(from, to, attribution) {
        for (const transition of recurrence.diffInstances(from, to)) {
          pushInstance(transition, attribution);
        }
      }

      /**
       * One-off completion transitions. Only a non-recurring record pair is a
       * completion outcome; a confirmed command time wins over the native
       * completion day, and an observed-only pair keeps the native day.
       * @param {Record<string, any> | null} fromRecord
       * @param {Record<string, any> | null} toRecord
       * @param {{ source: string, operationId: string | null, performedAt: string | null }} attribution
       */
      function recordCompletion(fromRecord, toRecord, attribution) {
        if (isRecurringRecord(fromRecord) || isRecurringRecord(toRecord)) return;
        const fromCompleted = !!fromRecord && fromRecord.status === "completed";
        const toCompleted = !!toRecord && toRecord.status === "completed";
        if (toCompleted && !fromCompleted) {
          pushInstance(
            { action: "complete", occurrenceDate: null, undone: null },
            Object.assign({}, attribution, {
              performedAt: attribution.performedAt || completedDay(toRecord.completedDate),
            })
          );
        } else if (!toCompleted && fromCompleted) {
          pushInstance(
            { action: "undo", occurrenceDate: null, undone: "complete" },
            attribution
          );
        }
      }

      /** @type {Record<string, any> | null} */
      let previousRecord;
      /** @type {{ complete: string[], skipped: string[], undated: { complete: string[], skipped: string[] } }} */
      let baseline;

      if (snapshot) {
        previousRecord = {
          status: snapshot.status,
          completedDate: snapshot.completedDate,
          recurrence: snapshot.recurring ? "snapshot" : "",
        };
        baseline = snapshotState(snapshot);
        if (context.before && context.reconcileBefore === true) {
          // The snapshot lagged the caller's fresh read: reconcile the
          // already-persisted change as unconfirmed observation before
          // attributing anything to the current command.
          recordInstances(baseline, normalizeState(context.before), {
            source: "native-observation",
            operationId: null,
            performedAt: null,
          });
          recordCompletion(previousRecord, context.before, {
            source: "native-observation",
            operationId: null,
            performedAt: null,
          });
          baseline = normalizeState(context.before);
          previousRecord = context.before;
        }
      } else if (context.before) {
        // First sight with a known previous state: that state existed before
        // this store observed the task and stays pre-existing.
        recordInstances(EMPTY_STATE, normalizeState(context.before), {
          source: "pre-existing",
          operationId: null,
          performedAt: null,
        });
        recordCompletion(null, context.before, {
          source: "pre-existing",
          operationId: null,
          performedAt: null,
        });
        baseline = normalizeState(context.before);
        previousRecord = context.before;
      } else {
        // First sight without a previous reference (startup reconciliation):
        // the whole observed state is pre-existing, not a live transition.
        recordInstances(EMPTY_STATE, afterState, {
          source: "pre-existing",
          operationId: null,
          performedAt: null,
        });
        recordCompletion(null, after, {
          source: "pre-existing",
          operationId: null,
          performedAt: null,
        });
        baseline = afterState;
        previousRecord = after;
      }

      // Attribute only the newly observed before -> after change.
      const attribution = {
        source: context.source || "native-observation",
        operationId: context.operationId || null,
        performedAt: context.performedAt || null,
      };
      recordInstances(baseline, afterState, attribution);
      if (previousRecord !== after) recordCompletion(previousRecord, after, attribution);

      const stateChanged =
        !snapshot ||
        !sameList(snapshot.complete, afterState.complete) ||
        !sameList(snapshot.skipped, afterState.skipped) ||
        !sameList((snapshot.undated || {}).complete, afterState.undated.complete) ||
        !sameList((snapshot.undated || {}).skipped, afterState.undated.skipped) ||
        (snapshot.status || null) !== (after && after.status ? String(after.status) : null) ||
        (snapshot.completedDate || null) !==
          (after && after.completedDate ? String(after.completedDate) : null) ||
        snapshot.recurring !== isRecurringRecord(after);

      if (added.length === 0 && !stateChanged) {
        return {
          added,
          state: { complete: baseline.complete, skipped: baseline.skipped, undated: baseline.undated },
        };
      }
      tasks[id] = {
        complete: afterState.complete,
        skipped: afterState.skipped,
        undated: afterState.undated,
        status: after && after.status ? String(after.status) : null,
        completedDate: after && after.completedDate ? String(after.completedDate) : null,
        recurring: isRecurringRecord(after),
        observedAt,
      };
      await persist({ version: OUTCOMES_VERSION, tasks, outcomes });
      return {
        added,
        state: { complete: afterState.complete, skipped: afterState.skipped, undated: afterState.undated },
      };
    });
  }

  /**
   * Finish durable evidence for an already-confirmed shared action without
   * repeating it. Used when a command applied the native change but its
   * evidence write failed: the confirmed time is replayed from the operation
   * journal, an observed-only row for the same transition is claimed rather
   * than duplicated, and the stored snapshot is brought to the current record
   * without inventing performed times for other changes.
   *
   * @param {{ taskId: string, occurrenceDate: string | null, action: "complete" | "skip" | "undo", undone?: "complete" | "skip" | null, operationId: string, performedAt: string | null, observedAt?: string | null, since?: string | null, until?: string | null, record?: Record<string, any> | null }} input
   * @returns {Promise<{ state: "repaired" | "existing", entry: OutcomeEntry }>}
   */
  function repairConfirmedOutcome(input) {
    return run(async () => {
      const current = await ensureLoaded();
      const id = String(input.taskId);
      const observedAt = input.observedAt || clock.timestamp();
      const sinceMs = input.since ? Date.parse(input.since) : null;
      const untilMs = input.until ? Date.parse(input.until) : null;
      const outcomes = current.outcomes.slice();
      const tasks = Object.assign({}, current.tasks);
      /** @param {OutcomeEntry} entry */
      const matches = (entry) =>
        entry.taskId === id &&
        (entry.occurrenceDate || null) === (input.occurrenceDate || null) &&
        entry.action === input.action;

      const owned = current.outcomes.find(
        (entry) => entry.operationId === input.operationId && matches(entry)
      );
      if (owned) {
        // Correlation may already own the row (the native event carried the
        // operation's context) with no action time; the confirmed command
        // upgrades it instead of creating a duplicate.
        if (!owned.performedAt && input.performedAt) {
          const outcomes = current.outcomes.slice();
          const index = outcomes.indexOf(owned);
          outcomes[index] = Object.assign({}, owned, { performedAt: input.performedAt });
          await persist({ version: OUTCOMES_VERSION, tasks: current.tasks, outcomes });
          return { state: "repaired", entry: clone(outcomes[index]) };
        }
        return { state: "existing", entry: clone(owned) };
      }

      // The confirmed action is the FIRST matching observation inside the
      // retained confirmation window. A later native undo/recompletion is a
      // different transition and must stay unowned instead of being claimed
      // because it happens to be newer.
      let found = -1;
      for (let index = 0; index < outcomes.length; index += 1) {
        const candidate = outcomes[index];
        if (candidate.operationId) continue;
        if (!matches(candidate)) continue;
        if (candidate.source !== "native-event" && candidate.source !== "native-observation") {
          continue;
        }
        const observedMs = Date.parse(candidate.observedAt);
        if (!Number.isFinite(observedMs)) continue;
        if (sinceMs != null && observedMs < sinceMs) continue;
        if (untilMs != null && observedMs > untilMs) continue;
        found = index;
        break;
      }

      /** @type {OutcomeEntry} */
      let entry;
      if (found >= 0) {
        entry = Object.assign({}, outcomes[found], {
          operationId: input.operationId,
          performedAt: input.performedAt || outcomes[found].performedAt || null,
        });
        outcomes[found] = entry;
      } else {
        entry = makeEntry({
          taskId: id,
          occurrenceDate: input.occurrenceDate || null,
          action: input.action,
          undone: input.undone || null,
          operationId: input.operationId,
          performedAt: input.performedAt || null,
          observedAt,
          source: "shared-command",
        });
        outcomes.push(entry);
      }

      // Bring the snapshot to the current record. Other unobserved deltas are
      // recorded observed-only, except the transition this repair owns.
      if (input.record) {
        const snapshot = tasks[id] || null;
        const baseline = snapshot
          ? snapshotState(snapshot)
          : { complete: [], skipped: [], undated: { complete: [], skipped: [] } };
        const afterState = normalizeState(input.record);
        for (const transition of recurrence.diffInstances(baseline, afterState)) {
          const duplicate =
            (transition.occurrenceDate || null) === (input.occurrenceDate || null) &&
            transition.action === input.action;
          if (duplicate) continue;
          outcomes.push(
            makeEntry({
              taskId: id,
              occurrenceDate: transition.occurrenceDate,
              action: transition.action,
              undone: transition.undone,
              operationId: null,
              performedAt: null,
              observedAt,
              source: snapshot ? "native-observation" : "pre-existing",
            })
          );
        }
        tasks[id] = {
          complete: afterState.complete,
          skipped: afterState.skipped,
          undated: afterState.undated,
          status: input.record.status ? String(input.record.status) : null,
          completedDate: input.record.completedDate
            ? String(input.record.completedDate)
            : null,
          recurring: isRecurringRecord(input.record),
          observedAt,
        };
      }

      await persist({ version: OUTCOMES_VERSION, tasks, outcomes });
      return { state: "repaired", entry: clone(entry) };
    });
  }

  /**
   * Attach a shared operation ID to an unclaimed native observation of the
   * same transition. The shared command then confirms the action time, so an
   * observed-only entry is upgraded with the command's performed_at.
   *
   * The same operation ID is never attached to two different outcomes: an
   * existing claim with a matching identity is returned as-is, and a changed
   * identity is reported as a conflict instead of being silently reassigned.
   *
   * @param {string} taskId
   * @param {{ operationId: string, occurrenceDate: string | null, action: "complete" | "skip" | "undo", since?: string | null, until?: string | null, performedAt?: string | null }} input
   * @returns {Promise<{ state: "existing" | "claimed" | "conflict" | "none", entry?: OutcomeEntry }>}
   */
  function claim(taskId, input) {
    return run(async () => {
      const current = await ensureLoaded();
      const id = String(taskId);
      /** @param {OutcomeEntry} entry */
      const matches = (entry) =>
        entry.taskId === id &&
        (entry.occurrenceDate || null) === (input.occurrenceDate || null) &&
        entry.action === input.action;

      const owned = current.outcomes.filter((entry) => entry.operationId === input.operationId);
      if (owned.length > 0) {
        const existing = owned.find(matches);
        if (existing) return { state: "existing", entry: clone(existing) };
        return { state: "conflict", entry: clone(owned[owned.length - 1]) };
      }

      const sinceMs = input.since ? Date.parse(input.since) : null;
      const untilMs = input.until ? Date.parse(input.until) : null;
      // The first matching observation inside the retained window is the
      // command's own transition; a later native undo/recompletion is a
      // different transition and must not be claimed just because it is newer.
      let found = -1;
      for (let index = 0; index < current.outcomes.length; index += 1) {
        const entry = current.outcomes[index];
        if (entry.operationId) continue;
        if (!matches(entry)) continue;
        if (entry.source !== "native-event" && entry.source !== "native-observation") continue;
        const observedMs = Date.parse(entry.observedAt);
        if (!Number.isFinite(observedMs)) continue;
        if (sinceMs != null && observedMs < sinceMs) continue;
        if (untilMs != null && observedMs > untilMs) continue;
        found = index;
        break;
      }
      if (found < 0) return { state: "none" };
      const outcomes = current.outcomes.slice();
      const updated = Object.assign({}, outcomes[found], {
        operationId: input.operationId,
        // A confirmed shared command time is more precise than an
        // observed-only entry's native completion day; keep the known value
        // when the command carries none.
        performedAt: input.performedAt || outcomes[found].performedAt || null,
      });
      outcomes[found] = updated;
      await persist({ version: OUTCOMES_VERSION, tasks: current.tasks, outcomes });
      return { state: "claimed", entry: clone(updated) };
    });
  }

  /**
   * Attach a confirmed shared command time to this operation's own evidence.
   * A correlated native event proves the command caused the mutation; only the
   * confirmed command supplies performed_at (the event timestamp is delivery
   * time).
   * @param {{ taskId: string, occurrenceDate: string | null, action: "complete" | "skip" | "undo", operationId: string, performedAt: string | null }} input
   * @returns {Promise<{ state: "confirmed" | "already-confirmed" | "none", entry?: OutcomeEntry }>}
   */
  function confirm(input) {
    return run(async () => {
      const current = await ensureLoaded();
      const id = String(input.taskId);
      let found = -1;
      for (let index = 0; index < current.outcomes.length; index += 1) {
        const entry = current.outcomes[index];
        if (entry.operationId !== input.operationId) continue;
        if (entry.taskId !== id) continue;
        if ((entry.occurrenceDate || null) !== (input.occurrenceDate || null)) continue;
        if (entry.action !== input.action) continue;
        found = index;
        break;
      }
      if (found < 0) return { state: "none" };
      const existing = current.outcomes[found];
      if (existing.performedAt || !input.performedAt) {
        return { state: "already-confirmed", entry: clone(existing) };
      }
      const outcomes = current.outcomes.slice();
      outcomes[found] = Object.assign({}, existing, { performedAt: input.performedAt });
      await persist({ version: OUTCOMES_VERSION, tasks: current.tasks, outcomes });
      return { state: "confirmed", entry: clone(outcomes[found]) };
    });
  }

  /**
   * @param {{ taskId?: string, action?: string, source?: string, since?: string }} [filter]
   * @returns {Promise<OutcomeEntry[]>}
   */
  function list(filter = {}) {
    return run(async () => {
      const current = await ensureLoaded();
      const sinceMs = filter.since ? Date.parse(filter.since) : null;
      return current.outcomes
        .filter((entry) => {
          if (filter.taskId && entry.taskId !== filter.taskId) return false;
          if (filter.action && entry.action !== filter.action) return false;
          if (filter.source && entry.source !== filter.source) return false;
          if (sinceMs != null) {
            const observedMs = Date.parse(entry.observedAt);
            if (Number.isFinite(observedMs) && observedMs < sinceMs) return false;
          }
          return true;
        })
        .map((entry) => clone(entry));
    });
  }

  /**
   * @param {string} taskId
   */
  function get(taskId) {
    return run(async () => {
      const current = await ensureLoaded();
      const snapshot = current.tasks[String(taskId)] || null;
      return snapshot ? clone(snapshot) : null;
    });
  }

  function stats() {
    return run(async () => {
      const current = await ensureLoaded();
      /** @type {Record<string, number>} */
      const byAction = {};
      for (const entry of current.outcomes) {
        byAction[entry.action] = (byAction[entry.action] || 0) + 1;
      }
      return {
        tasks: Object.keys(current.tasks).length,
        outcomes: current.outcomes.length,
        byAction,
      };
    });
  }

  /** @param {string[]} a @param {string[]} b */
  function sameList(a, b) {
    const left = Array.isArray(a) ? a : [];
    const right = Array.isArray(b) ? b : [];
    if (left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
  }

  return {
    path,
    load() {
      return run(async () => ensureLoaded());
    },
    observe,
    repairConfirmedOutcome,
    claim,
    confirm,
    list,
    get,
    stats,
  };
}

module.exports = { createOutcomeStore, OUTCOMES_VERSION, SOURCES, completedDay };
