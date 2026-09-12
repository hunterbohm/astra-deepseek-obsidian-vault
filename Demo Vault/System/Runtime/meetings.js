"use strict";

/**
 * Meeting records (contract C2/C5/C7).
 *
 * A meeting is an entity record with common creation metadata plus
 * `starts_at` (ISO datetime that retains its offset), `participants` (contact
 * links), zero/one `projects` link, an optional `client`, and the Agenda,
 * Notes, Decisions, and Follow-ups body sections. The Follow-ups section
 * embeds the generated native task view for this meeting, so follow-up
 * TaskNotes remain the single task-state authority.
 *
 * `starts_at` describes the meeting's own local event day: day membership
 * compares that offset-local calendar day and never `created_day`, the note's
 * creation date, or a follow-up's schedule. `created_day` stays the day the
 * record was created.
 *
 * This module owns meeting-specific rules (schema, event-day membership,
 * relationship membership, and the content-preserving daily upgrade). The
 * shared entity creation flow in projects.js and the shared workflow own
 * identity, readiness, retry, and relationship resolution.
 */

const dates = require("./dates.js");
const taskSelectors = require("./taskSelectors.js");
const taskViews = require("./taskViews.js");
const schemas = require("./schemas.js");

const MEETINGS_FOLDER_DEFAULT = "Relationships/Meetings";

/** ISO datetime with an explicit offset (or Z): the offset is retained. */
const STARTS_AT_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const DAILY_MEETINGS_START = "<!-- demo:daily-meetings:start -->";
const DAILY_MEETINGS_END = "<!-- demo:daily-meetings:end -->";
const DAILY_MEETINGS_VIEW = "System/Views/Daily Meetings.md";
const DAILY_JOURNAL_START = "<!-- demo:daily-journal:start -->";
const DAILY_JOURNAL_END = "<!-- demo:daily-journal:end -->";
const DAILY_JOURNAL_VIEW = "System/Views/Daily Journal.md";
const DAILY_MEETINGS_REGION = [
  DAILY_MEETINGS_START,
  "",
  "## Meetings",
  "",
  "![[" + DAILY_MEETINGS_VIEW + "]]",
  "",
  DAILY_MEETINGS_END,
].join("\n");

/**
 * Validate an offset-bearing ISO datetime. Time and offset components must be
 * real values, so an invalid instant can never be stored as a meeting start
 * (for example 24:30 or 99:99:99 or a +99:99 offset).
 * @param {unknown} value
 * @returns {{ ok: boolean, value: string | null, offsetDay: string | null }}
 */
function validateStartsAt(value) {
  if (typeof value !== "string") return { ok: false, value: null, offsetDay: null };
  const text = value.trim();
  const match = STARTS_AT_PATTERN.exec(text);
  if (!match) return { ok: false, value: null, offsetDay: null };
  const [, day, hours, minutes, seconds, offset] = match;
  if (!dates.parseDay(day)) return { ok: false, value: null, offsetDay: null };
  if (Number(hours) > 23 || Number(minutes) > 59) {
    return { ok: false, value: null, offsetDay: null };
  }
  if (seconds != null && Number(seconds) > 59) {
    return { ok: false, value: null, offsetDay: null };
  }
  if (offset !== "Z") {
    const offsetMatch = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
    if (!offsetMatch) return { ok: false, value: null, offsetDay: null };
    if (Number(offsetMatch[2]) > 23 || Number(offsetMatch[3]) > 59) {
      return { ok: false, value: null, offsetDay: null };
    }
  }
  return { ok: true, value: text, offsetDay: day };
}

/**
 * The meeting's calendar day in the device zone (contract C5). The stored
 * `starts_at` keeps its own offset for the event's local clock, but day
 * membership converts the instant with the injected clock, so
 * `2026-09-12T00:30:00+02:00` belongs to the device's `2026-09-11` when the
 * device is in America/Chicago. Creation day and follow-up schedules are
 * independent of this value.
 * @param {unknown} value
 * @param {{ dayOf?: (value: string) => string | null } | null} [clock]
 * @returns {string | null}
 */
