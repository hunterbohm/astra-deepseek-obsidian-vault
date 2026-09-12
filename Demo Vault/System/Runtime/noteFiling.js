"use strict";

/**
 * Inbox-note processing (ticket 13, contracts C2/C3/C6/C8).
 *
 * Clear exposes three explicit actions for one Inbox note. Each is a shared
 * `fileNote` operation that moves the same record through the vault's
 * link-preserving move adapter and verifies the same id at the resulting path
 * before reporting success:
 *
 * - put-with-work: stays `type=note`, receives the selected area/project/client
 *   associations, and moves into Resources as reference material;
 * - keep-as-resource: becomes `type=resource`, collects Type/Topic, and moves
 *   into Resources;
 * - archive: moves into Archive/Notes.
 *
 * Identity, `daily`, `origin`, creation metadata, and the authored body all
 * survive; the module never reclassifies through a template, never treats a
 * title match as identity, and never leaves the original archived boolean in
 * play (`archive.js`'s path predicate remains the single meaning).
 *
 * Archive meaning and the move primitive are shared with ticket 14; the caller
 * supplies the workflow journal, serializer, identity map, and readiness check.
 */

const { uuid, shortId } = require("./ids.js");
const { isArchivedPath, normalizeRecordPath } = require("./archive.js");
const { isResourceType, normalizeTopics, resourceTypeLabel } = require("./resources.js");
const notes = require("./notes.js");

const FILE_NOTE_KIND = "file-note";
const RESOURCES_FOLDER = "Resources";
const ARCHIVE_FOLDER = "Archive";
const ARCHIVE_NOTES_FOLDER = "Notes";

/** @type {ReadonlyArray<{ value: string, label: string }>} */
const NOTE_FILING_ACTIONS = Object.freeze([
  { value: "put-with-work", label: "Put with work" },
  { value: "keep-as-resource", label: "Keep as Resource" },
  { value: "archive", label: "Archive" },
]);

const ACTION_VALUES = Object.freeze(NOTE_FILING_ACTIONS.map((action) => action.value));

/** @param {unknown} value */
function isFilingAction(value) {
  return ACTION_VALUES.includes(String(value));
}

/** @param {unknown} value */
function filingActionLabel(value) {
  const entry = NOTE_FILING_ACTIONS.find((action) => action.value === String(value));
  return entry ? entry.label : String(value == null ? "" : value);
}

