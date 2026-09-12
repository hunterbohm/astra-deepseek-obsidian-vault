"use strict";

/**
 * Explicit Archive actions for non-task records (ticket 14, contracts
 * C2/C3/C5/C6/C7).
 *
 * A project, client, or resource is archived only by an explicit move into the
 * Archive folder. The move goes through the shared native vault move adapter
 * (Obsidian's link-preserving file manager route), keeps the original filename
 * unless a collision requires an explicit resolution, and verifies the same
 * record id at the resulting path before reporting success.
 *
 * Archive meaning stays the path predicate from archive.js: there is no second
 * archived boolean or status. Moving a record never changes task or project
 * status, never moves a task file, and never rewrites relationship metadata;
 * relationship resolution and task eligibility still search archived records,
 * so outstanding scheduled/deadline alerts stay visible.
 */

const { uuid, shortId } = require("./ids.js");
const { isArchivedPath, normalizeRecordPath, ARCHIVE_FOLDER } = require("./archive.js");

/** The record types ticket 14 archives explicitly. */
const ARCHIVABLE_TYPES = Object.freeze([
  { value: "project", label: "Project" },
  { value: "client", label: "Client" },
  { value: "resource", label: "Resource" },
]);

const ARCHIVABLE_TYPE_VALUES = new Set(ARCHIVABLE_TYPES.map((type) => type.value));

/** @param {unknown} value */
function isArchivableType(value) {
  return ARCHIVABLE_TYPE_VALUES.has(String(value));
}

/** @param {unknown} value */
function archivableTypeLabel(value) {
  const entry = ARCHIVABLE_TYPES.find((type) => type.value === String(value));
  return entry ? entry.label : String(value == null ? "" : value);
}

