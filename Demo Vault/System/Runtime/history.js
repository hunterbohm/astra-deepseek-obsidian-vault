"use strict";

const dates = require("./dates.js");

/**
 * Daily task history store and recorder (contract C4).
 *
 * The recorder samples the shared daily selection (Overdue + Today) for the
 * current local day whether or not the daily page is open, keeps cumulative
 * membership keyed by task ID + occurrence date (one-off identity otherwise),
 * and continues refreshing an already-observed row after completion,
 * cancellation, or rescheduling removes it from the working list. Frozen
 * display values, the source ID, occurrence identity, last-observed time, and
 * the coverage state are copied into `System/Data/history.json`, which is not
 * current task state. Actual TaskNotes/outcome evidence stays the authority
 * for outcomes; this module never writes it.
 *
 * A day is:
 * - `missing` when the recorder never observed it (no day entry);
 * - `partial` when observation began after the day started, after any
 *   downtime (mobile suspension is downtime, not continuous coverage), or
 *   after a same-day gap wider than the sampling allowance;
 * - `observed` when a running session crossed that day's local midnight with
 *   no gap beyond the sampling interval (until a later same-day gap
 *   downgrades it back to `partial`).
 *
 * At rollover or restart the recorder freezes every persisted day before
 * today *before* observing the new day's state, so nothing unseen is
 * backfilled. A pass samples first and only persists once that sample is
 * successful, and it re-validates its session and local day after every
 * await, so a stop, dispose, or a pass paused across midnight can never write
 * late or post-stop values. Frozen days are immutable and read-only.
 *
 * Only vault APIs are used (read/write/exists/ensureFolder), so the module is
 * compatible with the mobile vault adapter.
 */

const HISTORY_VERSION = 1;
const DEFAULT_INTERVAL_MS = 300000;
const ROW_KEY_SEPARATOR = "@";

/** @type {{ MISSING: "missing", PARTIAL: "partial", OBSERVED: "observed" }} */
const COVERAGE = Object.freeze({
  MISSING: "missing",
  PARTIAL: "partial",
  OBSERVED: "observed",
});

/** @param {unknown} value */
function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/** @param {unknown} value @returns {string | null} */
function asText(value) {
  return value == null || value === "" ? null : String(value);
}

/**
 * Cumulative membership key: one row per task ID + occurrence date; one row
 * per one-off task. Monday and Friday occurrences of one parent are therefore
 * distinct rows in the same day.
 * @param {{ taskId?: unknown, id?: unknown, occurrenceDate?: unknown, occurrence?: { date?: unknown } | null } | null | undefined} row
 * @returns {string}
 */
function rowKey(row) {
  const source = row || {};
  const taskId = asText(source.taskId != null ? source.taskId : source.id);
  if (!taskId) return "";
  const occurrenceDate =
    asText(source.occurrenceDate) ||
    asText(source.occurrence && source.occurrence.date);
  return occurrenceDate ? taskId + ROW_KEY_SEPARATOR + occurrenceDate : taskId;
}

/** @param {unknown} value @returns {string | null} */
function occurrenceOf(value) {
  const source = /** @type {Record<string, any>} */ (value || {});
  return asText(source.occurrenceDate) || asText(source.occurrence && source.occurrence.date);
}

/**
 * Copy one observed row's display values. `firstObservedAt` is retained from
 * the earlier observation; the last observation time is always the current
 * pass.
 * @param {Record<string, any> | null} row
 * @param {string} at
 * @param {Record<string, any> | null} [previous]
 */
function normalizeRow(row, at, previous) {
  const source = row || {};
  const occurrenceDate = occurrenceOf(source);
  const taskId = asText(source.taskId != null ? source.taskId : source.id);
  return {
    key: rowKey({ taskId, occurrenceDate }),
    taskId,
    occurrenceDate,
    recurring: !!source.recurring,
    title: source.title == null ? "" : String(source.title),
    status: asText(source.status),
    scheduled: asText(source.scheduled),
    due: asText(source.due),
    projects: Array.isArray(source.projects) ? source.projects.map((entry) => String(entry)) : [],
    area: asText(source.area),
    client: asText(source.client),
    outcome:
      source.outcome && typeof source.outcome === "object"
        ? { complete: !!source.outcome.complete, skipped: !!source.outcome.skipped }
        : null,
    firstObservedAt:
      previous && previous.firstObservedAt ? previous.firstObservedAt : at,
    observedAt: at,
  };
}

