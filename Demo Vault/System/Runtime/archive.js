"use strict";

/**
 * Non-task archive predicate (contract C2). A non-task record is archived
 * exactly when its normalized path is inside the Archive folder. There is no
 * second archived boolean or status: working entity directories exclude
 * archived paths, while relationship resolution and task eligibility still
 * search them, so moving a record never silently hides a commitment.
 *
 * Ticket 06 defines the predicate; ticket 14 supplies the explicit move
 * action that reuses it.
 */

const ARCHIVE_FOLDER = "Archive";

/**
 * Normalize a vault path for comparison: forward slashes, collapsed
 * separators, no leading `./` or `/`. Paths are compared as stored, because
 * identity (not the path) is the record key.
 * @param {unknown} path
 * @returns {string}
 */
function normalizeRecordPath(path) {
  if (path == null) return "";
  return String(path)
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\//, "");
}

/**
 * @param {unknown} path
 * @returns {boolean} true when the normalized path lives in Archive
 */
function isArchivedPath(path) {
  const normalized = normalizeRecordPath(path);
  return normalized === ARCHIVE_FOLDER || normalized.startsWith(ARCHIVE_FOLDER + "/");
}

/**
 * True when the record path is a working (non-archived) record path. Archived
 * copies still resolve through links, so scans use this only for working
 * listings.
 * @param {unknown} path
 * @returns {boolean}
 */
function isWorkingRecordPath(path) {
  return !isArchivedPath(path);
}

module.exports = { ARCHIVE_FOLDER, normalizeRecordPath, isArchivedPath, isWorkingRecordPath };
