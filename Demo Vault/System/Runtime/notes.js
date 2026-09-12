"use strict";

/**
 * Non-task capture records (contract C2 note/journal, C3 QuickAdd Template
 * route, C5 creation-day queries, C7 existing daily upgrades).
 *
 * Inbox Notes and Journal Fragments are created by a QuickAdd Template choice:
 * the shared workflow allocates the identity and persists the complete
 * operation/target plan in the journal first, then dispatches the choice with
 * the planned filename variable. The template reads its metadata from that
 * pending plan and remains free of creation side effects.
 *
 * This module is deliberately separate from workflow.js so later capture
 * tickets can extend the daily composition without rewriting the shared task
 * workflow.
 */

const dates = require("./dates.js");
const { uuid, shortId } = require("./ids.js");
const { buildMetadata } = require("./metadata.js");
const schemas = require("./schemas.js");
const taskViews = require("./taskViews.js");

const JOURNAL_START = "<!-- demo:daily-journal:start -->";
const JOURNAL_END = "<!-- demo:daily-journal:end -->";
const JOURNAL_VIEW_EMBED = "![[System/Views/Daily Journal.md]]";
const DAILY_JOURNAL_REGION = [
  JOURNAL_START,
  "",
  "## Journal",
  "",
  JOURNAL_VIEW_EMBED,
  "",
  JOURNAL_END,
].join("\n");
/** Required daily body markers for the journal section (contract C7). */
const JOURNAL_REQUIRED_SECTIONS = [JOURNAL_START, JOURNAL_VIEW_EMBED, JOURNAL_END];
const SYSTEM_PATH_PREFIXES = ["System/", ".scratch/", ".obsidian/"];
const NON_RECORD_TYPES = new Set(["system", "config", "view", "template"]);

/** @param {string} path */
function basename(path) {
  return String(path).slice(String(path).lastIndexOf("/") + 1).replace(/\.md$/i, "");
}

/**
 * Filenames are built from user titles, so apply the same conservative
 * sanitization Obsidian/QuickAdd would: no path separators, restricted
 * characters, control characters, or trailing dots/spaces.
 * @param {unknown} value
 * @returns {string}
 */