/** @param {Record<string, any>} a @param {Record<string, any>} b */
function compareRows(a, b) {
  const dayA = a.scheduled || a.occurrenceDate || "";
  const dayB = b.scheduled || b.occurrenceDate || "";
  return (
    String(dayA).localeCompare(String(dayB)) ||
    String(a.title || "").localeCompare(String(b.title || "")) ||
    String(a.taskId || "").localeCompare(String(b.taskId || ""))
  );
}

/** @param {unknown} value */
function same(value, other) {
  return JSON.stringify(value === undefined ? null : value) ===
    JSON.stringify(other === undefined ? null : other);
}

/**
 * @param {{ vault: { exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void>, ensureFolder: (p: string) => Promise<void> }, path: string, clock: { timestamp: () => string } }} deps
 */
function createHistoryStore(deps) {
  const path = deps.path;
  const clock = deps.clock;
  /** @type {{ version: number, days: Record<string, any> } | null} */
  let data = null;
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();
  /**
   * Commit-boundary guard. The recorder installs a session predicate so a
   * write that was queued behind a delayed vault read/folder/write can never
   * land after the recorder stopped or a replacement runtime took over.
   * @type {() => boolean}
   */
  let active = () => true;

  /**
   * Serialize store operations. A caller receives its task's promise while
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
          "Daily history is not valid JSON: " +
            (error && error.message ? error.message : String(error))
        );
      }
      if (!parsed || typeof parsed !== "object") {
        throw new Error("Unsupported daily history schema: expected an object");
      }
      if (parsed.version !== HISTORY_VERSION) {
        throw new Error(
          "Unsupported daily history version: " +
            String(parsed.version) +
            " (expected " +
            HISTORY_VERSION +
            "). No data was changed."
        );
      }
      if (parsed.days && typeof parsed.days !== "object") {
        throw new Error("Unsupported daily history schema: days must be an object");
      }
      data = { version: HISTORY_VERSION, days: parsed.days || {} };
    } else {
      data = { version: HISTORY_VERSION, days: {} };
    }
    return data;
  }

  /**
   * Commit-boundary write. The active predicate is re-checked after the
   * folder await and immediately before the vault write, so a persistence
   * that was delayed behind vault I/O (or a stopped/replaced recorder) can
   * never land. Returns false when the write was refused.
   * @param {{ version: number, days: Record<string, any> }} candidate
   * @returns {Promise<boolean>}
   */
  async function persist(candidate) {
    if (!active()) return false;
    const slash = path.lastIndexOf("/");
    const dir = slash > 0 ? path.slice(0, slash) : "";
    if (dir) await deps.vault.ensureFolder(dir);
    if (!active()) return false;
    await deps.vault.write(path, JSON.stringify(candidate, null, 2) + "\n");
    data = candidate;
    return true;
  }

  /**
   * Create or continue a day's coverage. `force` applies an explicit session
   * decision (new session = partial, continuous rollover = observed); without
   * it a day can only be upgraded to observed, never silently downgraded.
   * @param {string} day
   * @param {{ coverage?: string, at?: string, force?: boolean }} [input]
   */
  function beginDay(day, input = {}) {
    return run(async () => {
      const current = await ensureLoaded();
      const key = String(day);
      const at = input.at || clock.timestamp();
      const requested =
        input.coverage === COVERAGE.OBSERVED ? COVERAGE.OBSERVED : COVERAGE.PARTIAL;
      const days = Object.assign({}, current.days);
      const existing = days[key] || null;
      if (existing && existing.frozen) {
        return { state: "frozen", day: key, record: clone(existing) };
      }
      if (!existing) {
        const record = {
          day: key,
          coverage: requested,
          firstObservedAt: at,
          lastObservedAt: at,
          frozen: false,
          frozenAt: null,
          rows: {},
        };
        days[key] = record;
        if (!(await persist({ version: HISTORY_VERSION, days }))) {
          return { state: "inactive", day: key };
        }
        return { state: "success", day: key, record: clone(record) };
      }
      const coverage = input.force
        ? requested
        : existing.coverage === COVERAGE.OBSERVED
          ? COVERAGE.OBSERVED
          : requested;
      if (coverage === existing.coverage) {
        return { state: "unchanged", day: key, record: clone(existing) };
      }
      const record = Object.assign({}, existing, { coverage });
      days[key] = record;
      if (!(await persist({ version: HISTORY_VERSION, days }))) {
        return { state: "inactive", day: key };
      }
      return { state: "success", day: key, record: clone(record) };
    });
  }

  /**
   * Cumulative upsert of observed rows for a non-frozen day. Rows are keyed by
   * task ID + occurrence date; a row never leaves the roster, so a task that
   * was completed, cancelled, or rescheduled after being seen keeps being
   * updated by ID until the day is frozen.
   * @param {string} day
   * @param {Array<Record<string, any>>} rows
   * @param {string} [at]
   */
  function observeRows(day, rows, at) {
    return run(async () => {
      const current = await ensureLoaded();
      const key = String(day);
      const record = current.days[key] || null;
      if (!record) return { state: "missing-day", day: key, updated: 0 };
      if (record.frozen) return { state: "frozen", day: key, updated: 0 };
      const observedAt = at || clock.timestamp();
      const rowsById = Object.assign({}, record.rows);
      let updated = 0;
      let changed = false;
      for (const row of Array.isArray(rows) ? rows : []) {
        const rowId = rowKey(row);
        if (!rowId) continue;
        const previous = rowsById[rowId] || null;
        const next = normalizeRow(row, observedAt, previous);
        updated += 1;
        if (same(previous, next)) continue;
        rowsById[rowId] = next;
        changed = true;
      }
      const lastChanged = record.lastObservedAt !== observedAt;
      if (!changed && !lastChanged) return { state: "unchanged", day: key, updated };
      const days = Object.assign({}, current.days);
      days[key] = Object.assign({}, record, {
        rows: rowsById,
        lastObservedAt: observedAt,
      });
      if (!(await persist({ version: HISTORY_VERSION, days }))) {
        return { state: "inactive", day: key, updated: 0 };
      }
      return { state: "success", day: key, updated };
    });
  }

  /**
   * One guarded observation transaction: create or continue the day, upsert
   * every collected candidate row, and advance `lastObservedAt` in a single
   * commit. Callers collect all rows (sample plus refreshed roster) first, so
   * a day is never partially persisted across awaits.
   * @param {string} day
   * @param {{ rows?: Array<Record<string, any>>, coverage?: string, forceCoverage?: boolean, at?: string }} [input]
   */
  function commitDay(day, input = {}) {
    return run(async () => {
      const current = await ensureLoaded();
      const key = String(day);
      const at = input.at || clock.timestamp();
      const rows = Array.isArray(input.rows) ? input.rows : [];
      const days = Object.assign({}, current.days);
      const existing = days[key] || null;
      if (existing && existing.frozen) {
        return { state: "frozen", day: key, coverage: existing.coverage, rows: 0 };
      }
      const requested =
        input.coverage === COVERAGE.OBSERVED ? COVERAGE.OBSERVED : COVERAGE.PARTIAL;
      const coverage = input.forceCoverage
        ? requested
        : existing
          ? existing.coverage === COVERAGE.OBSERVED || input.coverage === COVERAGE.OBSERVED
            ? COVERAGE.OBSERVED
            : COVERAGE.PARTIAL
          : requested;
      const base =
        existing || {
          day: key,
          coverage,
          firstObservedAt: at,
          lastObservedAt: at,
          frozen: false,
          frozenAt: null,
          rows: {},
        };
      const rowsById = Object.assign({}, base.rows);
      for (const row of rows) {
        const rowId = rowKey(row);
        if (!rowId) continue;
        rowsById[rowId] = normalizeRow(row, at, rowsById[rowId] || null);
      }
      days[key] = Object.assign({}, base, { coverage, rows: rowsById, lastObservedAt: at });
      if (!(await persist({ version: HISTORY_VERSION, days }))) {
        return { state: "inactive", day: key };
      }
      return { state: "success", day: key, coverage, rows: Object.keys(rowsById).length };
    });
  }

  /**
   * Record that one observation pass completed at `at` even when no row
   * changed, so "last observed" is the real last observation.
   * @param {string} day @param {string} [at]
   */
  function markObserved(day, at) {
    return run(async () => {
      const current = await ensureLoaded();
      const key = String(day);
      const record = current.days[key] || null;
      if (!record) return { state: "missing-day", day: key };
      if (record.frozen) return { state: "frozen", day: key };
      const observedAt = at || clock.timestamp();
      if (record.lastObservedAt === observedAt) {
        return { state: "unchanged", day: key, lastObservedAt: observedAt };
      }
      const days = Object.assign({}, current.days);
      days[key] = Object.assign({}, record, { lastObservedAt: observedAt });
      if (!(await persist({ version: HISTORY_VERSION, days }))) {
        return { state: "inactive", day: key };
      }
      return { state: "success", day: key, lastObservedAt: observedAt };
    });
  }

  /**
   * Freeze every persisted day strictly before `day`. This runs before the
   * new day is observed, so a restart or rollover never writes current state
   * into a past day. Frozen values are not touched again.
   * @param {string} day @param {string} [at]
   */
  function freezeDaysBefore(day, at) {
    return run(async () => {
      const current = await ensureLoaded();
      const limit = String(day);
      const frozenAt = at || clock.timestamp();
      const days = Object.assign({}, current.days);
      /** @type {string[]} */
      const frozen = [];
      for (const key of Object.keys(days)) {
        if (key >= limit) continue;
        const record = days[key];
        if (!record || record.frozen) continue;
        days[key] = Object.assign({}, record, { frozen: true, frozenAt });
        frozen.push(key);
      }
      if (frozen.length === 0) return { state: "unchanged", frozen: [] };
      if (!(await persist({ version: HISTORY_VERSION, days }))) {
        return { state: "inactive", frozen: [] };
      }
      return { state: "success", frozen: frozen.sort() };
    });
  }

  /** @param {string} day */
  function hasDay(day) {
    return run(async () => {
      const current = await ensureLoaded();
      return Object.prototype.hasOwnProperty.call(current.days, String(day));
    });
  }

  /**
   * Immutable read model for one day. Missing history is the absence of a
   * record, distinct from an observed day with zero rows.
   * @param {string} day
   */
  function readDay(day) {
    return run(async () => {
      const current = await ensureLoaded();
      const key = String(day);
      const record = current.days[key] || null;
      if (!record) {
        return {
          day: key,
          coverage: COVERAGE.MISSING,
          frozen: false,
          firstObservedAt: null,
          lastObservedAt: null,
          rows: [],
        };
      }
      return {
        day: key,
        coverage: record.coverage === COVERAGE.OBSERVED ? COVERAGE.OBSERVED : COVERAGE.PARTIAL,
        frozen: !!record.frozen,
        firstObservedAt: record.firstObservedAt || null,
        lastObservedAt: record.lastObservedAt || null,
        frozenAt: record.frozenAt || null,
        rows: Object.values(record.rows || {})
          .map((row) => clone(row))
          .sort(compareRows),
      };
    });
  }

  /** Coverage/day metadata for diagnostics and tests, without row values. */
  function listDays() {
    return run(async () => {
      const current = await ensureLoaded();
      return Object.keys(current.days)
        .sort()
        .map((day) => {
          const record = current.days[day] || {};
          return {
            day,
            coverage: record.coverage === COVERAGE.OBSERVED ? COVERAGE.OBSERVED : COVERAGE.PARTIAL,
            frozen: !!record.frozen,
            rows: Object.keys(record.rows || {}).length,
            firstObservedAt: record.firstObservedAt || null,
            lastObservedAt: record.lastObservedAt || null,
            frozenAt: record.frozenAt || null,
          };
        });
    });
  }

  function stats() {
    return run(async () => {
      const current = await ensureLoaded();
      const days = Object.keys(current.days).length;
      let rows = 0;
      for (const record of Object.values(current.days)) {
        rows += Object.keys((record && record.rows) || {}).length;
      }
      return { days, rows };
    });
  }

  return {
    path,
    load() {
      return run(async () => ensureLoaded());
    },
    beginDay,
    observeRows,
    markObserved,
    commitDay,
    freezeDaysBefore,
    hasDay,
    readDay,
    listDays,
    stats,
    /** Install the commit-boundary predicate (recorder session guard). */
    setActive(predicate) {
      active = typeof predicate === "function" ? predicate : () => true;
    },
    /** Resolve once every queued store operation has settled. */
    drain() {
      return queue.then(
        () => undefined,
        () => undefined
      );
    },
  };
}