function meetingDay(value, clock) {
  const parsed = validateStartsAt(value);
  if (!parsed.ok || !parsed.value) return null;
  if (clock && typeof clock.dayOf === "function") {
    const converted = clock.dayOf(parsed.value);
    if (!converted) return null;
    return String(converted).slice(0, 10);
  }
  const date = new Date(parsed.value);
  if (Number.isNaN(date.getTime())) return null;
  return (
    date.getFullYear() +
    "-" +
    dates.pad(date.getMonth() + 1) +
    "-" +
    dates.pad(date.getDate())
  );
}

/**
 * Required body sections for meeting readiness. The Follow-ups section must
 * carry the shared ordered task-list block for this record, so a meeting whose
 * follow-up list cannot render is not reported as initialized. The authored
 * Agenda/Notes/Decisions sections remain untouched.
 * @param {string} recordId
 * @returns {string[]}
 */
function requiredSections(recordId) {
  return [
    "## Agenda",
    "## Notes",
    "## Decisions",
    "## Follow-ups",
    taskViews.recordTasksListBlock(),
  ];
}

/**
 * @param {Record<string, any> | null | undefined} fields
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateMeetingInput(fields) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  const input = fields || {};
  if (typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "A meeting title is required." });
  }
  const starts = validateStartsAt(input.starts_at);
  if (!starts.ok) {
    errors.push({
      field: "starts_at",
      message:
        "A meeting needs a date and time with an offset (for example 2026-09-12T14:00:00-05:00).",
    });
  }
  if (
    input.starts_day != null &&
    input.starts_day !== "" &&
    !dates.parseDay(String(input.starts_day))
  ) {
    errors.push({
      field: "starts_day",
      message: "Expected a calendar date (YYYY-MM-DD): " + String(input.starts_day),
    });
  }
  if (
    input.starts_time != null &&
    input.starts_time !== "" &&
    !/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(input.starts_time))
  ) {
    errors.push({
      field: "starts_time",
      message: "Expected a time (HH:MM): " + String(input.starts_time),
    });
  }
  if (
    input.participants != null &&
    (!Array.isArray(input.participants) ||
      input.participants.some((entry) => typeof entry !== "string" || !entry))
  ) {
    errors.push({ field: "participants", message: "Participants must be contact wikilinks." });
  }
  const projects = input.projects;
  if (
    projects != null &&
    (!Array.isArray(projects) || projects.some((entry) => typeof entry !== "string" || !entry))
  ) {
    errors.push({ field: "projects", message: "Projects must be wikilinks." });
  }
  if (Array.isArray(projects) && projects.length > 1) {
    errors.push({ field: "projects", message: "A meeting links at most one project." });
  }
  if (input.client != null && input.client !== "" && typeof input.client !== "string") {
    errors.push({ field: "client", message: "A client must be a wikilink." });
  }
  errors.push(...schemas.findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

/** @param {unknown} value */
function normalizePlanValue(value) {
  if (value == null || value === "") return null;
  if (Array.isArray(value)) return JSON.stringify(value.map((entry) => String(entry)));
  if (typeof value === "string") return value.trim();
  return value;
}

/**
 * Retry comparison for a meeting capture. Compares the caller's canonical
 * request so a repeated identical submission is not treated as changed input.
 * @param {Record<string, any>} stored
 * @param {Record<string, any>} incoming
 */
function planInputChanged(stored, incoming) {
  if (!incoming) return false;
  const base =
    stored && stored.requested && typeof stored.requested === "object"
      ? stored.requested
      : stored;
  if (!base) return false;
  if (
    incoming.starts_at !== undefined &&
    normalizePlanValue(incoming.starts_at) !== normalizePlanValue(base.starts_at)
  ) {
    return true;
  }
  for (const key of ["participants", "projects", "client"]) {
    if (incoming[key] === undefined) continue;
    if (normalizePlanValue(incoming[key]) !== normalizePlanValue(base[key])) return true;
  }
  if (
    incoming.distinct !== undefined &&
    Boolean(incoming.distinct) !== Boolean(base.distinct)
  ) {
    return true;
  }
  return false;
}

