"use strict";

/**
 * Common record metadata (contract C2). Identity and creation metadata are
 * allocated once, before the owning plugin creates the file, and are pure
 * inputs here: the workflow captures the clock values in its immutable plan so
 * midnight or retries cannot change them.
 */

/**
 * @param {object} input
 * @param {string} input.id pre-allocated UUID
 * @param {string} input.type
 * @param {string} input.title
 * @param {string} input.day local calendar day captured at allocation
 * @param {string} input.timestamp ISO timestamp captured at allocation
 * @param {string} input.timeZone IANA zone captured at allocation
 * @param {string | null} [input.dailyPath] creation-day daily path
 * @param {string | null} [input.origin] source page path
 * @returns {Record<string, unknown>} frontmatter fields for the record
 */
function buildMetadata(input) {
  /** @type {Record<string, unknown>} */
  const fields = {
    id: input.id,
    type: input.type,
    title: input.title,
    dateCreated: input.timestamp,
    created_day: input.day,
    created_timezone: input.timeZone,
  };
  if (input.dailyPath) {
    fields.daily = "[[" + input.dailyPath.replace(/\.md$/i, "") + "]]";
  }
  if (input.origin) {
    fields.origin = "[[" + input.origin.replace(/\.md$/i, "") + "]]";
  }
  return fields;
}

module.exports = { buildMetadata };
