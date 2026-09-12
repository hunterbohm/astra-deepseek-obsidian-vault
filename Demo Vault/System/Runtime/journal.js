"use strict";

/**
 * Durable local operation journal (contract C3). It stores pending operation
 * input/target identity before a file is created, the period context that
 * Periodic Notes templates read by exact target path, and the previous result
 * of each operation so a repeated submission is idempotent.
 *
 * All reads and writes share one internal queue, so a delayed older write can
 * never overwrite newer acknowledged data: each mutation persists before the
 * next one starts.
 */

/**
 * @typedef {object} JournalOperation
 * @property {string} operationId
 * @property {string} kind
 * @property {string} state
 * @property {Record<string, unknown>} input
 * @property {string | null} recordId
 * @property {string | null} createdPath
 * @property {string | null} targetPath
 * @property {string} createdAt
 * @property {string} updatedAt
 * @property {Record<string, unknown> | null} result
 * @property {Record<string, unknown> | null} error
 * @property {Record<string, unknown> | null} error
 * @property {number} [seq] durable monotonic sequence assigned on every write
 * @property {Record<string, unknown> | null} [evidence] confirmed action context awaiting durable outcome evidence
 */

/**
 * @typedef {object} PeriodContext
 * @property {string} operationId
 * @property {string} recordId
 * @property {string} kind
 * @property {string} date period date (daily date or the week's Sunday)
 * @property {string} [week_start] Sunday week identity for weekly periods
 * @property {string} [daily_path] actual ensured creation-day daily path
 * @property {string} [dispatch_attempted_at] durable evidence that the native current-period command was invoked
 * @property {string} dateCreated
 * @property {string} created_day
 * @property {string} created_timezone
 */

/**
 * @param {object} deps
 * @param {{ exists: (p: string) => Promise<boolean>, read: (p: string) => Promise<string>, write: (p: string, c: string) => Promise<void>, ensureFolder: (p: string) => Promise<void> }} deps.vault
 * @param {string} deps.path
 * @returns {object} journal accessors
 */
const JOURNAL_VERSION = 1;

function createJournal(deps) {
  const path = deps.path;
  /** @type {{ version: number, operations: Record<string, JournalOperation>, periods: Record<string, PeriodContext>, nextSeq: number } | null} */
  let data = null;
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  /**
   * Run one journal task at a time. The task's promise is returned to the
   * caller, but the internal chain continues even when a task fails.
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
          "Operation journal is not valid JSON: " +
            (error && error.message ? error.message : String(error))
        );
      }
      if (!parsed || typeof parsed !== "object") {
        throw new Error("Unsupported operation journal schema: expected an object");
      }
      if (parsed.version !== JOURNAL_VERSION) {
        throw new Error(
          "Unsupported operation journal version: " +
            String(parsed.version) +
            " (expected " +
            JOURNAL_VERSION +
            "). No data was changed."
        );
      }
      if (parsed.operations && typeof parsed.operations !== "object") {
        throw new Error("Unsupported operation journal schema: operations must be an object");
      }
      if (parsed.periods && typeof parsed.periods !== "object") {
        throw new Error("Unsupported operation journal schema: periods must be an object");
      }
      const operations = parsed.operations || {};
      // Older journals carry no sequence: derive the next value from whatever
      // durable sequence evidence already exists, then keep counting.
      let nextSeq =
        typeof parsed.nextSeq === "number" && Number.isFinite(parsed.nextSeq)
          ? parsed.nextSeq
          : 0;
      if (!nextSeq) {
        for (const operation of Object.values(operations)) {
          const value = operation && /** @type {any} */ (operation).seq;
          if (typeof value === "number" && value > nextSeq) nextSeq = value;
        }
      }
      data = {
        version: JOURNAL_VERSION,
        operations,
        periods: parsed.periods || {},
        nextSeq,
      };
    } else {
      data = { version: JOURNAL_VERSION, operations: {}, periods: {}, nextSeq: 0 };
    }
    return data;
  }

  /**
   * Copy-on-write commit: the durable file receives the candidate snapshot
   * before the in-memory cache is replaced. A failed write publishes nothing,
   * so a retry cannot see phantom pending state.
   * @param {(candidate: { operations: Record<string, JournalOperation>, periods: Record<string, PeriodContext>, nextSeq: number }) => void} mutate
   */
  async function commit(mutate) {
    const current = await ensureLoaded();
    const candidate = {
      version: current.version,
      operations: { ...current.operations },
      periods: { ...current.periods },
      nextSeq: current.nextSeq,
    };
    mutate(candidate);
    await persist(candidate);
    data = candidate;
  }

  async function persist(snapshot) {
    const slash = path.lastIndexOf("/");
    const dir = slash > 0 ? path.slice(0, slash) : "";
    if (dir) await deps.vault.ensureFolder(dir);
    await deps.vault.write(path, JSON.stringify(snapshot, null, 2) + "\n");
  }

  return {
    path,
    load() {
      return run(() => ensureLoaded());
    },
    /** @param {JournalOperation} entry */
    upsertOperation(entry) {
      return run(async () => {
        /** @type {JournalOperation} */
        let stored = entry;
        await commit((candidate) => {
          candidate.nextSeq += 1;
          stored = Object.assign({}, entry, { seq: candidate.nextSeq });
          candidate.operations[entry.operationId] = stored;
        });
        return stored;
      });
    },
    /** @param {string} operationId */
    getOperation(operationId) {
      return run(async () => {
        const current = await ensureLoaded();
        return current.operations[operationId] || null;
      });
    },
    /** @param {string} pathToFind */
    findOperationByPath(pathToFind) {
      return run(async () => {
        const current = await ensureLoaded();
        const candidates = Object.values(current.operations).filter(
          (op) => op.createdPath === pathToFind || op.targetPath === pathToFind
        );
        if (candidates.length === 0) return null;
        // Bind the template to the operation that currently owns the target:
        // a pending operation whose dispatch attempt recorded this exact path.
        // Historical dispatches are only a fallback, ordered by the durable
        // write sequence (never by timestamp strings, which zone or clock
        // offset changes can reorder). Equal sequences keep insertion order.
        candidates.sort((a, b) => {
          const aOwner = a.state === "pending" && a.createdPath === pathToFind ? 1 : 0;
          const bOwner = b.state === "pending" && b.createdPath === pathToFind ? 1 : 0;
          if (aOwner !== bOwner) return bOwner - aOwner;
          const aSeq = typeof a.seq === "number" ? a.seq : 0;
          const bSeq = typeof b.seq === "number" ? b.seq : 0;
          return bSeq - aSeq;
        });
        return candidates[0];
      });
    },
    /** @param {string} periodPath */
    getPeriod(periodPath) {
      return run(async () => {
        const current = await ensureLoaded();
        return current.periods[periodPath] || null;
      });
    },
    /** @param {string} periodPath @param {PeriodContext} context */
    putPeriod(periodPath, context) {
      return run(async () => {
        await commit((candidate) => {
          candidate.periods[periodPath] = context;
        });
        return context;
      });
    },
    allOperations() {
      return run(async () => {
        const current = await ensureLoaded();
        return { ...current.operations };
      });
    },
  };
}

module.exports = { createJournal };