/**
 * Insert the generated Meetings region into an existing daily note. Only a
 * recognized generated structure is changed; authored text, headings, and the
 * note's `## scratch` writing are preserved. The region is idempotent.
 * @param {string} content
 * @returns {{ status: "already" | "insert" | "unrecognized", content?: string, reason?: string }}
 */
function insertDailyMeetingsRegion(content) {
  const start = content.indexOf(DAILY_MEETINGS_START);
  const end = content.indexOf(DAILY_MEETINGS_END);
  if (start !== -1 || end !== -1) {
    const starts = content.split(DAILY_MEETINGS_START).length - 1;
    const ends = content.split(DAILY_MEETINGS_END).length - 1;
    const ordered = start !== -1 && end !== -1 && start < end;
    const region = ordered ? content.slice(start, end + DAILY_MEETINGS_END.length) : "";
    if (starts !== 1 || ends !== 1 || !ordered || region.indexOf(DAILY_MEETINGS_VIEW) === -1) {
      return { status: "unrecognized", reason: "malformed-meetings-region" };
    }
    return { status: "already" };
  }
  // Meetings precede the journal links inside the generated middle of the
  // daily note. The insertion only proceeds on a recognized generated daily
  // note: without the tasks region and a valid journal region the note is
  // reported as unrecognized and left untouched, so a hand-written or damaged
  // day is never regenerated (contract C7).
  const tasksStart = content.indexOf("<!-- demo:daily-tasks:start -->");
  const tasksEnd = content.indexOf("<!-- demo:daily-tasks:end -->");
  if (tasksStart === -1 || tasksEnd === -1 || tasksStart > tasksEnd) {
    return { status: "unrecognized", reason: "missing-tasks-region" };
  }
  const journalStart = content.indexOf(DAILY_JOURNAL_START);
  const journalEnd = content.indexOf(DAILY_JOURNAL_END);
  const journalOrdered = journalStart !== -1 && journalEnd !== -1 && journalStart < journalEnd;
  const journalRegion = journalOrdered
    ? content.slice(journalStart, journalEnd + DAILY_JOURNAL_END.length)
    : "";
  if (
    content.split(DAILY_JOURNAL_START).length - 1 !== 1 ||
    content.split(DAILY_JOURNAL_END).length - 1 !== 1 ||
    !journalRegion.includes("![[" + DAILY_JOURNAL_VIEW + "]]")
  ) {
    return { status: "unrecognized", reason: "missing-journal-region" };
  }
  return {
    status: "insert",
    content:
      content.slice(0, journalStart) +
      DAILY_MEETINGS_REGION +
      "\n" +
      content.slice(journalStart),
  };
}

/**
 * @typedef {object} MeetingFlowEnv
 * @property {import("./workflow.js").WorkflowDeps} deps
 * @property {Record<string, string>} STATE
 * @property {string} dailyFolder
 * @property {RegExp} markerPattern
 * @property {ReturnType<import("./projects.js").createProjectFlow>} projectFlow
 * @property {() => Promise<Map<string, string[]>>} identityMap
 * @property {(value: unknown) => string | null} asDay
 * @property {(event: Record<string, unknown>) => void} emit
 */

/**
 * @param {MeetingFlowEnv} env
 */