function sanitizeTitle(value) {
  let text = String(value == null ? "" : value);
  text = text.replace(/[\\/:*?"<>|]/g, " ");
  text = text.replace(/[\u0000-\u001f\u007f]/g, " ");
  text = text.replace(/\s+/g, " ").trim();
  text = text.replace(/[. ]+$/g, "");
  if (text.length > 120) text = text.slice(0, 120).replace(/[. ]+$/g, "");
  return text || "Untitled";
}

/**
 * A deliberately distinct entity with a matching title receives a short-ID
 * suffix instead of silently merging (contract C2).
 * @param {string} basePath
 * @param {string} recordId
 */
function distinctPath(basePath, recordId) {
  return basePath.replace(/\.md$/i, "") + "-" + shortId(recordId) + ".md";
}

// Pinned QuickAdd normalizeTemplateFilePath strips a trailing .md, then
// .canvas, then .base from the formatted file name before appending the
// template's own extension, and its sanitizer trims trailing dots/spaces.
// Repeat that whole step until it is a true fixed point, so the supplied
// variable can never be normalized further by the native route. Each changing
// pass strictly shortens the name, so termination needs no arbitrary cap.
const NATIVE_SUFFIX_PATTERNS = [/\.md$/i, /\.canvas$/i, /\.base$/i];

/**
 * @param {string} value
 * @returns {string} the file-name base after native suffix normalization
 */
function stripNativeNoteSuffixes(value) {
  let name = String(value);
  for (;;) {
    let next = name;
    for (const pattern of NATIVE_SUFFIX_PATTERNS) next = next.replace(pattern, "");
    next = next.replace(/[. ]+$/g, "");
    if (next === name) break;
    name = next;
  }
  return name;
}

/**
 * File name base for a note title, normalized with the pinned native
 * semantics. The display title is preserved separately.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeNoteFilename(value) {
  return stripNativeNoteSuffixes(sanitizeTitle(value)).replace(/[. ]+$/g, "") || "Untitled";
}

/**
 * @param {"note" | "journal"} type
 * @param {Record<string, any>} fields
 * @param {string} timestamp
 * @returns {string} supplied title, or the captured timestamp for a fragment
 */
function captureTitle(type, fields, timestamp) {
  const supplied = fields && fields.title != null ? String(fields.title).trim() : "";
  if (supplied) return supplied;
  if (type === "journal") return String(timestamp).replace("T", " ").slice(0, 16);
  return "";
}

/**
 * @param {"note" | "journal"} type
 * @param {Record<string, any> | null | undefined} input
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateNoteInput(type, input) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  if (
    type === "note" &&
    (!input || typeof input.title !== "string" || !input.title.trim())
  ) {
    errors.push({ field: "title", message: "A note title is required." });
  }
  // Context relationships are optional; when supplied they are wikilink lists
  // (contract C2 note/journal).
  for (const field of ["areas", "projects", "clients", "contacts"]) {
    const value = input ? input[field] : null;
    if (value == null) continue;
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || !entry)) {
      errors.push({ field, message: field + " must be wikilinks." });
    }
  }
  errors.push(...schemas.findTemplateDelimiters(input || {}, "input"));
  return { ok: errors.length === 0, errors };
}

/**
 * Optional relationship list from capture fields; empty/absent input keeps the
 * field absent so the template writes nothing it was not given.
 * @param {unknown} value
 * @returns {string[] | null}
 */
function relationshipList(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  return value.map((entry) => String(entry));
}

/**
 * Compare a retry against the captured plan. The original canonical request is
 * retained separately from resolved allocations (source defaults and canonical
 * links), so an identical retry with a shorthand relationship link compares
 * against the caller's original request. Only fields the caller actually
 * supplied are compared, so a repeated submission with the original input is
 * not treated as changed.
 * @param {Record<string, any>} stored
 * @param {Record<string, any>} incoming
 */
function planInputChanged(stored, incoming) {
  if (!incoming) return false;
  const base =
    stored && stored.requested && typeof stored.requested === "object"
      ? stored.requested
      : stored;
  // An empty requested title means "derive the title at capture", exactly as
  // the original submission did, so it compares equal to a generated title.
  const suppliedTitle = incoming.title == null ? "" : String(incoming.title).trim();
  if (
    incoming.title !== undefined &&
    suppliedTitle !== "" &&
    suppliedTitle !== String(base && base.title)
  ) {
    return true;
  }
  if (
    incoming.distinct !== undefined &&
    Boolean(incoming.distinct) !== Boolean(base && base.distinct)
  ) {
    return true;
  }
  for (const field of ["areas", "projects", "clients", "contacts"]) {
    if (incoming[field] === undefined) continue;
    const a = normalizeList(base ? base[field] : null);
    const b = normalizeList(incoming[field]);
    if (a !== b) return true;
  }
  return false;
}

/**
 * Stable comparison for optional relationship lists.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeList(value) {
  if (!Array.isArray(value)) return "";
  return JSON.stringify(value.map((entry) => String(entry)));
}

/**
 * @param {Record<string, any>} plan
 * @returns {{ ok: boolean, missing: string[] }}
 */
function validateCapturePlan(plan) {
  const required = [
    "type",
    "title",
    "created_day",
    "dateCreated",
    "created_timezone",
    "dailyPath",
    "intendedPath",
  ];
  const missing = required.filter((key) => !plan || plan[key] == null || plan[key] === "");
  if (plan && plan.type !== undefined && plan.type !== "note" && plan.type !== "journal") {
    missing.push("type");
  }
  return { ok: missing.length === 0, missing };
}

/**
 * Insert the generated journal region immediately before the lowercase
 * scratch heading. The anchor and full region must be recognizable; anything
 * else is reported as an unrecognized structure rather than regenerated.
 * @param {string} content
 * @returns {{ status: "insert" | "already" | "unrecognized", reason?: string, content?: string }}
 */
function insertJournalRegion(content) {
  const start = content.indexOf(JOURNAL_START);
  const end = content.indexOf(JOURNAL_END);
  if (start !== -1 || end !== -1) {
    const starts = content.split(JOURNAL_START).length - 1;
    const ends = content.split(JOURNAL_END).length - 1;
    const ordered = start !== -1 && end !== -1 && start < end;
    const region = ordered ? content.slice(start, end + JOURNAL_END.length) : "";
    if (starts !== 1 || ends !== 1 || !ordered || region.indexOf(JOURNAL_VIEW_EMBED) === -1) {
      return { status: "unrecognized", reason: "malformed-journal-region" };
    }
    return { status: "already" };
  }
  if (content.indexOf("<!-- demo:daily-tasks:start -->") === -1) {
    return { status: "unrecognized", reason: "missing-tasks-region" };
  }
  const anchor = content.indexOf("\n## scratch");
  if (anchor === -1) return { status: "unrecognized", reason: "missing-scratch-heading" };
  return {
    status: "insert",
    content: content.slice(0, anchor) + "\n" + DAILY_JOURNAL_REGION + "\n" + content.slice(anchor),
  };
}

/**
 * Upgrade a daily note's task region to the shared ordered task list (approved
 * C3/C7 recurring-row exception). Only the exact legacy embeds are replaced;
 * the missing-history placeholder for past days and any unrecognized content
 * are left untouched.
 * @param {string} content
 * @returns {{ status: "already" | "upgrade" | "unrecognized", content?: string, reason?: string }}
 */
function migrateDailyTaskRegion(content) {
  const start = content.indexOf(taskViews.DAILY_TASKS_REGION_START);
  const end = content.indexOf(taskViews.DAILY_TASKS_REGION_END);
  if (start === -1 && end === -1) return { status: "already" };
  const starts = content.split(taskViews.DAILY_TASKS_REGION_START).length - 1;
  const ends = content.split(taskViews.DAILY_TASKS_REGION_END).length - 1;
  const ordered = start !== -1 && end !== -1 && start < end;
  if (starts !== 1 || ends !== 1 || !ordered) {
    return { status: "unrecognized", reason: "malformed-tasks-region" };
  }
  const region = content.slice(start, end + taskViews.DAILY_TASKS_REGION_END.length);
  if (taskViews.hasSharedTaskListBlock(region)) return { status: "already" };
  if (!taskViews.containsLegacyDailyTasksEmbeds(region)) return { status: "already" };
  // Authored or otherwise unrecognized content inside the marked region is a
  // conflict, never permission to replace the whole region (C7).
  if (!taskViews.isLegacyDailyTasksRegion(region)) {
    return { status: "unrecognized", reason: "unrecognized-task-region" };
  }
  return {
    status: "upgrade",
    content:
      content.slice(0, start) +
      taskViews.dailyTasksRegion() +
      content.slice(end + taskViews.DAILY_TASKS_REGION_END.length),
  };
}

/**
 * @typedef {object} NoteFlowEnv
 * @property {import("./workflow.js").WorkflowDeps} deps
 * @property {{ dailyFolder: string, inboxFolder: string, journalFolder: string }} paths
 * @property {Record<string, string>} STATE
 * @property {{ note: string, journal: string }} captureChoices QuickAdd Template choice names
 * @property {(day: string) => string} dailyPathFor
 * @property {(kind: string, day: string, context: object) => Promise<Record<string, any>>} openPeriod
 * @property {(operationId: string, kind: string, state: string, fields: Record<string, any>) => Promise<unknown>} journalRecord
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} waitForInitialized
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} inspectInitialized
 * @property {(event: Record<string, unknown>) => void} emit
 * @property {(value: unknown) => string | null} asDay
 * @property {RegExp} markerPattern
 * @property {(type: string, fields: Record<string, any>, context: Record<string, any>) => Promise<{ fields: Record<string, any>, errors: Array<Record<string, any>> }>} [resolveContext] caller-supplied relationship defaults/resolution
 */

/**
 * @param {NoteFlowEnv} env
 */
function createNoteFlow(env) {
  const deps = env.deps;
  const paths = env.paths;
  const STATE = env.STATE;

  /** @param {string} type */
  function kindFor(type) {
    return type === "note" ? "create-note" : "create-journal";
  }

  /** @param {string} state @param {Record<string, unknown>} extra */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /**
   * The planned target path, captured once before any awaiting. For an Inbox
   * note this is the title filename (with the short-ID suffix for a
   * deliberately distinct capture); fragments use timestamp plus short ID.
   * @param {"note" | "journal"} type
   * @param {Record<string, any>} fields
   * @param {string} recordId
   * @returns {string}
   */
  function computeIntendedPath(type, fields, recordId) {
    if (type === "note") {
      const basePath =
        paths.inboxFolder +
        "/" +
        normalizeNoteFilename(captureTitle(type, fields || {}, "")) +
        ".md";
      return fields && fields.distinct ? distinctPath(basePath, recordId) : basePath;
    }
    return (
      paths.journalFolder +
      "/" +
      dates.filenameTimestamp(deps.clock.now()) +
      "-" +
      shortId(recordId) +
      ".md"
    );
  }

  /**
   * @param {"note" | "journal"} type
   * @param {Record<string, any>} fields
   * @param {Record<string, any>} context
   * @param {string} recordId
   * @param {string} intendedPath
   */
  /**
   * @param {"note" | "journal"} type
   * @param {Record<string, any>} fields resolved effective fields
   * @param {Record<string, any>} context
   * @param {string} recordId
   * @param {string} intendedPath
   * @param {Record<string, any>} [requestedFields] caller's original request
   */
  function buildCapturePlan(type, fields, context, recordId, intendedPath, requestedFields) {
    const requested = requestedFields || fields;
    const timestamp = deps.clock.timestamp();
    const title = captureTitle(type, fields || {}, timestamp);
    return {
      type,
      title,
      distinct: type === "note" ? !!(fields && fields.distinct) : false,
      sourcePath: context.sourcePath || null,
      sourceId: context.sourceId || null,
      created_day: deps.clock.day(),
      dateCreated: timestamp,
      created_timezone: deps.clock.timeZone(),
      dailyPath: env.dailyPathFor(deps.clock.day()),
      intendedPath,
      areas: relationshipList(fields && fields.areas),
      projects: relationshipList(fields && fields.projects),
      clients: relationshipList(fields && fields.clients),
      contacts: relationshipList(fields && fields.contacts),
      // The canonical request as submitted is retained separately from the
      // resolved relationship defaults above, so an identical retry (including
      // shorthand links or explicit empty lists) compares equal and the
      // immutable allocated plan is reused (contract C3).
      requested: {
        title,
        distinct: type === "note" ? !!(requested && requested.distinct) : false,
        areas: requested && requested.areas !== undefined ? requested.areas : undefined,
        projects:
          requested && requested.projects !== undefined ? requested.projects : undefined,
        clients: requested && requested.clients !== undefined ? requested.clients : undefined,
        contacts:
          requested && requested.contacts !== undefined ? requested.contacts : undefined,
      },
    };
  }

  /**
   * Locate a record by persistent identity anywhere in the user vault. Used
   * only to resume an existing operation, so a moved or renamed record is
   * adopted instead of recreated.
   * @param {string} id
   * @returns {Promise<{ state: "found" | "missing" | "conflict", path?: string }>}
   */
  async function findRecordPathById(id) {
    /** @type {string[]} */
    const matches = [];
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (frontmatter && String(frontmatter.id) === String(id)) matches.push(path);
    }
    if (matches.length === 1) return { state: "found", path: matches[0] };
    if (matches.length === 0) return { state: "missing" };
    return { state: "conflict" };
  }

  /**
   * Whole-route operation: the prior-operation check, mutable relationship
   * resolution, validation journaling, plan allocation, and creation all run
   * under this operation's lock, so two identical concurrent calls cannot
   * recapture defaults or let a late validation overwrite an allocated plan.
   * @param {string} operationId
   * @param {"note" | "journal"} type
   * @param {Record<string, any>} fields caller's original request
   * @param {Record<string, any>} context
   */
  async function create(operationId, type, fields, context) {
    const kind = kindFor(type);
    return deps.serializer.run("operation:" + operationId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      // An operation already captured by a concurrent identical call resumes
      // against the caller's original request; the stored plan carries the
      // original aliases/defaults and the immutable allocation is reused.
      if (prior) return resume(prior, { type, fields, context });

      // Relationship defaults and strict client/contact resolution run inside
      // the same lock, after the prior check, so a retry never recaptures them
      // and a late validation cannot replace an allocated plan.
      const relationship = env.resolveContext
        ? await env.resolveContext(type, fields || {}, context)
        : { fields: fields || {}, errors: [] };
      const effective = relationship.fields || fields || {};
      const validation = validateNoteInput(type, effective);
      validation.errors.push(.../** @type {any} */ (relationship.errors || []));
      validation.errors.push(
        ...schemas.findTemplateDelimiters(
          { sourcePath: context.sourcePath || null, sourceId: context.sourceId || null },
          "context"
        )
      );
      if (validation.errors.length > 0) {
        const error = {
          code: "validation-error",
          message: validation.errors.map((entry) => entry.message).join(" "),
          errors: validation.errors,
        };
        await env.journalRecord(operationId, kind, STATE.VALIDATION_ERROR, {
          input: effective,
          error,
        });
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: validation.errors,
          input: effective,
        });
      }

      const recordId = uuid();
      const intendedPath = computeIntendedPath(type, effective, recordId);
      // Serialize target-path reservation, collision recheck, dispatch, and
      // readiness under one path lock. Two concurrent captures can never
      // journal the same target or bind the template to the wrong operation.
      // Lock order is operation -> path -> period, never the inverse.
      return deps.serializer.run("capture:" + intendedPath, async () => {
        if (
          type === "note" &&
          !(effective && effective.distinct) &&
          (await deps.vault.exists(intendedPath))
        ) {
          // An existing note with the same title is an explicit choice for the
          // caller: open it, or capture a deliberately distinct record.
          const error = {
            code: "note-title-conflict",
            existingPath: intendedPath,
            message: "A note with this title already exists in Inbox.",
          };
          await env.journalRecord(operationId, kind, STATE.CONFLICT, {
            input: effective,
            error,
          });
          return result(STATE.CONFLICT, {
            operationId,
            existingPath: intendedPath,
            input: effective,
            error,
          });
        }
        const plan = buildCapturePlan(
          type,
          effective,
          context,
          recordId,
          intendedPath,
          fields || {}
        );
        try {
          await env.journalRecord(operationId, kind, "pending", {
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

        return perform({ operationId, recordId, plan });
      });
    });
  }

  /**
   * @param {{ operationId: string, recordId: string, plan: Record<string, any> }} input
   */
  async function perform(input) {
    const { operationId, recordId } = input;
    let plan = input.plan || {};
    const kind = kindFor(String(plan.type));
    const planCheck = validateCapturePlan(plan);
    if (!planCheck.ok) {
      const error = {
        code: "incompatible-journal-plan",
        message:
          "Stored creation plan is incomplete (missing " +
          planCheck.missing.join(", ") +
          "); no record was created.",
      };
      await env.journalRecord(operationId, kind, STATE.INITIALIZATION_INCOMPLETE, {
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

    // 1. Ensure the creation-day daily note through the period operation.
    const daily = await env.openPeriod("daily", plan.created_day, {
      open: false,
      operationId: operationId + ":daily",
    });
    if (daily.state !== STATE.SUCCESS) {
      const error = {
        code: "daily-dependency-failed",
        message: "Creation-day daily note is not ready: " + daily.state,
      };
      await env.journalRecord(operationId, kind, STATE.INITIALIZATION_INCOMPLETE, {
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
    // Link the creation-day daily note at its actual resolved path; a moved or
    // repaired daily must not be linked at a non-existent canonical path (C2,
    // consistent with the task and weekly creation routes).
    const dailyPath = daily.path || plan.dailyPath;
    if (dailyPath !== plan.dailyPath) {
      plan = Object.assign({}, plan, { dailyPath });
      try {
        await env.journalRecord(operationId, kind, "pending", {
          input: plan,
          targetPath: plan.intendedPath,
        });
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId,
          input: plan,
          error: { code: "journal-write-failed", message },
        });
      }
    }

    // 2. Invoke the designated creation owner (QuickAdd Template choice) with
    //    the planned filename and identity. The choice owns the file; the
    //    template reads the pending plan by exact target path.
    const adapter = deps.plugins.quickadd;
    const choice = env.captureChoices ? env.captureChoices[plan.type] : null;
    if (!adapter || typeof adapter.createFromTemplate !== "function" || !choice) {
      const error = {
        code: "quickadd-unavailable",
        message: "The QuickAdd template route is unavailable.",
      };
      await env.journalRecord(operationId, kind, STATE.DEPENDENCY_UNAVAILABLE, {
        error,
        targetPath: plan.intendedPath,
      });
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        recordId,
        input: plan,
        error,
      });
    }
    // Record the dispatch attempt before invoking the choice: a retry after a
    // daily-dependency or pre-dispatch failure may run the first Template
    // creation, while an attempted dispatch that left no target is handled
    // conservatively (inspect by identity, never redispatch blindly).
    try {
      await env.journalRecord(operationId, kind, "pending", {
        createdPath: plan.intendedPath,
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      const failure = { code: "journal-write-failed", message };
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        recordId,
        input: plan,
        error: failure,
      });
    }
    try {
      await adapter.createFromTemplate(choice, {
        filename: basename(plan.intendedPath),
        recordId,
        title: plan.title,
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      const failure = { code: "capture-creation-failed", message };
      await env.journalRecord(operationId, kind, STATE.DEPENDENCY_UNAVAILABLE, {
        error: failure,
        targetPath: plan.intendedPath,
      });
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        recordId,
        input: plan,
        error: failure,
      });
    }

    // 3. Await the file-specific initialization condition.
    const ready = await env.waitForInitialized(plan.intendedPath, {
      kind: plan.type,
      id: recordId,
    });
    if (!ready.ok) {
      const error = {
        code: "initialization-timeout",
        message: "Record did not finish initializing: " + ready.reason,
      };
      await env.journalRecord(operationId, kind, STATE.INITIALIZATION_INCOMPLETE, {
        error,
        targetPath: plan.intendedPath,
      });
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId,
        recordId,
        path: plan.intendedPath,
        input: plan,
        error,
      });
    }

    const success = result(STATE.SUCCESS, {
      operationId,
      recordId,
      path: plan.intendedPath,
      type: plan.type,
      title: plan.title,
      initialized: true,
    });
    await env.journalRecord(operationId, kind, STATE.SUCCESS, {
      result: success,
      targetPath: plan.intendedPath,
    });
    env.emit({ type: "record-created", recordType: plan.type, recordId, path: plan.intendedPath });
    return success;
  }

  /**
   * Retry path: inspect the recorded target first, then locate the allocated
   * identity anywhere in the vault. Never creates a suffixed replacement and
   * never re-runs a template that has already produced a file.
   * @param {import("./journal.js").JournalOperation} prior
   * @param {{ type: string, fields: Record<string, any>, context: Record<string, any> }} request
   */
  async function resume(prior, request) {
    // Check operation kind and captured input before replaying a success, so a
    // retry with changed input can never reuse another operation's record.
    if (prior.kind !== kindFor(request.type)) {
      return result(STATE.CONFLICT, {
        operationId: prior.operationId,
        error: {
          code: "operation-kind-mismatch",
          message: "This operation was captured as a different record type.",
        },
      });
    }
    if (prior.state === STATE.VALIDATION_ERROR) {
      return result(STATE.VALIDATION_ERROR, {
        operationId: prior.operationId,
        errors: (prior.error && /** @type {any} */ (prior.error).errors) || [],
        input: prior.input,
      });
    }
    if (prior.state === STATE.CONFLICT) {
      return result(STATE.CONFLICT, {
        operationId: prior.operationId,
        existingPath: prior.error && /** @type {any} */ (prior.error).existingPath,
        input: prior.input,
        error: prior.error,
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

    const plan = prior.input || {};
    // Serialize resume against the same target-path reservation used by a
    // first attempt, so a concurrent capture cannot interleave.
    if (plan.intendedPath) {
      return deps.serializer.run("capture:" + plan.intendedPath, () =>
        resumeLocked(prior, request, plan)
      );
    }
    return resumeLocked(prior, request, plan);
  }

  /**
   * Resume once the target-path reservation is held.
   * @param {import("./journal.js").JournalOperation} prior
   * @param {{ type: string, fields: Record<string, any>, context: Record<string, any> }} request
   * @param {Record<string, any>} plan
   */
  async function resumeLocked(prior, request, plan) {
    const recordId = prior.recordId || "";
    if (prior.state === STATE.SUCCESS) {
      const base = prior.result || result(STATE.SUCCESS, { operationId: prior.operationId });
      if (prior.recordId) {
        const located = await findRecordPathById(prior.recordId);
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
        if (located.state === "found" && located.path && located.path !== base.path) {
          return Object.assign({}, base, { path: located.path, relocated: true });
        }
        if (located.state === "missing") {
          // The record was reported created and then removed outside the
          // workflow; an explicit missing result replaces the stale success.
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId: prior.operationId,
            recordId: prior.recordId,
            path: typeof base.path === "string" ? base.path : null,
            input: plan,
            error: {
              code: "original-target-missing",
              message: "The created record is no longer present; no replacement was created.",
            },
          });
        }
      }
      return base;
    }

    /** @type {string | null} */
    let path = null;
    if (prior.recordId) {
      const located = await findRecordPathById(prior.recordId);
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

    const planCheck = validateCapturePlan(plan);
    if (!path) {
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
      // Dispatch evidence: only an operation with no dispatch attempt
      // (createdPath still absent) may run its first Template creation once
      // the dependency is repaired. A dispatched target that is now missing is
      // handled conservatively even when the journal state is still pending.
      if (prior.createdPath == null) {
        // The plugin may not have created the file yet; the immutable plan is
        // reused, so midnight or changed input cannot alter it.
        return perform({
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
        input: plan,
      });
    }

    if (!planCheck.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path,
        input: plan,
        error: {
          code: "incompatible-journal-plan",
          message:
            "Stored creation plan is incomplete (missing " +
            planCheck.missing.join(", ") +
            "); the existing record was left unchanged.",
        },
      });
    }
    // The planned target may have been taken by a different record while this
    // operation waited (for example a same-title capture that succeeded).
    // Report the conflict instead of waiting for an identity that can never
    // initialize there.
    const locatedTarget = await deps.vault.getFrontmatter(path);
    if (
      recordId &&
      locatedTarget &&
      locatedTarget.id &&
      String(locatedTarget.id) !== recordId
    ) {
      return result(STATE.CONFLICT, {
        operationId: prior.operationId,
        recordId,
        path,
        existingPath: path,
        input: plan,
        error: {
          code: "target-record-conflict",
          message: "The planned target is held by a different record; no replacement was created.",
        },
      });
    }
    const ready = await env.waitForInitialized(path, { kind: plan.type, id: recordId });
    if (!ready.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path,
        error: {
          code: "still-incomplete",
          message: "Record is still not initialized: " + ready.reason,
        },
        input: plan,
      });
    }
    const success = result(STATE.SUCCESS, {
      operationId: prior.operationId,
      recordId,
      path,
      type: plan.type,
      title: plan.title,
      initialized: true,
      recovered: true,
    });
    await env.journalRecord(prior.operationId, kindFor(request.type), STATE.SUCCESS, {
      result: success,
      targetPath: path,
    });
    env.emit({ type: "record-created", recordType: plan.type, recordId, path, recovered: true });
    return success;
  }

  /**
   * Scan user records once for identity: every persistent id with all its
   * current paths, plus records with no id. Identity is checked across the
   * whole user vault before any membership or readiness filter, so a missing
   * or duplicated id on another day still surfaces.
   * @param {string | null} containerPath
   */
  async function collectUserRecords(containerPath) {
    /** @type {Map<string, string[]>} */
    const byId = new Map();
    /** @type {Array<{ id: string, path: string, type: string, day: string | null, title: unknown, dateCreated: string }>} */
    const records = [];
    /** @type {Array<{ path: string, type: string, day: string | null }>} */
    const missingId = [];
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (containerPath && path === containerPath) continue;
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter) continue;
      const type = String(frontmatter.type || "");
      if (NON_RECORD_TYPES.has(type)) continue;
      const day = env.asDay(frontmatter.created_day);
      if (!frontmatter.id) {
        missingId.push({ path, type, day });
        continue;
      }
      const id = String(frontmatter.id);
      const known = byId.get(id) || [];
      known.push(path);
      byId.set(id, known);
      records.push({
        id,
        path,
        type,
        day,
        title: frontmatter.title || null,
        dateCreated: String(frontmatter.dateCreated || ""),
      });
    }
    return { byId, records, missingId };
  }

  /**
   * @param {Array<Record<string, unknown>>} errors
   * @param {string} id
   * @param {string[]} paths
   */
  function reportDuplicateIdentity(errors, id, paths) {
    if (errors.some((error) => error.code === "duplicate-id" && error.id === id)) return;
    errors.push({
      code: "duplicate-id",
      id,
      paths,
      message: "More than one record has id " + id,
    });
  }

  /**
   * Fragments created on a given local creation day (contract C5). Membership
   * follows stored metadata rather than filesystem timestamps or current
   * location; identity is verified across all user records first.
   * @param {string} day
   * @param {string | null} containerPath
   */
  async function journalDay(day, containerPath) {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    const { byId, records, missingId } = await collectUserRecords(containerPath);
    for (const missing of missingId) {
      if (missing.type !== "journal") continue;
      if (missing.day !== null && missing.day !== day) continue;
      errors.push({
        code: "missing-id",
        path: missing.path,
        message: "Journal fragment has no id.",
      });
    }
    /** @type {Array<{ id: string, path: string, type: string, title: unknown, dateCreated: string }>} */
    const rows = [];
    for (const record of records) {
      if (record.type !== "journal" || record.day !== day) continue;
      const pathsForId = byId.get(record.id) || [];
      if (pathsForId.length > 1) {
        reportDuplicateIdentity(errors, record.id, pathsForId);
        continue;
      }
      const readiness = await env.inspectInitialized(record.path, {
        kind: "journal",
        id: record.id,
      });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path: record.path,
          reason: readiness.reason,
          message: "Record is not initialized: " + readiness.reason,
        });
        continue;
      }
      rows.push({
        id: record.id,
        path: record.path,
        type: "journal",
        title: record.title,
        dateCreated: record.dateCreated,
      });
    }
    rows.sort(
      (a, b) =>
        String(a.dateCreated).localeCompare(String(b.dateCreated)) ||
        String(a.path).localeCompare(String(b.path))
    );
    return {
      state: STATE.SUCCESS,
      view: "journal-day",
      day,
      rows,
      integrity: { errors },
    };
  }

  /**
   * Note-inbox membership (contract C8): type=note records whose normalized
   * path is inside Inbox. Project or client links do not remove a note from
   * the inbox; processing actions belong to the weekly review ticket.
   * @param {string | null} containerPath
   */
  async function noteInbox(containerPath) {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    const { byId, records, missingId } = await collectUserRecords(containerPath);
    const inboxPrefix = paths.inboxFolder.replace(/\/+$/, "") + "/";
    for (const missing of missingId) {
      if (missing.type !== "note") continue;
      if (!missing.path.startsWith(inboxPrefix)) continue;
      errors.push({
        code: "missing-id",
        path: missing.path,
        message: "Inbox note has no id.",
      });
    }
    /** @type {Array<{ id: string, path: string, type: string, title: unknown, dateCreated: string }>} */
    const rows = [];
    for (const record of records) {
      if (record.type !== "note" || !record.path.startsWith(inboxPrefix)) continue;
      const pathsForId = byId.get(record.id) || [];
      if (pathsForId.length > 1) {
        reportDuplicateIdentity(errors, record.id, pathsForId);
        continue;
      }
      const readiness = await env.inspectInitialized(record.path, {
        kind: "note",
        id: record.id,
      });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path: record.path,
          reason: readiness.reason,
          message: "Record is not initialized: " + readiness.reason,
        });
        continue;
      }
      rows.push({
        id: record.id,
        path: record.path,
        type: "note",
        title: record.title,
        dateCreated: record.dateCreated,
      });
    }
    rows.sort(
      (a, b) =>
        String(a.dateCreated).localeCompare(String(b.dateCreated)) ||
        String(a.path).localeCompare(String(b.path))
    );
    return {
      state: STATE.SUCCESS,
      view: "note-inbox",
      rows,
      integrity: { errors },
    };
  }

  /**
   * Upgrade existing daily notes with the generated journal region. Only a
   * recognized generated structure is changed; authored text and headings are
   * preserved, and an unrecognized structure is reported instead of
   * regenerated (contract C7).
   */
  async function upgradeDailySections() {
    const files = await deps.vault.listFiles(paths.dailyFolder);
    let checked = 0;
    let upgraded = 0;
    /** @type {Array<{ path: string, reason: string }>} */
    const conflicts = [];
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const content = await deps.vault.read(path);
      const marker = content.match(env.markerPattern);
      if (!marker || marker[1] !== "daily") continue;
      checked += 1;
      let current = content;
      const outcome = insertJournalRegion(current);
      if (outcome.status === "insert") {
        current = /** @type {string} */ (outcome.content);
      } else if (outcome.status === "unrecognized") {
        conflicts.push({ path, reason: outcome.reason || "unrecognized-daily-structure" });
        continue;
      }
      const taskOutcome = migrateDailyTaskRegion(current);
      if (taskOutcome.status === "unrecognized") {
        conflicts.push({ path, reason: taskOutcome.reason || "unrecognized-task-region" });
        continue;
      }
      if (taskOutcome.status === "upgrade") {
        current = /** @type {string} */ (taskOutcome.content);
      }
      if (current === content) continue;
      await deps.vault.write(path, current);
      upgraded += 1;
      env.emit({ type: "daily-sections-upgraded", path });
    }
    return { state: STATE.SUCCESS, checked, upgraded, conflicts, day: deps.clock.day() };
  }

  /**
   * Metadata for the template that QuickAdd renders. Reads the pending plan
   * keyed by the exact target path; returns null when no capture operation
   * owns that path.
   * @param {string} path
   * @param {string} kind
   */
  async function getCaptureMetadata(path, kind) {
    const expectedKind = kind === "note" ? "create-note" : kind === "journal" ? "create-journal" : null;
    if (!expectedKind) return null;
    const operation = await deps.journal.findOperationByPath(path);
    if (!operation || operation.kind !== expectedKind || !operation.recordId) return null;
    /** @type {Record<string, any>} */
    const plan = operation.input || {};
    if (plan.type !== kind) return null;
    const fields = buildMetadata({
      id: operation.recordId,
      type: kind,
      title: plan.title,
      day: plan.created_day,
      timestamp: plan.dateCreated,
      timeZone: plan.created_timezone,
      dailyPath: plan.dailyPath,
      origin: plan.sourcePath,
    });
    for (const relation of ["areas", "projects", "clients", "contacts"]) {
      if (Array.isArray(plan[relation]) && plan[relation].length > 0) {
        fields[relation] = plan[relation].slice();
      }
    }
    return {
      recordId: operation.recordId,
      plan,
      fields,
    };
  }

  return { create, journalDay, noteInbox, upgradeDailySections, migrateDailyTaskRegion, getCaptureMetadata };
}

module.exports = {
  createNoteFlow,
  insertJournalRegion,
  captureTitle,
  validateNoteInput,
  planInputChanged,
  validateCapturePlan,
  sanitizeTitle,
  normalizeNoteFilename,
  distinctPath,
  relationshipList,
  DAILY_JOURNAL_REGION,
  JOURNAL_REQUIRED_SECTIONS,
  JOURNAL_START,
  JOURNAL_END,
  JOURNAL_VIEW_EMBED,
};