/**
 * @param {unknown} a @param {unknown} b
 * @returns {number | null} milliseconds from a to b, or null when unparseable
 */
function elapsedMs(a, b) {
  const first = Date.parse(String(a == null ? "" : a));
  const second = Date.parse(String(b == null ? "" : b));
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
  return second - first;
}

/**
 * @param {{
 *   store: ReturnType<typeof createHistoryStore>,
 *   clock: { day: () => string, timestamp: () => string },
 *   sampleDay: (day: string) => Promise<Record<string, any>>,
 *   readTask: (taskId: string, occurrenceDate: string | null) => Promise<Record<string, any>>,
 *   subscribe?: (listener: (event: Record<string, any>) => void) => (() => void) | null,
 *   schedule?: (delayMs: number, callback: () => void) => unknown,
 *   cancelSchedule?: (handle: unknown) => void,
 *   intervalMs?: number,
 *   eventDelayMs?: number,
 *   continuousGapMs?: number,
 *   notify?: (message: string) => void
 * }} deps
 */
function createHistoryRecorder(deps) {
  const store = deps.store;
  const clock = deps.clock;
  const intervalMs = deps.intervalMs || DEFAULT_INTERVAL_MS;
  const eventDelayMs = deps.eventDelayMs != null ? deps.eventDelayMs : 500;
  const continuousGapMs =
    deps.continuousGapMs != null ? deps.continuousGapMs : intervalMs + 60000;
  const HISTORY_EVENTS = new Set([
    "task-created",
    "task-changed",
    "occurrence-resolved",
    "outcome-observed",
    "views-refreshed",
    "record-task-list-migrated",
  ]);

  let started = false;
  /**
   * Session generation. `start`/`stop` bump it so a pass that was paused on
   * an await (sample or read) can never persist anything after a stop, a
   * dispose, or a replacement recorder took over.
   */
  let generation = 0;
  let lastDay = null;
  let lastObservedAt = null;
  let running = false;
  let queued = false;
  /** Stable promise for the current stop's store drain (repeated stop calls
   * return the same promise, so a replacement runtime awaits one drain).
   * @type {Promise<void> | null} */
  let drainPromise = null;
  /** @type {(() => void) | null} */
  let unsubscribe = null;
  /** @type {unknown} */
  let intervalHandle = null;
  /** @type {unknown} */
  let eventHandle = null;

  /** @param {unknown} error */
  function reportError(error) {
    if (typeof deps.notify === "function") {
      deps.notify(
        "Daily history recording failed: " +
          (error && /** @type {any} */ (error).message
            ? /** @type {any} */ (error).message
            : String(error))
      );
    }
  }

  /**
   * Whether a day change is a continuous rollover (the app stayed running
   * across the day's local midnight and the gap is no larger than the
   * sampling interval) rather than a suspension restart.
   * @param {string} day @param {string} at
   */
  function continuousTo(day, at) {
    if (!lastDay || lastDay === day) return false;
    if (dates.addDays(lastDay, 1) !== day) return false;
    const gap = elapsedMs(lastObservedAt, at);
    return gap != null && gap >= 0 && gap <= continuousGapMs;
  }

  /**
   * One observation pass. Invariants enforced here (all four are acceptance
   * requirements, not conveniences):
   *
   * 1. Freezing persisted past days always happens first and is independent of
   *    whether the current day's sample succeeds, so a failed sample can never
   *    leave a prior day mutable.
   * 2. The current day is persisted only after a successful, valid sample, and
   *    only as one guarded transaction after every candidate row was collected
   *    in memory. A failed sample writes nothing and surfaces an explicit
   *    error instead of a silently discarded state.
   * 3. After every await the pass re-checks its session generation and the
   *    local day, and the store re-checks the same guard at its commit
   *    boundary, so a delayed vault write or a pass paused across midnight can
   *    never land under the wrong day or after `stop`/`dispose`.
   * 4. A same-day gap wider than the continuous sampling allowance downgrades
   *    `observed` to `partial` instead of claiming all-day coverage.
   * @returns {Promise<{ state: string, day?: string, frozen?: string[], coverage?: string, rows?: number, error?: { message: string } }>}
   */
  async function tick() {
    if (!started) return { state: "stopped" };
    if (running) {
      queued = true;
      return { state: "queued" };
    }
    const session = generation;
    const day = clock.day();
    const at = clock.timestamp();
    let reschedule = false;
    /** @returns {"ok" | "stopped" | "day-changed"} */
    const status = () => {
      if (!started || generation !== session) return "stopped";
      if (clock.day() !== day) return "day-changed";
      return "ok";
    };
    /** @returns {{ state: string, day?: string }} */
    const abandon = () => {
      if (status() !== "day-changed") return { state: "stopped" };
      // Midnight passed mid-pass: ask for a fresh pass so the new day is
      // observed, instead of filing late values under the previous day.
      reschedule = true;
      return { state: "day-changed", day };
    };
    /** @param {unknown} error */
    const sampleUnavailable = (error) => {
      const detail =
        error && /** @type {any} */ (error).message
          ? /** @type {any} */ (error).message
          : error
            ? String(error)
            : "";
      const message = "Daily history sample unavailable" + (detail ? ": " + detail : "");
      reportError(new Error(message));
      return { state: "sample-unavailable", day, error: { message } };
    };
    running = true;
    try {
      // Guard this session's store writes at the commit boundary, so a write
      // queued behind delayed vault I/O cannot land after stop or a restart.
      store.setActive(() => started && generation === session);
      // 1. Freeze persisted past days first: the previous day's last real
      //    observation is protected whether or not today's sample succeeds.
      const frozen = await store.freezeDaysBefore(day, at);
      if (status() !== "ok") return abandon();

      // 2. Sample current state. No current-day persistence before a valid
      //    successful sample.
      let sample;
      try {
        sample = await deps.sampleDay(day);
      } catch (error) {
        if (status() !== "ok") return abandon();
        return sampleUnavailable(error);
      }
      if (status() !== "ok") return abandon();
      if (!sample || sample.state !== "success" || !Array.isArray(sample.rows)) {
        return sampleUnavailable(
          sample && sample.error && sample.error.message ? sample.error.message : null
        );
      }

      // 3. Collect every candidate row in memory before committing once: the
      //    sample rows plus every already-observed row refreshed by immutable
      //    ID, so a row that left the working list keeps its final state.
      const candidates = sample.rows.slice();
      const existing = await store.readDay(day);
      if (status() !== "ok") return abandon();
      if (existing && existing.coverage !== COVERAGE.MISSING && !existing.frozen) {
        for (const row of existing.rows) {
          const current = await deps.readTask(row.taskId, row.occurrenceDate || null);
          if (status() !== "ok") return abandon();
          if (current && current.state === "success" && current.row) {
            candidates.push(current.row);
          }
        }
      }

      // 4. Decide coverage, then commit rows and last-observed together.
      let coverage;
      let forceCoverage = false;
      if (lastDay === null) {
        coverage = COVERAGE.PARTIAL;
        forceCoverage = true;
      } else if (lastDay !== day) {
        coverage = continuousTo(day, at) ? COVERAGE.OBSERVED : COVERAGE.PARTIAL;
        forceCoverage = true;
      } else {
        // Same day, but the session was gone longer than a sampling gap
        // (mobile suspension): all-day coverage is no longer true.
        const gap = elapsedMs(lastObservedAt, at);
        if (gap != null && gap > continuousGapMs) {
          coverage = COVERAGE.PARTIAL;
          forceCoverage = true;
        }
      }
      // The current-day commit is guarded by the captured local day as well as
      // the session, so a commit delayed behind the store queue or a vault
      // await can never land after midnight under the old day.
      store.setActive(() => started && generation === session && clock.day() === day);
      const committed = await store.commitDay(day, {
        rows: candidates,
        coverage,
        forceCoverage,
        at: clock.timestamp(),
      });
      if (status() !== "ok") return abandon();
      if (committed.state === "frozen") return { state: "frozen", day };
      if (committed.state !== "success") return { state: "inactive", day };

      lastDay = day;
      lastObservedAt = at;
      return {
        state: "success",
        day,
        frozen: (frozen && frozen.frozen) || [],
        coverage: committed.coverage,
        rows: committed.rows,
      };
    } finally {
      running = false;
      if (queued || reschedule) {
        queued = false;
        scheduleTick();
      }
    }
  }

  /** Coalesce event bursts into one delayed pass. Without a scheduler the
   * caller drives `tick()` (tests), so no unhandled async work is started.
   * The callback returns the pass promise so a host/test scheduler can await
   * it; the app's `setTimeout` ignores the return value. */
  function scheduleTick() {
    if (!started || eventHandle != null || !deps.schedule) return;
    eventHandle = deps.schedule(eventDelayMs, () => {
      eventHandle = null;
      return tick().catch(reportError);
    });
  }

  /** @param {Record<string, any>} event */
  function onEvent(event) {
    if (!started) return;
    const type = event && event.type ? String(event.type) : "";
    if (!HISTORY_EVENTS.has(type)) return;
    scheduleTick();
  }

  const api = {
    start() {
      if (started) return api;
      started = true;
      generation += 1;
      drainPromise = null;
      if (typeof deps.subscribe === "function") {
        unsubscribe = deps.subscribe(onEvent);
      }
      if (deps.schedule) {
        const loop = () => {
          intervalHandle = deps.schedule(intervalMs, () => {
            intervalHandle = null;
            const pass = tick().catch(reportError);
            if (started) loop();
            return pass;
          });
        };
        loop();
      }
      return api;
    },
    stop() {
      started = false;
      // Invalidate any in-flight pass so a released sample or read cannot
      // persist after stop, and refuse any store write not yet started.
      generation += 1;
      store.setActive(() => false);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      if (intervalHandle != null && deps.cancelSchedule) {
        deps.cancelSchedule(intervalHandle);
      }
      intervalHandle = null;
      if (eventHandle != null && deps.cancelSchedule) {
        deps.cancelSchedule(eventHandle);
      }
      eventHandle = null;
      lastDay = null;
      lastObservedAt = null;
      // Drain: resolve once every queued store write has settled, so a
      // replacement runtime never races an old one's persistence. Repeated
      // stop calls return the same promise.
      if (!drainPromise) drainPromise = store.drain();
      return drainPromise;
    },
    tick,
    onEvent,
    isRunning() {
      return started;
    },
    lastDay() {
      return lastDay;
    },
  };
  return api;
}

module.exports = {
  createHistoryStore,
  createHistoryRecorder,
  HISTORY_VERSION,
  COVERAGE,
  DEFAULT_INTERVAL_MS,
  ROW_KEY_SEPARATOR,
  rowKey,
};