/** @param {unknown} path */
function basenameOf(path) {
  const normalized = normalizeRecordPath(path);
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/** @param {unknown} path */
function withoutExtension(path) {
  return String(path).replace(/\.md$/i, "");
}

/**
 * @typedef {object} ArchiveFlowEnv
 * @property {import("./workflow.js").WorkflowDeps} deps
 * @property {{ archiveFolder?: string }} [paths]
 * @property {Record<string, string>} STATE
 * @property {(operationId: string, kind: string, state: string, fields: Record<string, any>) => Promise<unknown>} journalRecord
 * @property {() => Promise<Map<string, string[]>>} identityMap
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} inspectInitialized
 * @property {(containerPath: string) => Promise<Record<string, any>>} recordState
 * @property {(type: "project" | "client" | "area" | "contact") => Promise<{ rows: Array<Record<string, any>>, errors: Array<Record<string, any>> }>} loadRecordRows
 * @property {(path: string, frontmatter: Record<string, any>, recordType: "resource" | "note") => Record<string, any>} normalizeResourceRow
 * @property {(event: Record<string, unknown>) => void} emit
 */

/**
 * @param {ArchiveFlowEnv} env
 */
function createArchiveFlow(env) {
  const deps = env.deps;
  const STATE = env.STATE;
  const archiveFolder = (env.paths && env.paths.archiveFolder) || ARCHIVE_FOLDER;

  /** @param {string} state @param {Record<string, unknown>} extra @returns {Record<string, any>} */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /** @param {Record<string, any>} frontmatter @param {string} path */
  function titleOf(frontmatter, path) {
    return frontmatter && frontmatter.title
      ? String(frontmatter.title)
      : basenameOf(path).replace(/\.md$/i, "");
  }

  /** @param {string} sourcePath */
  function defaultArchivePath(sourcePath) {
    return archiveFolder + "/" + basenameOf(sourcePath);
  }

  /**
   * Deterministic collision resolution: the original filename plus the record
   * id's short prefix (contract C2's distinct-entity suffix). It is offered to
   * the user as an explicit choice; the runtime never applies it silently.
   * @param {string} sourcePath @param {string} recordId
   */
  function suggestedArchivePath(sourcePath, recordId) {
    const base = basenameOf(sourcePath).replace(/\.md$/i, "");
    return archiveFolder + "/" + base + " (" + shortId(recordId) + ").md";
  }

  /**
   * A destination is accepted only as a relative Markdown note whose literal
   * segments stay inside Archive. Dot segments are rejected before the shared
   * path normalizer because `normalizeRecordPath` still treats
   * `Archive/../Projects/X.md` as an Archive-prefixed path; a traversal must
   * never let an archive command escape the archive folder. Absolute paths,
   * backslash separators, empty segments, and non-Markdown destinations are
   * rejected for the same reason.
   * @param {unknown} target
   */
  function validateTargetPath(target) {
    const raw = String(target == null ? "" : target).trim();
    if (!raw) return { ok: false, reason: "empty" };
    if (raw.startsWith("/") || raw.startsWith("~")) return { ok: false, reason: "absolute" };
    if (raw.includes("\\")) return { ok: false, reason: "separator" };
    const segments = raw.split("/");
    if (
      segments.some(
        (segment) => segment === "" || segment === "." || segment === ".."
      )
    ) {
      return { ok: false, reason: "traversal" };
    }
    const normalized = normalizeRecordPath(raw);
    if (!normalized.toLowerCase().endsWith(".md")) return { ok: false, reason: "extension" };
    if (!isArchivedPath(normalized)) return { ok: false, reason: "outside-archive" };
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
   * Observed state after a move attempt. The operation reports these exact
   * facts instead of assuming the rename fully succeeded or fully failed.
   * @param {string} recordId @param {string} sourcePath @param {string} targetPath
   */
  async function observeMove(recordId, sourcePath, targetPath) {
    const sourceExists = await deps.vault.exists(sourcePath);
    const targetExists = await deps.vault.exists(targetPath);
    const sourceFm = sourceExists ? await deps.vault.getFrontmatter(sourcePath) : null;
    const targetFm = targetExists ? await deps.vault.getFrontmatter(targetPath) : null;
    return {
      sourceExists,
      targetExists,
      sourceId: sourceFm && sourceFm.id != null ? String(sourceFm.id) : null,
      targetId: targetFm && targetFm.id != null ? String(targetFm.id) : null,
      targetType: targetFm && targetFm.type != null ? String(targetFm.type) : null,
      sourceHasId: !!(sourceFm && String(sourceFm.id) === String(recordId)),
      targetHasId: !!(targetFm && String(targetFm.id) === String(recordId)),
    };
  }

  /**
   * Verify the resulting path carries the same identity and type, that no
   * duplicate copy remains, and only then report success.
   * @param {{ operationId: string, recordId: string, recordType: string, title: string, sourcePath: string, targetPath: string }} input
   */
  async function verifyMove(input) {
    const { operationId, recordId, recordType, title, sourcePath, targetPath } = input;
    const observed = await observeMove(recordId, sourcePath, targetPath);
    const facts = {
      sourcePath,
      targetPath,
      sourceExists: observed.sourceExists,
      targetExists: observed.targetExists,
      sourceId: observed.sourceId,
      targetId: observed.targetId,
    };
    if (!observed.targetExists || !observed.targetHasId) {
      const error = {
        code: "archive-verification-failed",
        message:
          "The record was not verified at " +
          targetPath +
          "; the archived copy does not carry id " +
          recordId +
          ".",
        observedId: observed.targetId,
        targetExists: observed.targetExists,
      };
      await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
        input: { recordId, targetPath },
        recordId,
        createdPath: sourcePath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        recordType,
        title,
        path: observed.targetExists ? targetPath : sourcePath,
        previousPath: sourcePath,
        targetPath,
        error,
        observed: facts,
      });
    }
    if (observed.targetType !== recordType) {
      const error = {
        code: "archive-verification-failed",
        message:
          "The archived copy at " +
          targetPath +
          " is not a " +
          recordType +
          " record.",
        observedType: observed.targetType,
      };
      await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
        input: { recordId, targetPath },
        recordId,
        createdPath: sourcePath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        recordType,
        title,
        path: targetPath,
        previousPath: sourcePath,
        targetPath,
        error,
        observed: facts,
      });
    }
    if (observed.sourceExists) {
      const error = {
        code: "archive-duplicate-copy",
        message:
          "Both " + sourcePath + " and " + targetPath + " carry id " + recordId + ".",
      };
      await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
        input: { recordId, targetPath },
        recordId,
        createdPath: sourcePath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        recordType,
        title,
        path: sourcePath,
        previousPath: sourcePath,
        targetPath,
        error,
        observed: facts,
      });
    }
    // A sync or another device can land a same-UUID copy between the move and
    // this check. Recheck vault-wide identity here, immediately before the
    // success claim, so a duplicate is a conflict and never a false success.
    const identityPaths = Array.from((await env.identityMap()).get(String(recordId)) || [])
      .map(String)
      .sort();
    if (identityPaths.length > 1) {
      const error = {
        code: "duplicate-record-identity",
        message: "More than one user record carries id " + recordId + ".",
        paths: identityPaths,
      };
      await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
        input: { recordId, targetPath },
        recordId,
        createdPath: sourcePath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        recordType,
        title,
        path: targetPath,
        previousPath: sourcePath,
        targetPath,
        paths: identityPaths,
        error,
        observed: facts,
      });
    }
    if (identityPaths.length !== 1 || identityPaths[0] !== targetPath) {
      const error = {
        code: "archive-verification-failed",
        message:
          "Vault identity did not resolve to the archived path " + targetPath + ".",
        paths: identityPaths,
      };
      await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
        input: { recordId, targetPath },
        recordId,
        createdPath: sourcePath,
        targetPath,
        error,
      });
      return result(STATE.CONFLICT, {
        operationId,
        recordId,
        recordType,
        title,
        path: targetPath,
        previousPath: sourcePath,
        targetPath,
        paths: identityPaths,
        error,
        observed: facts,
      });
    }
    const success = result(STATE.SUCCESS, {
      operationId,
      recordId,
      recordType,
      title,
      path: targetPath,
      previousPath: sourcePath,
      targetPath,
      archived: true,
    });
    await env.journalRecord(operationId, "archive-record", STATE.SUCCESS, {
      input: { recordId, targetPath },
      recordId,
      createdPath: sourcePath,
      targetPath,
      result: success,
    });
    env.emit({
      type: "record-archived",
      recordId,
      recordType,
      path: targetPath,
      previousPath: sourcePath,
    });
    return success;
  }

  /**
   * Record-specific readiness (C2/C7): project/client records resolve through
   * the shared entity readiness predicate, and resources through the same
   * shared initialized-record predicate the resource collection uses. A record
   * that is not ready is never reported as successfully archived, including a
   * record that already sits in Archive.
   * @param {string} path @param {string} type @param {string} recordId
   */
  async function readyRecord(path, type, recordId) {
    if (type === "project" || type === "client") {
      const state = await env.recordState(path);
      if (state.state !== STATE.SUCCESS) {
        return {
          ok: false,
          reason:
            (state.error && (state.error.message || state.error.code)) || String(state.state),
        };
      }
      if (String(state.record.type) !== type || String(state.record.id) !== String(recordId)) {
        return { ok: false, reason: "record-identity-mismatch" };
      }
      return { ok: true, record: state.record };
    }
    const readiness = await env.inspectInitialized(path, { kind: type, id: recordId });
    if (!readiness.ok) return { ok: false, reason: readiness.reason };
    return { ok: true, readiness };
  }

  /**
   * Explicit archive move. The operation is idempotent for a repeated
   * operation id, serialized by operation id and by record identity for
   * concurrent submissions, and additionally serialized at the destination
   * path so two distinct records can never race for one Archive filename.
   * Recorded success is re-verified against observed state; a failed or
   * pending move resumes from the stored source/target, never a newly selected
   * plan; changed input or a cross-kind replay is rejected before any action.
   * @param {{ operationId?: string, recordId?: string, targetPath?: string | null }} [input]
   */
  async function archiveRecord(input = {}) {
    const operationId = input.operationId || uuid();
    const recordId = String(input.recordId || "");
    if (!recordId) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        error: { code: "missing-record-id", message: "An explicit record id is required." },
      });
    }
    const requestedTarget = input.targetPath == null ? null : String(input.targetPath);

    return deps.serializer.run("archive-op:" + operationId, () =>
      deps.serializer.run("archive:" + recordId, async () => {
        const prior = await deps.journal.getOperation(operationId);
        if (prior) {
          // Bind the operation id immutably: an existing operation id belongs
          // to one archive kind, one record, and one captured destination.
          if (prior.kind !== "archive-record") {
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              error: {
                code: "operation-kind-mismatch",
                message:
                  "Operation " +
                  operationId +
                  " belongs to " +
                  String(prior.kind) +
                  ", not archive-record.",
              },
            });
          }
          const priorRequest = prior.input || {};
          const boundRecordId =
            prior.recordId != null
              ? String(prior.recordId)
              : priorRequest.recordId
                ? String(priorRequest.recordId)
                : null;
          if (boundRecordId !== null && boundRecordId !== recordId) {
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              error: {
                code: "operation-input-changed",
                message:
                  "Operation " + operationId + " already belongs to a different record.",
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
                  "Operation " +
                  operationId +
                  " already captured a destination; start a new archive for a different destination.",
              },
            });
          }
          // A recorded refusal is terminal for that operation id; a changed
          // destination needs a new operation, matching the shared rule.
          if (prior.state === STATE.CONFLICT || prior.state === STATE.VALIDATION_ERROR) {
            return (
              prior.result ||
              result(prior.state, { operationId, recordId, error: prior.error || null })
            );
          }
        }

        const located = await locateRecord(recordId);
        if (located.state === "conflict") {
          const error = {
            code: "duplicate-record-identity",
            message: "More than one user record carries id " + recordId + ".",
            paths: located.paths,
          };
          await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
            input: { recordId, targetPath: requestedTarget },
            recordId,
            error,
          });
          return result(STATE.CONFLICT, { operationId, recordId, paths: located.paths, error });
        }
        if (located.state === "missing") {
          const error = {
            code: "record-not-found",
            message: "No user record carries id " + recordId + ".",
          };
          await env.journalRecord(operationId, "archive-record", STATE.VALIDATION_ERROR, {
            input: { recordId, targetPath: requestedTarget },
            recordId,
            error,
          });
          return result(STATE.VALIDATION_ERROR, { operationId, recordId, error });
        }

        // Recovery resolves the source by identity (the stored createdPath is
        // the same record while it survives), but the destination always comes
        // from the captured plan, never a newly selected one.
        const sourcePath = located.path;
        const frontmatter = await deps.vault.getFrontmatter(sourcePath);
        if (!frontmatter || !frontmatter.id) {
          const error = {
            code: "record-not-initialized",
            message: "The record at " + sourcePath + " has no readable identity.",
          };
          await env.journalRecord(operationId, "archive-record", STATE.INITIALIZATION_INCOMPLETE, {
            input: { recordId, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            recordId,
            path: sourcePath,
            error,
          });
        }
        const recordType = String(frontmatter.type || "");
        const title = titleOf(frontmatter, sourcePath);

        // Supported type and complete record readiness are validated before
        // any already-archived success, so a malformed or out-of-scope record
        // never reads as successfully archived.
        if (!isArchivableType(recordType)) {
          const error = {
            code: "unsupported-record-type",
            message:
              "Ticket 14 archives project, client, and resource records; " +
              (recordType || "this record") +
              " is not archived by this action.",
          };
          await env.journalRecord(operationId, "archive-record", STATE.VALIDATION_ERROR, {
            input: { recordId, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.VALIDATION_ERROR, {
            operationId,
            recordId,
            recordType,
            path: sourcePath,
            error,
          });
        }
        const readiness = await readyRecord(sourcePath, recordType, recordId);
        if (!readiness.ok) {
          const error = {
            code: "record-not-initialized",
            message: "Record is not initialized: " + readiness.reason,
          };
          await env.journalRecord(operationId, "archive-record", STATE.INITIALIZATION_INCOMPLETE, {
            input: { recordId, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.INITIALIZATION_INCOMPLETE, {
            operationId,
            recordId,
            recordType,
            path: sourcePath,
            error,
          });
        }

        if (isArchivedPath(sourcePath)) {
          const success = result(STATE.SUCCESS, {
            operationId,
            recordId,
            recordType,
            title,
            path: sourcePath,
            previousPath: sourcePath,
            targetPath: sourcePath,
            archived: true,
            alreadyArchived: true,
          });
          await env.journalRecord(operationId, "archive-record", STATE.SUCCESS, {
            input: { recordId, targetPath: requestedTarget },
            recordId,
            createdPath: sourcePath,
            targetPath: sourcePath,
            result: success,
          });
          return success;
        }

        // This operation already completed, but the record is no longer in
        // Archive: a later intentional user movement supersedes the recorded
        // result. Report the current identity as a conflict and never re-run
        // the captured move, which would silently undo that movement. The
        // terminal success stays journaled so the refusal is deterministic.
        if (prior && prior.state === STATE.SUCCESS) {
          const archivedPath =
            prior.targetPath != null
              ? String(prior.targetPath)
              : prior.input && prior.input.targetPath != null
                ? String(prior.input.targetPath)
                : null;
          return result(STATE.CONFLICT, {
            operationId,
            recordId,
            recordType,
            title,
            path: sourcePath,
            currentPath: sourcePath,
            previousPath: prior.createdPath != null ? String(prior.createdPath) : sourcePath,
            targetPath: archivedPath,
            archived: false,
            superseded: true,
            error: {
              code: "archive-superseded",
              message:
                "This archive already completed; the record now lives at " +
                sourcePath +
                ". A new archive is required to move it again.",
            },
          });
        }

        // Resume from the captured plan when the move was already dispatched;
        // otherwise the destination is the filename-preserving default or the
        // caller's explicitly chosen resolution.
        const storedTargetPath =
          prior && prior.input && prior.input.targetPath != null
            ? String(prior.input.targetPath)
            : null;
        const desiredTarget = storedTargetPath || requestedTarget || defaultArchivePath(sourcePath);
        const validatedTarget = validateTargetPath(desiredTarget);
        if (!validatedTarget.ok) {
          const error = {
            code: "invalid-archive-target",
            message:
              "Archive destination must be a Markdown note inside Archive (" +
              validatedTarget.reason +
              ").",
          };
          await env.journalRecord(operationId, "archive-record", STATE.VALIDATION_ERROR, {
            input: { recordId, targetPath: desiredTarget },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.VALIDATION_ERROR, {
            operationId,
            recordId,
            recordType,
            path: sourcePath,
            error,
          });
        }
        const targetPath = validatedTarget.path;
        if (normalizeRecordPath(targetPath) === normalizeRecordPath(sourcePath)) {
          const error = {
            code: "invalid-archive-target",
            message: "Archive destination is the record's current path.",
          };
          await env.journalRecord(operationId, "archive-record", STATE.VALIDATION_ERROR, {
            input: { recordId, targetPath },
            recordId,
            createdPath: sourcePath,
            error,
          });
          return result(STATE.VALIDATION_ERROR, {
            operationId,
            recordId,
            recordType,
            path: sourcePath,
            error,
          });
        }

        // Two distinct records can share one original filename. The move is
        // serialized at the destination and re-inspected inside that lock, so
        // the second move sees the first record and reports the collision.
        return deps.serializer.run("archive-destination:" + targetPath, async () => {
          const sourceStillExists = await deps.vault.exists(sourcePath);
          if (!sourceStillExists) {
            const relocated = await locateRecord(recordId);
            if (relocated.state === "found" && isArchivedPath(relocated.path)) {
              const relocatedFm = await deps.vault.getFrontmatter(relocated.path);
              if (relocatedFm && String(relocatedFm.id) === recordId) {
                const relocatedReady = await readyRecord(
                  relocated.path,
                  String(relocatedFm.type || ""),
                  recordId
                );
                if (relocatedReady.ok) {
                  return result(STATE.SUCCESS, {
                    operationId,
                    recordId,
                    recordType,
                    title,
                    path: relocated.path,
                    previousPath: sourcePath,
                    targetPath: relocated.path,
                    archived: true,
                    alreadyArchived: true,
                    recovered: true,
                  });
                }
                const error = {
                  code: "record-not-initialized",
                  message: "Record is not initialized: " + relocatedReady.reason,
                };
                return result(STATE.INITIALIZATION_INCOMPLETE, {
                  operationId,
                  recordId,
                  recordType,
                  path: relocated.path,
                  error,
                });
              }
            }
            const error = {
              code: "record-source-missing",
              message:
                "The record is no longer at " +
                sourcePath +
                "; observed state was not changed.",
              sourcePath,
              targetPath,
            };
            await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
              input: { recordId, targetPath },
              recordId,
              createdPath: sourcePath,
              targetPath,
              error,
            });
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              recordType,
              title,
              path: sourcePath,
              previousPath: sourcePath,
              targetPath,
              error,
            });
          }

          if (await deps.vault.exists(targetPath)) {
            const existing = await deps.vault.getFrontmatter(targetPath);
            if (existing && existing.id != null && String(existing.id) === recordId) {
              const error = {
                code: "archive-duplicate-copy",
                message:
                  "Both " + sourcePath + " and " + targetPath + " carry id " + recordId + ".",
              };
              await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
                input: { recordId, targetPath },
                recordId,
                createdPath: sourcePath,
                targetPath,
                error,
              });
              return result(STATE.CONFLICT, {
                operationId,
                recordId,
                recordType,
                title,
                path: sourcePath,
                previousPath: sourcePath,
                targetPath,
                error,
              });
            }
            const error = {
              code: "archive-target-conflict",
              message: "Archive already contains " + basenameOf(targetPath) + ".",
            };
            const suggestion = suggestedArchivePath(sourcePath, recordId);
            await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
              input: { recordId, targetPath },
              recordId,
              createdPath: sourcePath,
              targetPath,
              error,
            });
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              recordType,
              title,
              path: sourcePath,
              previousPath: sourcePath,
              targetPath,
              suggestedPath: suggestion,
              error,
            });
          }

          await env.journalRecord(operationId, "archive-record", "pending", {
            input: { recordId, targetPath },
            recordId,
            createdPath: sourcePath,
            targetPath,
          });
          try {
            await deps.vault.rename(sourcePath, targetPath);
          } catch (error) {
            const message = error && error.message ? error.message : String(error);
            const observed = await observeMove(recordId, sourcePath, targetPath);
            if (observed.sourceExists && !observed.targetExists) {
              const failure = { code: "move-failed", message, sourcePath, targetPath };
              await env.journalRecord(operationId, "archive-record", STATE.DEPENDENCY_UNAVAILABLE, {
                input: { recordId, targetPath },
                recordId,
                createdPath: sourcePath,
                targetPath,
                error: failure,
              });
              return result(STATE.DEPENDENCY_UNAVAILABLE, {
                operationId,
                recordId,
                recordType,
                title,
                path: sourcePath,
                previousPath: sourcePath,
                targetPath,
                error: failure,
              });
            }
            if (!observed.sourceExists && observed.targetExists) {
              // The native move completed despite the thrown error; verify
              // before reporting anything so a retry cannot duplicate the
              // record.
              return verifyMove({ operationId, recordId, recordType, title, sourcePath, targetPath });
            }
            const failure = {
              code: "move-outcome-unclear",
              message:
                "The move did not reach a verifiable state: source=" +
                observed.sourceExists +
                " target=" +
                observed.targetExists +
                ".",
              sourcePath,
              targetPath,
            };
            await env.journalRecord(operationId, "archive-record", STATE.CONFLICT, {
              input: { recordId, targetPath },
              recordId,
              createdPath: sourcePath,
              targetPath,
              error: failure,
            });
            return result(STATE.CONFLICT, {
              operationId,
              recordId,
              recordType,
              title,
              path: observed.sourceExists ? sourcePath : targetPath,
              previousPath: sourcePath,
              targetPath,
              error: failure,
              observed,
            });
          }

          return verifyMove({ operationId, recordId, recordType, title, sourcePath, targetPath });
        });
      })
    );
  }

  /**
   * Archived-record browse rows for the three supported types. Archived paths
   * are listed here and excluded from working collections; identity and
   * readiness are still checked, so a duplicate or uninitialized record is
   * reported rather than silently listed or dropped.
   * @param {{ type?: string | null }} [options]
   */
  async function browse(options = {}) {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<Record<string, any>>} */
    const rows = [];

    /** @param {"project" | "client"} type */
    async function addEntityRows(type) {
      const loaded = await env.loadRecordRows(type);
      for (const error of loaded.errors) errors.push(error);
      for (const row of loaded.rows) {
        if (!row.archived) continue;
        rows.push({
          id: row.id,
          type,
          typeLabel: archivableTypeLabel(type),
          path: row.path,
          title: row.title || null,
          dateCreated: row.dateCreated || "",
          detail: row.statusLabel || null,
          archived: true,
        });
      }
    }

    await addEntityRows("project");
    await addEntityRows("client");

    const identity = await env.identityMap();
    for (const path of await deps.vault.listMarkdownFiles()) {
      if (!isArchivedPath(path)) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || String(frontmatter.type || "") !== "resource") continue;
      if (!frontmatter.id) {
        errors.push({ code: "missing-id", path, message: "Resource record has no id." });
        continue;
      }
      const id = String(frontmatter.id);
      const paths = identity.get(id) || [];
      if (paths.length > 1) {
        errors.push({
          code: "duplicate-record-identity",
          id,
          paths: paths.slice().sort(),
          message: "More than one user record has id " + id,
        });
        continue;
      }
      const readiness = await env.inspectInitialized(path, { kind: "resource", id });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Resource record is not initialized: " + readiness.reason,
        });
        continue;
      }
      const row = env.normalizeResourceRow(path, frontmatter, "resource");
      rows.push({
        id: row.id,
        type: "resource",
        typeLabel: archivableTypeLabel("resource"),
        path: row.path,
        title: row.title || null,
        dateCreated: row.dateCreated || "",
        detail: row.resourceTypeLabel || null,
        topics: row.topics,
        areas: row.areas,
        projects: row.projects,
        clients: row.clients,
        contacts: row.contacts,
        archived: true,
      });
    }

    const requestedType = options.type == null || options.type === "" ? null : String(options.type);
    /** @type {Array<{ value: string, label: string, count: number }>} */
    const types = ARCHIVABLE_TYPES.map((type) => ({
      value: type.value,
      label: type.label,
      count: rows.filter((row) => row.type === type.value).length,
    }));
    const filtered = requestedType
      ? rows.filter((row) => row.type === requestedType)
      : rows.slice();
    filtered.sort(
      (a, b) =>
        String(a.typeLabel || "").localeCompare(String(b.typeLabel || "")) ||
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id).localeCompare(String(b.id))
    );
    /** @type {Array<{ field: string, value: string, label: string }>} */
    const activeFilters = [];
    if (requestedType) {
      const facet = types.find((entry) => entry.value === requestedType);
      activeFilters.push({
        field: "type",
        value: requestedType,
        label: facet ? facet.label : requestedType,
      });
    }
    return result(STATE.SUCCESS, {
      view: "archive",
      rows: filtered,
      facets: { types },
      filters: { type: requestedType },
      activeFilters,
      integrity: { errors },
    });
  }

  /**
   * Archive state for a containing record page (project/client). Non-archivable
   * entity types report `archivable: false` instead of a missing capability.
   * @param {string} containerPath
   */
  async function recordState(containerPath) {
    const record = await env.recordState(containerPath);
    if (record.state !== STATE.SUCCESS) return record;
    const row = record.record;
    const archivable = isArchivableType(row.type);
    const archived = isArchivedPath(row.path);
    return result(STATE.SUCCESS, {
      recordId: row.id,
      recordType: row.type,
      title: row.title || null,
      path: row.path,
      archivable,
      archived,
      targetPath: archivable && !archived ? defaultArchivePath(row.path) : null,
    });
  }

  return {
    archiveRecord,
    browse,
    recordState,
    isArchivableType,
    defaultArchivePath,
    suggestedArchivePath,
  };
}

module.exports = {
  ARCHIVABLE_TYPES,
  ARCHIVABLE_TYPE_VALUES,
  isArchivableType,
  archivableTypeLabel,
  createArchiveFlow,
};