function createMeetingFlow(env) {
  const deps = env.deps;
  const STATE = env.STATE;

  /** @param {string} state @param {Record<string, unknown>} extra */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /** @param {Record<string, any>} a @param {Record<string, any>} b @param {number} direction */
  function compareMeetings(a, b, direction) {
    const cmp =
      String(a.starts_at || "").localeCompare(String(b.starts_at || "")) ||
      String(a.title || "").localeCompare(String(b.title || "")) ||
      String(a.id || "").localeCompare(String(b.id || ""));
    return cmp * direction;
  }

  /**
   * Resolve a meeting relationship link to a record identity. A missing,
   * ambiguous, wrong-type, or duplicated link is an integrity finding, never
   * an empty relationship (C2).
   * @param {string} link
   * @param {string} sourcePath
   * @param {string} expectType
   * @param {Array<Record<string, unknown>>} errors
   * @param {string} ownerPath
   * @returns {Promise<{ id: string | null, frontmatter: Record<string, unknown> | null }>}
   */
  async function resolveTarget(link, sourcePath, expectType, errors, ownerPath) {
    const normalized = taskSelectors.normalizeLink(link);
    if (!normalized) {
      errors.push({
        code: "malformed-meeting-link",
        path: ownerPath,
        entries: [String(link)],
        message: "Meeting " + expectType + " link is malformed.",
      });
      return { id: null, frontmatter: null };
    }
    const located = /** @type {any} */ (
      typeof deps.vault.resolveLink === "function"
        ? await deps.vault.resolveLink(normalized, sourcePath)
        : { state: "missing" }
    );
    if (located.state === "ambiguous") {
      errors.push({
        code: "ambiguous-meeting-link",
        path: ownerPath,
        link: normalized,
        paths: [ownerPath].concat(
          Array.isArray(located.candidates) ? located.candidates.map(String).sort() : []
        ),
        message: "Meeting " + expectType + " link matches more than one record: " + normalized,
      });
      return { id: null, frontmatter: null };
    }
    if (located.state !== "found" || !located.path) {
      errors.push({
        code: "unresolved-meeting-link",
        path: ownerPath,
        link: normalized,
        message: "Meeting " + expectType + " link is unresolved: " + normalized,
      });
      return { id: null, frontmatter: null };
    }
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || frontmatter.type !== expectType || !frontmatter.id) {
      errors.push({
        code: "invalid-meeting-link",
        path: ownerPath,
        link: normalized,
        recordPath: located.path,
        message: "Meeting " + expectType + " link is not a " + expectType + " record: " + normalized,
      });
      return { id: null, frontmatter: null };
    }
    const id = String(frontmatter.id);
    const paths = (await env.identityMap()).get(id) || [];
    if (paths.length > 1) {
      errors.push({
        code: "duplicate-meeting-link",
        path: ownerPath,
        link: normalized,
        id,
        message: "Meeting " + expectType + " link identity is duplicated: " + normalized,
      });
      return { id: null, frontmatter: null };
    }
    return { id, frontmatter };
  }

  /**
   * One meeting's resolved relationships: its project identities, its own
   * client plus the clients derived from those projects, and its participant
   * contact identities. Used for record membership so a client page shows a
   * meeting linked through a company project once, not twice.
   * @param {Record<string, any>} row
   * @param {Array<Record<string, unknown>>} errors
   */
  async function relationsFor(row, errors) {
    /** @type {string[]} */
    const projectIds = [];
    /** @type {string[]} */
    const clientIds = [];
    /** @type {string[]} */
    const contactIds = [];
    function push(list, id) {
      if (id && !list.includes(id)) list.push(id);
    }
    for (const link of Array.isArray(row.projects) ? row.projects : []) {
      const project = await resolveTarget(link, row.path, "project", errors, row.path);
      if (!project.id) continue;
      push(projectIds, project.id);
      const projectClient = project.frontmatter ? project.frontmatter.client : null;
      if (projectClient) {
        const client = await resolveTarget(
          String(projectClient),
          row.path,
          "client",
          errors,
          row.path
        );
        push(clientIds, client.id);
      }
    }
    if (row.client) {
      const client = await resolveTarget(row.client, row.path, "client", errors, row.path);
      push(clientIds, client.id);
    }
    for (const link of Array.isArray(row.participants) ? row.participants : []) {
      const contact = await resolveTarget(link, row.path, "contact", errors, row.path);
      push(contactIds, contact.id);
    }
    return { projectIds, clientIds, contactIds };
  }

  /**
   * Meetings for one entity record page (C6/C7): a project's meetings by
   * declared project identity, a client's by its own client link or an
   * inherited project client, and a contact's by participation.
   * @param {{ containerPath: string }} input
   */
  async function meetingsForRecord(input) {
    const recordState = await env.projectFlow.recordState(input.containerPath);
    if (recordState.state !== STATE.SUCCESS || !recordState.record) return recordState;
    const record = recordState.record;
    if (record.type !== "project" && record.type !== "client" && record.type !== "contact") {
      return result(STATE.VALIDATION_ERROR, {
        error: {
          code: "unsupported-record",
          message: "Meetings are listed for project, client, and contact records.",
        },
      });
    }
    const loaded = await env.projectFlow.loadRecordRows("meeting");
    /** @type {Array<Record<string, unknown>>} */
    const errors = loaded.errors.slice();
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    for (const row of loaded.rows) {
      const relations = await relationsFor(row, errors);
      const matches =
        record.type === "project"
          ? relations.projectIds.includes(record.id)
          : record.type === "client"
            ? relations.clientIds.includes(record.id)
            : relations.contactIds.includes(record.id);
      if (!matches) continue;
      rows.push(Object.assign({}, row, { relations }));
    }
    rows.sort((a, b) => compareMeetings(a, b, -1));
    return result(STATE.SUCCESS, {
      view: "record-meetings",
      record,
      rows,
      integrity: { errors },
    });
  }

  /**
   * One day's meetings by `starts_at`'s offset-local event day (C5). The
   * creation day and any follow-up schedule are independent.
   * @param {string} day
   */
  async function meetingsDay(day) {
    const loaded = await env.projectFlow.loadRecordRows("meeting");
    const rows = loaded.rows
      .filter((row) => row.startsDay === day)
      .sort((a, b) => compareMeetings(a, b, 1));
    return result(STATE.SUCCESS, {
      view: "meetings-day",
      day,
      rows,
      integrity: { errors: loaded.errors },
    });
  }

  /**
   * A single meeting record and its body presentation for the meeting page.
   * @param {string} containerPath
   */
  async function meetingState(containerPath) {
    const state = await env.projectFlow.recordState(containerPath);
    if (state.state !== STATE.SUCCESS || !state.record) return state;
    if (state.record.type !== "meeting") {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "unsupported-record", message: "Not a meeting record." },
      });
    }
    return result(STATE.SUCCESS, {
      view: "meeting",
      meeting: Object.assign({}, state.record, {
        startsDay: env.asDay(state.record.starts_at),
      }),
      tabs: state.tabs,
      integrity: { errors: [] },
    });
  }

  /**
   * Content-preserving upgrade (C7): existing daily notes gain the generated
   * Meetings region through the same recognition rule as the journal region.
   * Authored writing is untouched and an unrecognized structure is reported,
   * never regenerated.
   */
  async function upgradeDailyMeetings() {
    const files = await deps.vault.listFiles(env.dailyFolder);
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
      const outcome = insertDailyMeetingsRegion(content);
      if (outcome.status === "already") continue;
      if (outcome.status !== "insert") {
        conflicts.push({ path, reason: outcome.reason || "unrecognized-daily-structure" });
        continue;
      }
      await deps.vault.write(path, /** @type {string} */ (outcome.content));
      upgraded += 1;
      env.emit({ type: "daily-meetings-upgraded", path });
    }
    return { state: STATE.SUCCESS, checked, upgraded, conflicts };
  }

  return {
    meetingState,
    meetingsForRecord,
    meetingsDay,
    upgradeDailyMeetings,
  };
}

module.exports = {
  MEETINGS_FOLDER_DEFAULT,
  STARTS_AT_PATTERN,
  DAILY_MEETINGS_START,
  DAILY_MEETINGS_END,
  DAILY_MEETINGS_VIEW,
  DAILY_MEETINGS_REGION,
  validateStartsAt,
  meetingDay,
  requiredSections,
  validateMeetingInput,
  planInputChanged,
  insertDailyMeetingsRegion,
  createMeetingFlow,
};