/** @param {unknown} path */
function basenameOf(path) {
  const normalized = normalizeRecordPath(path);
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/** @param {unknown} path @returns {string} the file name without `.md` */
function withoutExtension(path) {
  return String(path).replace(/\.md$/i, "");
}

// The generated template marker binds a record to its kind. Reclassifying an
// Inbox note to a Resource changes that kind in place; the record id and
// version are preserved, and nothing else in the body is touched (C7).
const MARKER_KIND_PATTERN =
  /<!-- demo-template kind=(note|resource) version=(\d+) record=([0-9a-fA-F-]+) -->/;

// The durable journal state written immediately before a move. It is never a
// returned operation state; it marks an operation whose outcome is unknown.
const PENDING_STATE = "pending";

/**
 * A durable filing record is recoverable when it captured a move whose
 * completion is not confirmed: the journal still says `pending` (the app
 * stopped between the rename and the verification), or a recorded failure
 * proves the destination already holds the record. Successes, validation-only
 * refusals, and pre-move conflicts never changed the vault, so they are not
 * recoverable.
 * @param {Record<string, any>|null} record
 * @param {Record<string, string>} STATE
 */
function isRecoverableFiling(record, STATE) {
  if (!record || String(record.kind) !== FILE_NOTE_KIND) return false;
  const state = String(record.state || "");
  if (state === STATE.SUCCESS) return false;
  if (state === PENDING_STATE) {
    return typeof record.targetPath === "string" && record.targetPath !== "";
  }
  if (state === STATE.DEPENDENCY_UNAVAILABLE) {
    const error = record.error || {};
    return error.targetExists === true || error.moved === true;
  }
  return false;
}

/**
 * @typedef {object} NoteFilingEnv
 * @property {{
 *   vault: import("./workflow.js").WorkflowDeps["vault"],
 *   journal: ReturnType<typeof import("./journal.js").createJournal>,
 *   serializer: ReturnType<typeof import("./serialize.js").createSerializer>,
 *   sleep?: import("./workflow.js").WorkflowDeps["sleep"],
 *   nowMs?: import("./workflow.js").WorkflowDeps["nowMs"],
 *   pollMs?: import("./workflow.js").WorkflowDeps["pollMs"],
 *   cacheTimeoutMs?: import("./workflow.js").WorkflowDeps["cacheTimeoutMs"]
 * }} deps
 * @property {{ resourcesFolder?: string, archiveFolder?: string }} [paths]
 * @property {Record<string, string>} STATE
 * @property {(operationId: string, kind: string, state: string, fields: Record<string, any>) => Promise<unknown>} journalRecord
 * @property {() => Promise<Map<string, string[]>>} identityMap
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} inspectInitialized
 * @property {(link: unknown, sourcePath: string | null) => Promise<Record<string, any>> | Record<string, any>} [resolveLink]
 * @property {(event: Record<string, unknown>) => void} [emit]
 */

/**
 * @param {NoteFilingEnv} env
 */
function createNoteFilingFlow(env) {
  const deps = env.deps;
  const STATE = env.STATE;
  const resourcesFolder = (env.paths && env.paths.resourcesFolder) || RESOURCES_FOLDER;
  const archiveFolder = (env.paths && env.paths.archiveFolder) || ARCHIVE_FOLDER;
  const archiveNotesFolder = archiveFolder + "/" + ARCHIVE_NOTES_FOLDER;
  // Obsidian's metadata cache lags a rename by a moment, so the identity check
  // after a move waits for it the same bounded way task-cache reads do
  // (`workflow.waitForTaskCache`) instead of reporting a false identity
  // failure. The wait is bounded and only applies while the destination exists
  // but carries no visible identity yet.
  const sleep = typeof deps.sleep === "function" ? deps.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const nowMs = typeof deps.nowMs === "function" ? deps.nowMs : () => Date.now();
  const verificationPollMs = typeof deps.pollMs === "number" && deps.pollMs > 0 ? deps.pollMs : 150;
  const verificationTimeoutMs =
    typeof deps.cacheTimeoutMs === "number" && deps.cacheTimeoutMs > 0 ? Math.min(deps.cacheTimeoutMs, 2000) : 2000;

  /** @param {string} state @param {Record<string, unknown>} extra @returns {Record<string, any>} */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /** @param {string} sourcePath */
  function resourcesDestination(sourcePath) {
    return resourcesFolder.replace(/\/+$/, "") + "/" + basenameOf(sourcePath);
  }

  /** @param {string} sourcePath */
  function archiveDestination(sourcePath) {
    return archiveNotesFolder + "/" + basenameOf(sourcePath);
  }

  /** @param {string} targetPath @param {string} recordId */
  function suggestedName(targetPath, recordId) {
    const base = basenameOf(targetPath).replace(/\.md$/i, "");
    const folder = targetPath.slice(0, targetPath.lastIndexOf("/") + 1);
    return folder + base + " (" + shortId(recordId) + ").md";
  }

  /**
   * A destination is accepted only as a relative Markdown note whose literal
   * segments stay inside the action's own folder. Dot segments are rejected
   * before normalization so a traversal cannot escape Resources or Archive.
   * @param {string} action
   * @param {unknown} target
   */
  function validateTargetPath(action, target) {
    const raw = String(target == null ? "" : target).trim();
    if (!raw) return { ok: false, reason: "empty" };
    if (raw.startsWith("/") || raw.startsWith("~")) return { ok: false, reason: "absolute" };
    if (raw.includes("\\")) return { ok: false, reason: "separator" };
    const segments = raw.split("/");
    if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
      return { ok: false, reason: "traversal" };
    }
    const normalized = normalizeRecordPath(raw);
    if (!normalized.toLowerCase().endsWith(".md")) return { ok: false, reason: "extension" };
    if (action === "archive") {
      if (!isArchivedPath(normalized)) return { ok: false, reason: "outside-archive" };
    } else {
      const prefix = resourcesFolder.replace(/\/+$/, "") + "/";
      if (!normalized.startsWith(prefix)) return { ok: false, reason: "outside-resources" };
    }
    return { ok: true, path: normalized };
  }

  /** @param {string} recordId */
  async function locateRecord(recordId) {
    const paths = (await env.identityMap()).get(String(recordId)) || [];
    if (paths.length > 1) return { state: "conflict", paths: paths.slice().sort() };
    if (paths.length === 0) return { state: "missing" };
    return { state: "found", path: paths[0] };
  }

  /**
   * Resolve one association link to a working, initialized record of the
   * expected type. Missing, ambiguous, duplicated, archived, uninitialized,
   * and wrong-type targets are distinct failures (C2/C6).
   * @param {unknown} link
   * @param {"area" | "project" | "client"} expectedType
   */
  async function resolveAssociation(link, expectedType) {
    if (typeof env.resolveLink !== "function") {
      return { state: "unavailable", link: String(link || "") };
    }
    const located = await env.resolveLink(String(link || ""), null);
    if (located.state === "ambiguous") return { state: "ambiguous", link: String(link || "") };
    if (located.state !== "found" || !located.path) {
      return { state: "missing", link: String(link || "") };
    }
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || String(frontmatter.type || "") !== expectedType || !frontmatter.id) {
      return { state: "invalid", link: String(link || "") };
    }
    const paths = (await env.identityMap()).get(String(frontmatter.id)) || [];
    if (paths.length > 1) return { state: "conflict", link: String(link || "") };
    if (isArchivedPath(located.path)) return { state: "archived", link: String(link || "") };
    const readiness = await env.inspectInitialized(located.path, {
      kind: expectedType,
      id: String(frontmatter.id),
    });
    if (!readiness.ok) return { state: "uninitialized", link: String(link || "") };
    return {
      state: "found",
      link: "[[" + withoutExtension(located.path) + "]]",
      id: String(frontmatter.id),
      path: located.path,
    };
  }

  /**
   * @param {Record<string, any>} input
   * @returns {Promise<{ fields: Record<string, string[]>, errors: Array<{ field: string, message: string }> }>}
   */
  async function resolveAssociations(input) {
    /** @type {Record<string, string[]>} */
    const fields = {};
    /** @type {Array<{ field: string, message: string }>} */
    const errors = [];
    for (const field of ["areas", "projects", "clients"]) {
      const value = input[field];
      if (value == null) continue;
      if (!Array.isArray(value) || value.length === 0) {
        errors.push({ field, message: field + " must be one or more record links." });
        continue;
      }
      const expectedType =
        field === "areas" ? "area" : field === "projects" ? "project" : "client";
      /** @type {string[]} */
      const resolved = [];
      for (const link of value) {
        if (typeof link !== "string" || !link.trim()) {
          errors.push({ field, message: field + " must be one or more record links." });
          continue;
        }
        const located = await resolveAssociation(link, expectedType);
        if (located.state !== "found" || !located.link) {
          const reason =
            located.state === "unavailable"
              ? "Relationship resolution is unavailable."
              : "Could not resolve " + String(link) + " to a working " + expectedType + ".";
          errors.push({ field, message: reason });
          continue;
        }
        if (!resolved.includes(located.link)) resolved.push(located.link);
      }
      if (resolved.length > 0) fields[field] = resolved;
    }
    return { fields, errors };
  }

  /**
   * @param {unknown} value
   * @returns {{ ok: boolean, resourceType?: string, topics?: string[], error?: string }}
   */
  function validateResourceFields(value) {
    if (!isResourceType(value)) {
      return {
        ok: false,
        error:
          "A Resource Type is required (" +
          ["book", "article", "video", "document", "reference"].join(", ") +
          ").",
      };
    }
    return { ok: true, resourceType: String(value) };
  }

  /**
   * @param {Record<string, any>} input
   */
  function describeAction(input) {
    const action = String(input.action || "");
    if (action === "put-with-work") {
      return {
        action,
        associations: input.associations && typeof input.associations === "object"
          ? input.associations
          : {},
      };
    }
    if (action === "keep-as-resource") {
      return {
        action,
        resourceType: input.resourceType == null ? null : String(input.resourceType),
        topics: normalizeTopics(input.topics),
      };
    }
    return { action: "archive" };
  }

  /**
   * Observed state after a move attempt, reported as facts rather than an
   * assumed full success or full failure. The read waits out the metadata-cache
   * lag Obsidian shows immediately after a rename or a frontmatter write, and
   * stops as soon as the cache can answer: the destination carries this record
   * with the expected kind, the destination is absent, or another record owns
   * it (a real conflict, never a lag). Reaching the deadline leaves
   * `targetId`/`targetType` exactly as the cache reported them, and callers
   * treat an identity or kind the cache never confirmed as unconfirmed rather
   * than as a verdict.
   * @param {string} recordId
   * @param {string} sourcePath
   * @param {string} targetPath
   * @param {string} [expectedKind]
   */
  async function observeMove(recordId, sourcePath, targetPath, expectedKind) {
    const deadline = nowMs() + verificationTimeoutMs;
    for (;;) {
      const sourceExists = await deps.vault.exists(sourcePath);
      const targetExists = await deps.vault.exists(targetPath);
      const targetFm = targetExists ? await deps.vault.getFrontmatter(targetPath) : null;
      const targetId = targetFm && targetFm.id != null ? String(targetFm.id) : null;
      const targetType = targetFm && targetFm.type != null ? String(targetFm.type) : null;
      const observed = {
        sourceExists,
        targetExists,
        targetId: targetId,
        targetType: targetType,
        targetHasId: !!targetId && targetId === String(recordId),
        targetKindMatches: expectedKind ? targetType === expectedKind : true,
      };
      // Another record provably owns the destination: judge immediately.
      if (targetId !== null && !observed.targetHasId) return observed;
      // The move did not land at all, or the destination carries this record
      // with the kind the operation promised.
      if (!observed.targetExists) return observed;
      if (observed.targetHasId && observed.targetKindMatches) return observed;
      if (nowMs() >= deadline) return observed;
      await sleep(verificationPollMs);
    }
  }

  /**
   * Apply the pending metadata at the resulting path. Idempotent: a retry that
   * already applied it changes nothing.
   * @param {{ recordId: string, action: string, resourceType?: string | null, topics?: string[], associations?: Record<string, string[]> }} plan
   * @param {string} path
   */
  async function applyMetadata(plan, path) {
    if (plan.action === "archive") return;
    if (plan.action === "keep-as-resource") {
      await deps.vault.updateFrontmatter(path, (frontmatter) => {
        frontmatter.type = "resource";
        frontmatter.resource_type = plan.resourceType;
        frontmatter.topics = Array.isArray(plan.topics) ? plan.topics.slice() : [];
      });
      // Ticket 16: the record kind also lives in the sidecar; a comment-free
      // note keeps its kind there, while a legacy note still carrying the
      // template marker gets the marker rewritten in place.
      if (plan.recordId && typeof deps.vault.recordKind === "function") {
        await deps.vault.recordKind(path, "resource");
      }
      const content = await deps.vault.read(path);
      const next = content.replace(MARKER_KIND_PATTERN, (match, kind, version, recordId) =>
        kind === "resource"
          ? match
          : "<!-- demo-template kind=resource version=" + version + " record=" + recordId + " -->"
      );
      if (next !== content) await deps.vault.write(path, next);
      return;
    }
    const associations = plan.associations || {};
    await deps.vault.updateFrontmatter(path, (frontmatter) => {
      for (const field of ["areas", "projects", "clients"]) {
        const selected = associations[field];
        if (!Array.isArray(selected) || selected.length === 0) continue;
        const existing = Array.isArray(frontmatter[field])
          ? frontmatter[field].map((entry) => String(entry))
          : [];
        const merged = existing.slice();
        for (const link of selected) if (!merged.includes(link)) merged.push(link);
        frontmatter[field] = merged;
      }
    });
  }

  /**
   * The identity currently stored at a path, waiting out the metadata-cache lag
   * that follows a move or a frontmatter write. A visible *different* id is a
   * real refusal and is returned immediately. An id the cache never exposes is
   * reported as `identity-unavailable`, which every caller treats as
   * unconfirmed (nothing was written and nothing was disproved) instead of as a
   * conflict, because the move may already have happened.
   * @param {string} path
   * @param {string} recordId
   * @returns {Promise<{ ok: boolean, reason: string | null, frontmatter: Record<string, any> | null, unavailable?: boolean }>}
   */
  async function identityAt(path, recordId) {
    const deadline = nowMs() + verificationTimeoutMs;
    for (;;) {
      if (!(await deps.vault.exists(path))) {
        return { ok: false, reason: "missing", frontmatter: null };
      }
      const frontmatter = await deps.vault.getFrontmatter(path);
      const observedId = frontmatter && frontmatter.id != null ? String(frontmatter.id) : null;
      if (observedId !== null) {
        if (observedId !== String(recordId)) {
          return { ok: false, reason: "identity-mismatch", frontmatter };
        }
        return { ok: true, reason: null, frontmatter };
      }
      if (nowMs() >= deadline) {
        return { ok: false, reason: "identity-unavailable", frontmatter: null, unavailable: true };
      }
      await sleep(verificationPollMs);
    }
  }

  /**
   * Reverify identity immediately before every post-move metadata write. A
   * destination that a racing write occupied with another record is never
   * rewritten: the write is refused and the caller reports the conflict from
   * the observed state instead of mutating an unrelated file. The read waits out
   * the metadata-cache lag, so a destination that has merely not been re-indexed
   * yet still receives its metadata instead of being silently skipped.
   * @param {{ recordId: string, action: string, resourceType?: string | null, topics?: string[], associations?: Record<string, string[]> }} plan
   * @param {string} path
   * @returns {Promise<{ ok: true } | { ok: false, reason: string, observedId: string | null, unavailable: boolean }>}
   */
  async function applyMetadataForRecord(plan, path) {
    const current = await identityAt(path, plan.recordId);
    if (!current.ok) {
      return {
        ok: false,
        reason: current.reason || "identity-mismatch",
        unavailable: current.reason === "identity-unavailable",
        observedId:
          current.frontmatter && current.frontmatter.id != null
            ? String(current.frontmatter.id)
            : null,
      };
    }
    await applyMetadata(plan, path);
    return { ok: true };
  }

  /**
   * Report an operation whose destination exists but whose expected identity or
   * kind the metadata cache never confirmed. Nothing was disproved and nothing
   * is written: the durable `pending` record captured before the move is left
   * exactly as it is, which is what keeps the moved note recoverable, and the
   * caller gets `dependency-unavailable` so the surface can offer a retry.
   * @param {Record<string, any>} input
   * @param {{ targetExists: boolean, targetId: string | null, targetType: string | null }} observed
   * @param {string} code
   * @param {string} message
   * @returns {Record<string, any>}
   */
  function reportUnconfirmed(input, observed, code, message, details) {
    const error = Object.assign(
      {
        code: code,
        message: message,
        targetPath: input.targetPath,
        targetExists: observed.targetExists,
        moved: observed.targetExists === true,
        observedId: observed.targetId,
        observedKind: observed.targetType,
        expectedId: input.recordId,
        expectedKind: input.kind,
      },
      details || {}
    );
    return result(STATE.DEPENDENCY_UNAVAILABLE, {
      operationId: input.operationId,
      recordId: input.recordId,
      action: input.action,
      title: input.title,
      previousPath: input.previousPath,
      path: observed.targetExists ? input.targetPath : input.previousPath,
      targetPath: input.targetPath,
      error,
    });
  }

  /**
   * Turn a blocked destination guard into the operation result, so no caller can
   * ignore it and let verification misdiagnose the outcome. A destination that
   * provably holds another record is a terminal conflict; an identity the cache
   * never exposed leaves the durable `pending` untouched and recoverable.
   * @param {{ ok: boolean, reason?: string | null, observedId?: string | null, unavailable?: boolean }} gate
   * @param {Record<string, any>} input
   * @returns {Promise<Record<string, any>>}
   */
  async function refuseMetadataWrite(gate, input) {
    const observedId = gate.observedId == null ? null : String(gate.observedId);
    if (gate.reason === "missing") {
      // The destination does not exist: nothing may claim it does. The durable
      // `pending` record is left exactly as it is, because a retry re-resolves
      // the record by identity and files the note once it is available.
      return reportUnconfirmed(
        input,
        { targetExists: false, targetId: null, targetType: null },
        "file-note-destination-missing",
        "Filing could not be verified. The note is not at its new location.",
        { reason: gate.reason }
      );
    }
    if (observedId !== null) {
      const error = {
        code: "destination-conflict",
        message: "Another record already uses " + basenameOf(input.targetPath) + ".",
        observedId: observedId,
        targetExists: true,
      };
      await env.journalRecord(input.operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
        input: { recordId: input.recordId, action: input.action, targetPath: input.targetPath },
        recordId: input.recordId,
        createdPath: input.previousPath,
        targetPath: input.targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId: input.operationId,
        recordId: input.recordId,
        action: input.action,
        title: input.title,
        previousPath: input.previousPath,
        path: input.previousPath,
        targetPath: input.targetPath,
        suggestedPath: suggestedName(input.targetPath, input.recordId),
        error,
      });
    }
    return reportUnconfirmed(
      input,
      { targetExists: true, targetId: null, targetType: null },
      "file-note-identity-unavailable",
      "Filing could not be verified. Retry when the note is available.",
      { reason: gate.reason }
    );
  }

  /**
   * Apply the captured metadata behind the destination guard. Returns the result
   * to report when the guard refused, or null when the metadata was applied and
   * the caller should verify the move.
   * @param {Record<string, any>} input
   * @returns {Promise<Record<string, any> | null>}
   */
  async function applyMetadataOrRefuse(input) {
    const gate = await applyMetadataForRecord(
      {
        recordId: input.recordId,
        action: input.action,
        resourceType: input.resourceType == null ? null : input.resourceType,
        topics: Array.isArray(input.topics) ? input.topics : [],
        associations: input.associations || {},
      },
      input.targetPath
    );
    if (gate.ok) return null;
    return refuseMetadataWrite(gate, input);
  }

  /**
   * Compare two association field sets as sets, so link order does not matter
   * but membership does.
   * @param {Record<string, unknown>} left
   * @param {Record<string, unknown>} right
   */
  function sameFieldSets(left, right) {
    for (const field of ["areas", "projects", "clients"]) {
      /** @type {unknown} */
      const leftValue = left ? left[field] : null;
      /** @type {unknown} */
      const rightValue = right ? right[field] : null;
      const a = Array.isArray(leftValue) ? leftValue.map(String) : [];
      const b = Array.isArray(rightValue) ? rightValue.map(String) : [];
      if (a.length !== b.length) return false;
      const sortedA = a.slice().sort();
      const sortedB = b.slice().sort();
      for (let index = 0; index < sortedA.length; index += 1) {
        if (sortedA[index] !== sortedB[index]) return false;
      }
    }
    return true;
  }

  /**
   * A replayed operation must carry the same action-defining input it captured.
   * A supplied field that differs is an input conflict; an omitted field leaves
   * the captured value in force, so an idempotent retry stays idempotent.
   * @param {Record<string, any>} captured
   * @param {Record<string, any>} input
   * @param {string} action
   * @returns {Promise<Record<string, any> | null>} an error, or null when equal
   */
  async function compareCapturedInput(captured, input, action) {
    /** @param {string} field */
    const changed = (field) => ({
      code: "operation-input-changed",
      message:
        "Operation already captured a different " + field + "; start a new action to change it.",
    });
    if (action === "keep-as-resource") {
      if (
        input.resourceType != null &&
        String(input.resourceType) !==
          String(captured.resourceType == null ? "" : captured.resourceType)
      ) {
        return changed("Resource Type");
      }
      if (input.topics != null) {
        const next = normalizeTopics(input.topics);
        const prior = normalizeTopics(captured.topics);
        if (JSON.stringify(next) !== JSON.stringify(prior)) return changed("Topics");
      }
    }
    if (action === "put-with-work" && input.associations != null) {
      const resolved = await resolveAssociations(
        input.associations && typeof input.associations === "object" ? input.associations : {}
      );
      if (resolved.errors.length > 0) return changed("associations");
      if (!sameFieldSets(resolved.fields, captured.associations || {})) {
        return changed("associations");
      }
    }
    return null;
  }

  /**
   * Verify the resulting path carries the same identity and the expected kind,
   * that the source no longer holds a duplicate, and only then report success.
   * @param {{ operationId: string, recordId: string, title: string, previousPath: string, targetPath: string, action: string, kind: string, resourceType: string | null, topics: string[], associations: Record<string, string[]> }} input
   */
  async function verifyMove(input) {
    const {
      operationId,
      recordId,
      title,
      previousPath,
      targetPath,
      action,
      kind,
    } = input;
    const observed = await observeMove(recordId, previousPath, targetPath, kind);
    const facts = {
      previousPath,
      path: targetPath,
      targetPath,
      targetExists: observed.targetExists,
      targetId: observed.targetId,
    };
    // The destination exists but the cache never exposed an identity: nothing
    // was verified, and nothing was disproved. The move already happened, so
    // the durable `pending` record is left exactly as it is and the operation
    // stays recoverable instead of becoming a terminal conflict that would
    // strand the moved note.
    if (observed.targetExists && !observed.targetHasId && observed.targetId === null) {
      return reportUnconfirmed(
        input,
        observed,
        "file-note-identity-unavailable",
        "Filing could not be verified. Retry when the note is available."
      );
    }
    if (!observed.targetExists || !observed.targetHasId) {
      const error = {
        code: "file-note-verification-failed",
        message:
          "The record was not verified at " +
          targetPath +
          "; it does not carry id " +
          recordId +
          ".",
        targetExists: observed.targetExists,
        observedId: observed.targetId,
      };
      await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
        input: { recordId, action, targetPath },
        recordId,
        createdPath: previousPath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        action,
        title,
        previousPath,
        path: observed.targetExists ? targetPath : previousPath,
        targetPath,
        error,
      });
    }
    if (observed.sourceExists && previousPath !== targetPath) {
      const error = {
        code: "file-note-duplicate",
        message:
          "The original record still exists at " +
          previousPath +
          "; the move did not preserve identity in one place.",
      };
      await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
        input: { recordId, action, targetPath },
        recordId,
        createdPath: previousPath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        action,
        title,
        previousPath,
        path: targetPath,
        targetPath,
        error,
      });
    }
    if (observed.targetType !== kind) {
      // The destination carries this record but the cache still reports a kind
      // the operation did not promise. The metadata write already ran behind the
      // destination guard, so this is the cache lagging the write, not a
      // verdict; a retry re-applies the metadata idempotently, so the operation
      // stays recoverable instead of being stranded in a terminal conflict.
      return reportUnconfirmed(
        input,
        observed,
        "file-note-kind-unconfirmed",
        "Filing could not be verified. Retry when the note is available."
      );
    }
    const success = result(STATE.SUCCESS, {
      operationId,
      recordId,
      action,
      actionLabel: filingActionLabel(action),
      title,
      recordType: kind,
      previousPath,
      path: targetPath,
      targetPath,
      archived: isArchivedPath(targetPath),
      resourceType: kind === "resource" ? input.resourceType : null,
      topics: kind === "resource" ? input.topics : [],
      associations: input.associations,
      initialized: true,
    });
    await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.SUCCESS, {
      input: {
        recordId,
        action,
        targetPath,
        associations: input.associations || {},
        resourceType: input.resourceType == null ? null : input.resourceType,
        topics: Array.isArray(input.topics) ? input.topics.slice() : [],
      },
      recordId,
      createdPath: previousPath,
      targetPath,
      result: success,
    });
    if (typeof env.emit === "function") {
      env.emit({
        type: "note-filed",
        action,
        recordId,
        path: targetPath,
        previousPath,
      });
    }
    return success;
  }

  /**
   * Whole `fileNote` operation. The prior-operation check, validation, plan
   * capture, move, metadata application, and verification run under the
   * operation and record locks so a retry is idempotent and a concurrent
   * caller cannot interleave.
   * @param {Record<string, any>} input
   */
  async function fileNote(input = {}) {
    const operationId = input.operationId ? String(input.operationId) : uuid();
    const recordId = String(input.recordId || "");
    const action = String(input.action || "");
    if (!recordId) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        error: { code: "missing-record-id", message: "An explicit record id is required." },
      });
    }
    if (!isFilingAction(action)) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        recordId,
        error: {
          code: "unknown-action",
          message:
            "Choose Put with work, Keep as Resource, or Archive; got " +
            (action || "nothing") +
            ".",
        },
      });
    }
    if (input.cancel === true) {
      return result(STATE.CANCELLED, { operationId, recordId, action });
    }
    const requestedTarget = input.targetPath == null ? null : String(input.targetPath);

    return deps.serializer.run("file-note-op:" + operationId, () =>
      deps.serializer.run("file-note:" + recordId, async () => {
        const prior = await deps.journal.getOperation(operationId);
        if (prior) {
          if (prior.kind !== FILE_NOTE_KIND) {
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              error: {
                code: "operation-kind-mismatch",
                message:
                  "Operation " + operationId + " belongs to " + String(prior.kind) + ", not " + FILE_NOTE_KIND + ".",
              },
            });
          }
          const priorRequest = /** @type {Record<string, any>} */ (prior.input || {});
          const boundRecordId = prior.recordId != null ? String(prior.recordId) : null;
          if (boundRecordId !== null && boundRecordId !== recordId) {
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              error: {
                code: "operation-input-changed",
                message: "Operation " + operationId + " already belongs to a different record.",
              },
            });
          }
          if (priorRequest.action && String(priorRequest.action) !== action) {
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              error: {
                code: "operation-input-changed",
                message:
                  "Operation " + operationId + " already captured the " + filingActionLabel(priorRequest.action) + " action.",
              },
            });
          }
          const storedTarget =
            priorRequest.targetPath != null
              ? String(priorRequest.targetPath)
              : prior.targetPath != null
                ? String(prior.targetPath)
                : null;
          if (
            requestedTarget !== null &&
            storedTarget !== null &&
            normalizeRecordPath(requestedTarget) !== normalizeRecordPath(storedTarget)
          ) {
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              error: {
                code: "operation-input-changed",
                message:
                  "Operation " + operationId + " already captured a destination; start a new action for a different one.",
              },
            });
          }
          // A replayed operation must repeat its whole captured input, not just
          // its action: a different Type, Topic set, or association set is an
          // input conflict rather than a stale success.
          const changedInput = await compareCapturedInput(priorRequest, input, action);
          if (changedInput) {
            return result(STATE.CONFLICT, { operationId, recordId, action, error: changedInput });
          }
          if (prior.state === STATE.SUCCESS) {
            const base = /** @type {Record<string, any>} */ (
              prior.result || result(STATE.SUCCESS, { operationId, recordId, action })
            );
            const located = await locateRecord(recordId);
            if (located.state === "conflict") {
              // A replay never reports success while the identity is duplicated.
              return result(STATE.CONFLICT, {
                operationId,
                recordId,
                action,
                paths: located.paths,
                error: {
                  code: "duplicate-record-identity",
                  message: "More than one user record carries id " + recordId + ".",
                  paths: located.paths,
                },
              });
            }
            if (located.state === "found" && located.path && located.path !== base.path) {
              return Object.assign({}, base, { path: located.path, relocated: true });
            }
            if (located.state === "missing") {
              return result(STATE.INITIALIZATION_INCOMPLETE, {
                operationId,
                recordId,
                action,
                path: typeof base.path === "string" ? base.path : null,
                error: {
                  code: "original-target-missing",
                  message: "The processed note is no longer present; no replacement was created.",
                },
              });
            }
            return base;
          }
          if (prior.state === STATE.CONFLICT || prior.state === STATE.VALIDATION_ERROR) {
            return (
              prior.result ||
              result(prior.state, { operationId, recordId, action, error: prior.error || null })
            );
          }
          // Resume a pending move from the captured plan, never a new one.
          const storedPlan = storedTarget || priorRequest.targetPath;
          if (storedPlan) {
            return resumePending({
              operationId,
              recordId,
              action,
              requestedPlan: /** @type {Record<string, any>} */ (Object.assign({}, priorRequest, { action })),
            });
          }
        }

        const located = await locateRecord(recordId);
        if (located.state === "conflict") {
          const error = {
            code: "duplicate-record-identity",
            message: "More than one user record carries id " + recordId + ".",
            paths: located.paths,
          };
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
            input: { recordId, action, targetPath: requestedTarget },
            recordId,
            error,
          });
          return result(STATE.CONFLICT, {
            operationId,
            recordId,
            action,
            paths: located.paths,
            error,
          });
        }
        if (located.state === "missing") {
          const error = {
            code: "record-not-found",
            message: "No user record carries id " + recordId + ".",
          };
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
            input: { recordId, action, targetPath: requestedTarget },
            recordId,
            error,
          });
          return result(STATE.VALIDATION_ERROR, { operationId, recordId, action, error });
        }

        const sourcePath = located.path;
        const frontmatter = await deps.vault.getFrontmatter(sourcePath);
        if (!frontmatter || !frontmatter.id) {
          const error = {
            code: "record-not-initialized",
            message: "The record at " + sourcePath + " has no readable identity.",
          };
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.INITIALIZATION_INCOMPLETE, {
            input: { recordId, action, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            recordId,
            action,
            path: sourcePath,
            error,
          });
        }
        if (String(frontmatter.type || "") !== "note") {
          const error = {
            code: "unsupported-record-type",
            message:
              "Only an Inbox note can be processed here; " +
              (frontmatter.type || "this record") +
              " is not a note.",
          };
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
            input: { recordId, action, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.VALIDATION_ERROR, {
            operationId,
            recordId,
            action,
            path: sourcePath,
            error,
          });
        }
        if (isArchivedPath(sourcePath) && action !== "archive") {
          const error = {
            code: "record-archived",
            message: "This note is already archived; it is no longer in the note inbox.",
          };
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
            input: { recordId, action, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.VALIDATION_ERROR, {
            operationId,
            recordId,
            action,
            path: sourcePath,
            error,
          });
        }
        const readiness = await env.inspectInitialized(sourcePath, { kind: "note", id: recordId });
        if (!readiness.ok) {
          const error = {
            code: "note-not-initialized",
            message: "The note is not initialized: " + readiness.reason,
          };
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.INITIALIZATION_INCOMPLETE, {
            input: { recordId, action, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            recordId,
            action,
            path: sourcePath,
            error,
          });
        }
        const title = frontmatter.title ? String(frontmatter.title) : basenameOf(sourcePath).replace(/\.md$/i, "");

        // Already archived by an earlier successful action: report the existing
        // state instead of moving again.
        if (action === "archive" && isArchivedPath(sourcePath)) {
          const success = result(STATE.SUCCESS, {
            operationId,
            recordId,
            action,
            actionLabel: filingActionLabel(action),
            title,
            recordType: "note",
            previousPath: sourcePath,
            path: sourcePath,
            targetPath: sourcePath,
            archived: true,
            alreadyArchived: true,
            initialized: true,
          });
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.SUCCESS, {
            input: { recordId, action, targetPath: sourcePath },
            recordId,
            createdPath: sourcePath,
            targetPath: sourcePath,
            result: success,
          });
          return success;
        }

        const plan = describeAction(Object.assign({}, input, { action }));
        if (plan.action === "put-with-work") {
          const resolved = await resolveAssociations(plan.associations || {});
          if (resolved.errors.length > 0) {
            const error = {
              code: "invalid-associations",
              message: resolved.errors.map((entry) => entry.message).join(" "),
              errors: resolved.errors,
            };
            await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
              input: { recordId, action, targetPath: requestedTarget },
              recordId,
              createdPath: sourcePath,
              error,
            });
            return result(STATE.VALIDATION_ERROR, { operationId, recordId, action, error });
          }
          if (Object.keys(resolved.fields).length === 0) {
            const error = {
              code: "missing-associations",
              message: "Choose an area, project, or client to file this note with.",
            };
            await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
              input: { recordId, action, targetPath: requestedTarget },
              recordId,
              createdPath: sourcePath,
              error,
            });
            return result(STATE.VALIDATION_ERROR, { operationId, recordId, action, error });
          }
          plan.associations = resolved.fields;
        }
        if (plan.action === "keep-as-resource") {
          const validation = validateResourceFields(plan.resourceType);
          if (!validation.ok) {
            const error = { code: "invalid-resource-type", message: validation.error };
            await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
              input: { recordId, action, targetPath: requestedTarget },
              recordId,
              createdPath: sourcePath,
              error,
            });
            return result(STATE.VALIDATION_ERROR, { operationId, recordId, action, error });
          }
          plan.resourceType = validation.resourceType;
          plan.topics = normalizeTopics(plan.topics);
        }

        const defaultTarget =
          plan.action === "archive" ? archiveDestination(sourcePath) : resourcesDestination(sourcePath);
        let targetPath = defaultTarget;
        if (requestedTarget != null) {
          const validated = validateTargetPath(plan.action, requestedTarget);
          if (!validated.ok || !validated.path) {
            const error = {
              code: "invalid-destination",
              message:
                plan.action === "archive"
                  ? "Archive destinations stay inside " + archiveFolder + "."
                  : "Filing destinations stay inside " + resourcesFolder + ".",
              reason: validated.reason,
            };
            await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.VALIDATION_ERROR, {
              input: { recordId, action, targetPath: requestedTarget },
              recordId,
              createdPath: sourcePath,
              error,
            });
            return result(STATE.VALIDATION_ERROR, { operationId, recordId, action, error });
          }
          targetPath = validated.path;
        }

        const capturedPlan = {
          recordId,
          action: plan.action,
          targetPath,
          associations: plan.associations || {},
          resourceType: plan.resourceType == null ? null : plan.resourceType,
          topics: Array.isArray(plan.topics) ? plan.topics : [],
        };

        if (sourcePath === targetPath) {
          // Nothing to move: apply the metadata and verify in place. The
          // destination guard is rechecked before the write and its verdict is
          // honoured, so a record the cache cannot show yet is never reported as
          // a terminal conflict and never rewritten.
          const inPlace = {
            operationId,
            recordId,
            title,
            previousPath: sourcePath,
            targetPath,
            action: plan.action,
            kind: plan.action === "keep-as-resource" ? "resource" : "note",
            resourceType: capturedPlan.resourceType,
            topics: capturedPlan.topics,
            associations: capturedPlan.associations,
          };
          const refusedInPlace = await applyMetadataOrRefuse(inPlace);
          if (refusedInPlace) return refusedInPlace;
          return verifyMove(inPlace);
        }

        // Collision: an existing file at the destination is either this same
        // record already moved (verify) or a different record (explicit
        // resolution).
        if (await deps.vault.exists(targetPath)) {
          const existing = await deps.vault.getFrontmatter(targetPath);
          if (existing && String(existing.id) === recordId) {
            const alreadyMoved = {
              operationId,
              recordId,
              title,
              previousPath: targetPath,
              targetPath,
              action: plan.action,
              kind: plan.action === "keep-as-resource" ? "resource" : "note",
              resourceType: capturedPlan.resourceType,
              topics: capturedPlan.topics,
              associations: capturedPlan.associations,
            };
            const refusedAlreadyMoved = await applyMetadataOrRefuse(alreadyMoved);
            if (refusedAlreadyMoved) return refusedAlreadyMoved;
            return verifyMove(alreadyMoved);
          }
          const error = {
            code: "destination-conflict",
            message: "Another record already uses " + basenameOf(targetPath) + ".",
          };
          const suggestion = suggestedName(targetPath, recordId);
          await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
            input: capturedPlan,
            recordId,
            createdPath: sourcePath,
            targetPath,
            error,
          });
          return result(STATE.CONFLICT, {
            operationId,
            recordId,
            action: plan.action,
            title,
            previousPath: sourcePath,
            path: sourcePath,
            targetPath,
            suggestedPath: suggestion,
            error,
          });
        }

        await env.journalRecord(operationId, FILE_NOTE_KIND, "pending", {
          input: capturedPlan,
          recordId,
          createdPath: sourcePath,
          targetPath,
        });
        const moved = {
          operationId,
          recordId,
          title,
          previousPath: sourcePath,
          targetPath,
          action: plan.action,
          kind: plan.action === "keep-as-resource" ? "resource" : "note",
          resourceType: capturedPlan.resourceType,
          topics: capturedPlan.topics,
          associations: capturedPlan.associations,
        };
        try {
          await deps.vault.rename(sourcePath, targetPath);
        } catch (error) {
          const message = error && error.message ? error.message : String(error);
          const observed = await observeMove(recordId, sourcePath, targetPath);
          if (!observed.targetExists) {
            const failure = { code: "move-failed", message, previousPath: sourcePath, targetPath };
            await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.DEPENDENCY_UNAVAILABLE, {
              input: capturedPlan,
              recordId,
              createdPath: sourcePath,
              targetPath,
              error: failure,
            });
            return result(STATE.DEPENDENCY_UNAVAILABLE, {
              operationId,
              recordId,
              action: plan.action,
              title,
              previousPath: sourcePath,
              path: sourcePath,
              targetPath,
              error: failure,
            });
          }
          // A rename can report an error after the move already landed. When the
          // cache has not exposed the destination's identity yet, that is
          // unresolved rather than a conflict: journaling a conflict here would
          // overwrite the recoverable `pending` record and strand the note, so
          // nothing is written and the operation stays retryable.
          if (observed.targetId === null) {
            return reportUnconfirmed(
              moved,
              observed,
              "file-note-identity-unavailable",
              "Filing could not be verified. Retry when the note is available."
            );
          }
          // A racing write occupied the destination with another record after
          // the pre-move check. The rename failed, the unrelated file is never
          // rewritten, and the conflict offers the distinct-name resolution.
          if (!observed.targetHasId) {
            const error = {
              code: "destination-conflict",
              message: "Another record already uses " + basenameOf(targetPath) + ".",
              observedId: observed.targetId,
            };
            const suggestion = suggestedName(targetPath, recordId);
            await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
              input: capturedPlan,
              recordId,
              createdPath: sourcePath,
              targetPath,
              error,
            });
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              action: plan.action,
              title,
              previousPath: sourcePath,
              path: sourcePath,
              targetPath,
              suggestedPath: suggestion,
              error,
            });
          }
        }

        const refusedMoved = await applyMetadataOrRefuse(moved);
        if (refusedMoved) return refusedMoved;
        return verifyMove(moved);
      })
    );
  }

  /**
   * Finish a pending operation from its captured plan. The source is resolved
   * by identity and the destination comes from the journal, never a newly
   * selected one.
   * @param {{ operationId: string, recordId: string, action: string, requestedPlan: Record<string, any> }} input
   */
  async function resumePending(input) {
    const { operationId, recordId } = input;
    const plan = input.requestedPlan || {};
    const action = String(plan.action || input.action);
    const targetPath = plan.targetPath ? String(plan.targetPath) : null;
    if (!targetPath) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        action,
        error: {
          code: "incompatible-journal-plan",
          message: "The captured filing plan has no destination; no file was moved.",
        },
      });
    }
    const located = await locateRecord(recordId);
    // Never recover into an ambiguous identity: more than one record already
    // carries this id, so writing metadata to the captured destination could
    // rewrite a record the operation never captured. Refuse before any write
    // and leave the durable `pending` record intact for a resolving action.
    if (located.state === "conflict") {
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        action,
        paths: located.paths,
        error: {
          code: "duplicate-record-identity",
          message: "More than one user record carries id " + recordId + ".",
          paths: located.paths,
        },
      });
    }
    const atTarget = await deps.vault.exists(targetPath);
    const atTargetFm = atTarget ? await deps.vault.getFrontmatter(targetPath) : null;
    const targetHasId = !!(atTargetFm && String(atTargetFm.id) === recordId);
    if (!targetHasId && located.state !== "found") {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        action,
        path: targetPath,
        error: {
          code: "original-target-missing",
          message: "The processed note is no longer present; no replacement was created.",
        },
      });
    }
    const kind = action === "keep-as-resource" ? "resource" : "note";
    const capturedPlan = {
      recordId,
      action,
      targetPath,
      associations: plan.associations || {},
      resourceType: plan.resourceType == null ? null : plan.resourceType,
      topics: Array.isArray(plan.topics) ? plan.topics : [],
    };
    if (targetHasId) {
      const resumeAtTarget = {
        operationId,
        recordId,
        title: (atTargetFm && atTargetFm.title) ? String(atTargetFm.title) : "",
        previousPath: targetPath,
        targetPath,
        action,
        kind,
        resourceType: capturedPlan.resourceType,
        topics: capturedPlan.topics,
        associations: capturedPlan.associations,
      };
      const refusedResume = await applyMetadataOrRefuse(resumeAtTarget);
      if (refusedResume) return refusedResume;
      return verifyMove(resumeAtTarget);
    }
    return performMove({
      operationId,
      recordId,
      action,
      title: "",
      sourcePath: /** @type {string} */ (located.path),
      targetPath,
      plan: capturedPlan,
      kind,
    });
  }

  /**
   * @param {{ operationId: string, recordId: string, action: string, title: string, sourcePath: string, targetPath: string, plan: Record<string, any>, kind: string }} input
   */
  async function performMove(input) {
    const { operationId, recordId, action, targetPath } = input;
    const verifyInput = {
      operationId,
      recordId,
      title: input.title,
      previousPath: input.sourcePath,
      targetPath,
      action,
      kind: input.kind,
      resourceType: input.plan.resourceType == null ? null : String(input.plan.resourceType),
      topics: Array.isArray(input.plan.topics) ? input.plan.topics : [],
      associations: input.plan.associations || {},
    };
    try {
      await deps.vault.rename(input.sourcePath, targetPath);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      const observed = await observeMove(recordId, input.sourcePath, targetPath);
      if (!observed.targetExists) {
        const failure = { code: "move-failed", message };
        await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.DEPENDENCY_UNAVAILABLE, {
          input: input.plan,
          recordId,
          createdPath: input.sourcePath,
          targetPath,
          error: failure,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId,
          action,
          title: input.title,
          previousPath: input.sourcePath,
          path: input.sourcePath,
          targetPath,
          error: failure,
        });
      }
      // The rename reported an error, but the move may have landed; when the
      // cache has not exposed the destination's identity yet the outcome is
      // unresolved, so nothing is journaled and the operation stays retryable.
      if (observed.targetId === null) {
        return reportUnconfirmed(
          verifyInput,
          observed,
          "file-note-identity-unavailable",
          "Filing could not be verified. Retry when the note is available."
        );
      }
      // A racing write occupied the destination with another record: never
      // rewrite the unrelated file, report the conflict with the resolution.
      if (!observed.targetHasId) {
        const error = {
          code: "destination-conflict",
          message: "Another record already uses " + basenameOf(targetPath) + ".",
          observedId: observed.targetId,
        };
        await env.journalRecord(operationId, FILE_NOTE_KIND, STATE.CONFLICT, {
          input: input.plan,
          recordId,
          createdPath: input.sourcePath,
          targetPath,
          error,
        });
        return result(STATE.CONFLICT, {
          operationId,
          recordId,
          action,
          title: input.title,
          previousPath: input.sourcePath,
          path: input.sourcePath,
          targetPath,
          suggestedPath: suggestedName(targetPath, recordId),
          error,
        });
      }
    }
    const refusedMetadata = await applyMetadataOrRefuse(verifyInput);
    if (refusedMetadata) return refusedMetadata;
    return verifyMove(verifyInput);
  }

  /**
   * Unfinished filings, read from the durable journal. A crash between the
   * rename and the verification leaves a `pending` record and a note that is no
   * longer in the Inbox, so this is the surface a restarted UI can recover
   * from. Nothing is written or moved here: the row carries the captured
   * request, the live ID-resolved record, the durable state, and the recorded
   * error.
   *
   * Rows are never merged: `operationId` is the immutable identity. When two
   * unfinished operations name the same record, each row lists the other in
   * `duplicateOperations`, and a record whose id resolves to more than one path
   * reports `current.status: "ambiguous"` with the paths instead of guessing.
   *
   * `request` is replay-ready: passing it to `fileNote` repeats the captured
   * input, which finishes the operation (the move resumes from the recorded
   * destination) rather than starting a new one. A row whose record id resolves
   * ambiguously is listed, but replaying it is refused before any write, with
   * the durable `pending` record left in place.
   *
   * @returns {Promise<Record<string, any>>}
   */
  async function pendingNoteFilings() {
    const operations = await deps.journal.allOperations();
    const identity = await env.identityMap();
    const records = Object.values(operations)
      .filter((record) => isRecoverableFiling(record, STATE))
      .sort((a, b) => {
        const aSeq = typeof a.seq === "number" ? a.seq : 0;
        const bSeq = typeof b.seq === "number" ? b.seq : 0;
        if (aSeq !== bSeq) return bSeq - aSeq;
        return String(a.operationId).localeCompare(String(b.operationId));
      });
    /** @type {Record<string, any>[]} */
    const rows = [];
    for (const record of records) {
      const captured =
        record.input && typeof record.input === "object"
          ? /** @type {Record<string, any>} */ (record.input)
          : {};
      const operationId = String(record.operationId || "");
      const recordId = String(record.recordId || captured.recordId || "");
      const action = captured.action != null ? String(captured.action) : null;
      const capturedTarget =
        captured.targetPath != null
          ? String(captured.targetPath)
          : record.targetPath != null
            ? String(record.targetPath)
            : null;
      const associations =
        captured.associations && typeof captured.associations === "object"
          ? { ...captured.associations }
          : {};
      const resourceType = captured.resourceType == null ? null : String(captured.resourceType);
      const topics = Array.isArray(captured.topics) ? captured.topics.slice() : [];
      const paths = (identity.get(recordId) || []).slice().sort();
      const current = {
        status: "missing",
        code: null,
        path: null,
        title: null,
        paths: [],
        atSource: false,
        atTarget: false,
        archived: false,
      };
      if (paths.length > 1) {
        current.status = "ambiguous";
        current.code = "duplicate-record-identity";
        current.paths = paths;
      } else if (paths.length === 1) {
        const path = paths[0];
        const frontmatter = await deps.vault.getFrontmatter(path);
        current.status = "resolved";
        current.path = path;
        current.title = frontmatter && frontmatter.title != null ? String(frontmatter.title) : null;
        current.atSource = record.createdPath != null && path === String(record.createdPath);
        current.atTarget = record.targetPath != null && path === String(record.targetPath);
        current.archived = isArchivedPath(path);
      } else {
        current.code = "record-not-found";
      }
      rows.push({
        operationId,
        action,
        actionLabel: action ? filingActionLabel(action) : null,
        recordId,
        createdPath: record.createdPath != null ? String(record.createdPath) : null,
        targetPath: capturedTarget,
        associations,
        resourceType,
        topics,
        request: {
          operationId,
          recordId,
          action,
          targetPath: capturedTarget,
          associations: { ...associations },
          resourceType,
          topics: topics.slice(),
        },
        state: String(record.state || ""),
        seq: typeof record.seq === "number" ? record.seq : null,
        capturedAt: record.createdAt != null ? String(record.createdAt) : null,
        updatedAt: record.updatedAt != null ? String(record.updatedAt) : null,
        error: record.error || null,
        phase: current.atTarget ? "moved-unfinished" : current.atSource ? "not-moved" : "unknown",
        current,
        duplicateOperations: [],
      });
    }
    for (const row of rows) {
      row.duplicateOperations = rows
        .filter((other) => other !== row && other.recordId === row.recordId)
        .map((other) => other.operationId);
    }
    return result(STATE.SUCCESS, { rows });
  }

  return {
    fileNote,
    pendingNoteFilings,
    destinationsFor(sourcePath, recordId) {
      return {
        putWithWork: resourcesDestination(sourcePath),
        keepAsResource: resourcesDestination(sourcePath),
        archive: archiveDestination(sourcePath),
        suggested: suggestedName(resourcesDestination(sourcePath), recordId),
      };
    },
  };
}

module.exports = {
  FILE_NOTE_KIND,
  PENDING_STATE,
  isRecoverableFiling,
  NOTE_FILING_ACTIONS,
  ACTION_VALUES,
  isFilingAction,
  filingActionLabel,
  resourceTypeLabel,
  createNoteFilingFlow,
};
