"use strict";

/**
 * Entity records (contracts C2/C3/C6/C7): project, area, client, and
 * contact.
 *
 * Creation uses the same QuickAdd Template route as notes and fragments: the
 * shared workflow allocates identity and persists the complete operation/target
 * plan in the journal first, then dispatches the configured choice with the
 * planned filename. The template reads metadata from that pending plan and
 * stays free of creation side effects.
 *
 * The module also owns the record read models (working directories exclude
 * archived paths), the guarded project status lifecycle, the client contact
 * relationships used by every contextual creation route, and the note/journal
 * association queries used by record Notes tabs. Pure validation and status
 * rules stay separate from vault access so later tickets reuse them.
 */

const { uuid, shortId } = require("./ids.js");
const { buildMetadata } = require("./metadata.js");
const schemas = require("./schemas.js");
const {
  normalizeLink,
  normalizeLinkEntries,
  normalizeLinkList,
  decorateGlobalRow,
  compareRows,
} = require("./taskSelectors.js");
const taskSelectors = require("./taskSelectors.js");
const { normalizeNoteFilename, distinctPath } = require("./notes.js");
const { isArchivedPath } = require("./archive.js");
const portfolio = require("./portfolio.js");
const meetingsModule = require("./meetings.js");

/** Six stored project statuses with their functional labels. */
const PROJECT_STATUSES = Object.freeze([
  { value: "planned", label: "Planned", closed: false },
  { value: "active", label: "Active", closed: false },
  { value: "on-hold", label: "On Hold", closed: false },
  { value: "someday", label: "Someday/Maybe", closed: false },
  { value: "completed", label: "Completed", closed: true },
  { value: "cancelled", label: "Cancelled", closed: true },
]);

const PROJECT_STATUS_VALUES = new Set(PROJECT_STATUSES.map((status) => status.value));
const PROJECT_DEFAULT_STATUS = "active";
const CLOSED_PROJECT_STATUS_VALUES = new Set(
  PROJECT_STATUSES.filter((status) => status.closed).map((status) => status.value)
);

/** Seeded areas (C2): canonical name and unique area key. */
const SEEDED_AREAS = Object.freeze([
  { name: "Health", key: "health" },
  { name: "Home", key: "home" },
  { name: "Finances", key: "finances" },
  { name: "Learning", key: "learning" },
  { name: "Business", key: "business" },
  { name: "Clients", key: "clients" },
]);

const SYSTEM_PATH_PREFIXES = ["System/", ".scratch/", ".obsidian/", "build docs/"];

/** Entity record types share one creation/readiness/retry route. */
const ENTITY_TYPES = Object.freeze(["project", "area", "client", "contact", "meeting"]);

/** Seeded Clients area key: client work implies the Clients area (C6). */
const CLIENTS_AREA_KEY = "clients";

/**
 * The generated Clients directory embed that the seeded Clients area page
 * carries from ticket 07 until the shared area layout arrives in 11.
 */
const CLIENTS_DIRECTORY_VIEW = "System/Views/Clients Directory.md";

/** @param {unknown} status */
function isProjectStatus(status) {
  return PROJECT_STATUS_VALUES.has(String(status));
}

/** @param {unknown} status */
function isClosedProjectStatus(status) {
  return CLOSED_PROJECT_STATUS_VALUES.has(String(status));
}

/** @param {unknown} status */
function projectStatusLabel(status) {
  const entry = PROJECT_STATUSES.find((candidate) => candidate.value === String(status));
  return entry ? entry.label : null;
}

/**
 * Unique area key: the six seeded areas keep their canonical key; another area
 * uses a slug derived from its title (a slug is unique per record; a caller may
 * supply its own explicit key).
 * @param {unknown} title
 * @returns {string}
 */
function deriveAreaKey(title) {
  const text = String(title == null ? "" : title).trim().toLowerCase();
  const seeded = SEEDED_AREAS.find((area) => area.name.toLowerCase() === text);
  if (seeded) return seeded.key;
  const slug = text
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return slug || "area";
}

/**
 * @param {unknown} key
 * @returns {boolean}
 */
function isAreaKey(key) {
  return typeof key === "string" && /^[a-z0-9][a-z0-9-]*$/.test(key);
}

/**
 * @param {Record<string, any> | null | undefined} fields
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateProjectInput(fields) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  const input = fields || {};
  if (typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "A project title is required." });
  }
  if (typeof input.area !== "string" || !input.area.trim()) {
    errors.push({ field: "area", message: "A primary area is required." });
  }
  if (input.status != null && input.status !== "" && !isProjectStatus(input.status)) {
    errors.push({ field: "status", message: "Unknown project status: " + String(input.status) });
  }
  for (const field of ["outcome", "completion_criteria"]) {
    if (input[field] != null && typeof input[field] !== "string") {
      errors.push({ field, message: "Expected text for " + field + "." });
    }
  }
  if (
    input.client != null &&
    input.client !== "" &&
    typeof input.client !== "string"
  ) {
    errors.push({ field: "client", message: "Expected a client link or nothing." });
  }
  if (
    input.contacts != null &&
    (!Array.isArray(input.contacts) ||
      input.contacts.some((entry) => typeof entry !== "string" || !entry))
  ) {
    errors.push({ field: "contacts", message: "Contacts must be wikilinks." });
  }
  errors.push(...schemas.findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

/**
 * @param {Record<string, any> | null | undefined} fields
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateAreaInput(fields) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  const input = fields || {};
  if (typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "An area name is required." });
  }
  if (input.area_key != null && input.area_key !== "" && !isAreaKey(input.area_key)) {
    errors.push({
      field: "area_key",
      message: "An area key must be a lowercase slug: " + String(input.area_key),
    });
  }
  errors.push(...schemas.findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

/**
 * @param {Record<string, any> | null | undefined} fields
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateClientInput(fields) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  const input = fields || {};
  if (typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "A client name is required." });
  }
  if (input.website != null && typeof input.website !== "string") {
    errors.push({ field: "website", message: "Expected text for the website." });
  }
  if (
    input.primary_contacts != null &&
    (!Array.isArray(input.primary_contacts) ||
      input.primary_contacts.some((entry) => typeof entry !== "string" || !entry))
  ) {
    errors.push({ field: "primary_contacts", message: "Primary contacts must be wikilinks." });
  }
  errors.push(...schemas.findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

/**
 * @param {Record<string, any> | null | undefined} fields
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateContactInput(fields) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  const input = fields || {};
  if (typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "A contact name is required." });
  }
  if (
    input.company != null &&
    input.company !== "" &&
    typeof input.company !== "string"
  ) {
    errors.push({ field: "company", message: "Expected a client link or nothing." });
  }
  for (const field of ["role", "email", "phone"]) {
    if (input[field] != null && typeof input[field] !== "string") {
      errors.push({ field, message: "Expected text for " + field + "." });
    }
  }
  errors.push(...schemas.findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

/**
 * Retry comparison for a captured entity plan. Compares the caller's
 * canonical input against the originally requested values, never against
 * allocated values that differ by design (a trimmed title, a suffixed area
 * key, the defaulted status). Only fields the caller actually supplied are
 * compared, so repeating the original submission is not treated as changed
 * input.
 * @param {Record<string, any>} stored
 * @param {Record<string, any>} incoming
 * @param {"project" | "area" | "client" | "contact" | "meeting"} type
 */
function planInputChanged(stored, incoming, type) {
  if (!incoming) return false;
  const base =
    stored && stored.requested && typeof stored.requested === "object"
      ? stored.requested
      : stored;
  if (!base) return false;
  /** @param {unknown} value */
  const text = (value) => (value == null ? "" : String(value));
  if (incoming.title !== undefined) {
    if (text(incoming.title).trim() !== text(base.title)) return true;
  }
  if (type === "project") {
    if (incoming.area !== undefined && text(incoming.area) !== text(base.area)) return true;
    if (
      incoming.outcome !== undefined &&
      text(incoming.outcome) !== text(base.outcome)
    ) {
      return true;
    }
    if (
      incoming.completion_criteria !== undefined &&
      text(incoming.completion_criteria) !== text(base.completion_criteria)
    ) {
      return true;
    }
    if (incoming.status !== undefined) {
      if (text(incoming.status || PROJECT_DEFAULT_STATUS) !== text(base.status)) return true;
    }
    if (
      incoming.client !== undefined &&
      text(incoming.client == null ? "" : incoming.client) !== text(base.client)
    ) {
      return true;
    }
    if (incoming.contacts !== undefined) {
      const a = Array.isArray(base.contacts) ? JSON.stringify(base.contacts.map(String)) : "[]";
      const b = Array.isArray(incoming.contacts)
        ? JSON.stringify(incoming.contacts.map(String))
        : "[]";
      if (a !== b) return true;
    }
  } else if (type === "area") {
    if (incoming.area_key !== undefined) {
      const requested =
        incoming.area_key == null || incoming.area_key === ""
          ? base.area_key == null
            ? null
            : base.area_key
          : String(incoming.area_key);
      if (text(requested) !== text(base.area_key)) return true;
    }
  } else if (type === "client") {
    if (incoming.website !== undefined && text(incoming.website) !== text(base.website)) {
      return true;
    }
    if (incoming.primary_contacts !== undefined) {
      const a = Array.isArray(base.primary_contacts)
        ? JSON.stringify(base.primary_contacts.map(String))
        : "[]";
      const b = Array.isArray(incoming.primary_contacts)
        ? JSON.stringify(incoming.primary_contacts.map(String))
        : "[]";
      if (a !== b) return true;
    }
  } else if (type === "contact") {
    if (
      incoming.company !== undefined &&
      text(incoming.company == null ? "" : incoming.company) !== text(base.company)
    ) {
      return true;
    }
    for (const field of ["role", "email", "phone"]) {
      if (incoming[field] !== undefined && text(incoming[field]) !== text(base[field])) return true;
    }
  } else if (type === "meeting") {
    if (meetingsModule.planInputChanged(stored, incoming)) return true;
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
 * @param {Record<string, any>} plan
 * @param {"project" | "area" | "client" | "contact" | "meeting"} type
 * @returns {{ ok: boolean, missing: string[] }}
 */
function validateCapturePlan(plan, type) {
  const required = [
    "type",
    "title",
    "created_day",
    "dateCreated",
    "created_timezone",
    "dailyPath",
    "intendedPath",
  ];
  if (type === "project") required.push("area", "status");
  if (type === "area") required.push("area_key");
  if (type === "meeting") required.push("starts_at");
  const missing = required.filter((key) => !plan || plan[key] == null || plan[key] === "");
  if (plan && plan.type !== type) missing.push("type");
  return { ok: missing.length === 0, missing };
}

/**
 * Resolve a link target relative to its source file, so a declared project
 * link such as `../../Projects/Alpha` from `Planning/Tasks/Child.md` still
 * identifies the project it points at (fail-closed closure checks).
 * @param {unknown} link
 * @param {string} sourcePath
 * @returns {string} normalized vault-relative target without extension
 */
function resolveRelativeLinkTarget(link, sourcePath) {
  const target = normalizeLink(link).replace(/\.md$/i, "");
  if (!target) return "";
  const sourceDir = String(sourcePath).includes("/")
    ? String(sourcePath).slice(0, String(sourcePath).lastIndexOf("/"))
    : "";
  /** @type {string[]} */
  const parts = target.startsWith("/") ? [] : sourceDir.split("/").filter(Boolean);
  for (const segment of target.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

/**
 * @param {"project" | "area" | "client" | "contact" | "meeting"} type
 * @param {string} path
 * @param {Record<string, unknown>} frontmatter
 */
function normalizeRecordRow(type, path, frontmatter) {
  if (type === "meeting") {
    const projects = normalizeLinkList(frontmatter.projects);
    const participants = normalizeLinkList(frontmatter.participants);
    return {
      id: String(frontmatter.id),
      type: "meeting",
      path,
      title: frontmatter.title || null,
      dateCreated: String(frontmatter.dateCreated || ""),
      archived: isArchivedPath(path),
      link: "[[" + path.replace(/\.md$/i, "") + "]]",
      starts_at: frontmatter.starts_at ? String(frontmatter.starts_at) : "",
      participants,
      projects,
      client: frontmatter.client ? normalizeLink(frontmatter.client) : null,
    };
  }
  const status = type === "project" ? String(frontmatter.status || "") : null;
  return {
    id: String(frontmatter.id),
    type,
    path,
    title: frontmatter.title || null,
    dateCreated: String(frontmatter.dateCreated || ""),
    archived: isArchivedPath(path),
    link: "[[" + path.replace(/\.md$/i, "") + "]]",
    area: frontmatter.area ? normalizeLink(frontmatter.area) : null,
    client: frontmatter.client ? normalizeLink(frontmatter.client) : null,
    status,
    statusLabel: type === "project" ? projectStatusLabel(status) : null,
    closed: type === "project" ? isClosedProjectStatus(status) : false,
    area_key: type === "area" ? (frontmatter.area_key ? String(frontmatter.area_key) : null) : null,
    outcome: type === "project" && frontmatter.outcome ? String(frontmatter.outcome) : null,
    completion_criteria:
      type === "project" && frontmatter.completion_criteria
        ? String(frontmatter.completion_criteria)
        : null,
    website: type === "client" && frontmatter.website ? String(frontmatter.website) : null,
    primary_contacts:
      type === "client" && Array.isArray(frontmatter.primary_contacts)
        ? frontmatter.primary_contacts.map((entry) => normalizeLink(entry)).filter(Boolean)
        : [],
    company: type === "contact" && frontmatter.company ? normalizeLink(frontmatter.company) : null,
    role: type === "contact" && frontmatter.role ? String(frontmatter.role) : null,
    email: type === "contact" && frontmatter.email ? String(frontmatter.email) : null,
    phone: type === "contact" && frontmatter.phone ? String(frontmatter.phone) : null,
  };
}

/**
 * @typedef {object} ProjectFlowEnv
 * @property {import("./workflow.js").WorkflowDeps} deps
 * @property {{ projectsFolder?: string, areasFolder?: string, clientsFolder?: string, contactsFolder?: string, meetingsFolder?: string, taskFolder: string, dailyFolder: string }} paths
 * @property {Record<string, string>} STATE
 * @property {{ project?: string, area?: string } | Record<string, string>} [captureChoices]
 * @property {(day: string) => string} dailyPathFor
 * @property {(kind: string, day: string, context: object) => Promise<Record<string, any>>} openPeriod
 * @property {(operationId: string, kind: string, state: string, fields: Record<string, any>) => Promise<unknown>} journalRecord
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} waitForInitialized
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} inspectInitialized
 * @property {(kind: string) => string[]} [creationSections]
 * @property {() => Promise<Map<string, string[]>>} identityMap
 * @property {() => Promise<{ rows: Array<Record<string, any>>, errors: Array<Record<string, unknown>> }>} loadTaskRows
 * @property {(link: string, sourcePath: string) => Promise<{ state: string, path?: string, candidates?: string[] }> | { state: string, path?: string, candidates?: string[] }} resolveLink
 * @property {(isUserRecordPath: string) => boolean} [isUserRecordPath]
 * @property {(value: unknown) => string | null} asDay
 * @property {(event: Record<string, unknown>) => void} emit
 * @property {(recordId: string) => Promise<void>} ensureRecordView
 * @property {() => Promise<unknown>} refreshTaskViews
 * @property {(path: string) => Promise<unknown>} [migrateRecordPage] Migrate one new record page to the shared task list at creation time
 */

/**
 * @param {ProjectFlowEnv} env
 */
function createProjectFlow(env) {
  const deps = env.deps;
  const STATE = env.STATE;
  const projectsFolder = env.paths.projectsFolder || "Projects";
  const areasFolder = env.paths.areasFolder || "Areas";
  const clientsFolder = env.paths.clientsFolder || "Relationships/Clients";
  const contactsFolder = env.paths.contactsFolder || "Relationships/Contacts";
  const meetingsFolder = env.paths.meetingsFolder || meetingsModule.MEETINGS_FOLDER_DEFAULT;

  /** @param {string} type */
  function kindFor(type) {
    return "create-" + String(type);
  }

  /** @param {"project" | "area" | "client" | "contact" | "meeting"} type */
  function folderFor(type) {
    if (type === "project") return projectsFolder;
    if (type === "area") return areasFolder;
    if (type === "client") return clientsFolder;
    if (type === "meeting") return meetingsFolder;
    return contactsFolder;
  }

  /** @param {string} state @param {Record<string, unknown>} extra @returns {Record<string, any>} */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /** @param {string} path */
  function withoutExtension(path) {
    return String(path).replace(/\.md$/i, "");
  }

  /**
   * Readiness expectation for one record type when it is read: a meeting
   * additionally proves its Follow-ups section carries this record's generated
   * native task view.
   * @param {string} type
   * @param {string} recordId
   */
  function readExpect(type, recordId) {
    if (type === "meeting") {
      return {
        kind: type,
        id: recordId,
        sections: meetingsModule.requiredSections(recordId),
      };
    }
    return { kind: type, id: recordId };
  }

  /**
   * Creation/resume expectation: the read expectation plus the per-kind
   * sections a new record's template must already have rendered (a new Area
   * carries the shared Resources panel). The extra sections are only required
   * while creating or resuming, so legacy records keep the read-only
   * expectation and the startup migration can still recognize and upgrade them
   * (C3/C7).
   * @param {"project" | "area" | "client" | "contact" | "meeting"} type
   * @param {string} recordId
   */
  function creationExpect(type, recordId) {
    const base = readExpect(type, recordId);
    const created = typeof env.creationSections === "function" ? env.creationSections(type) : [];
    if (created.length === 0) return base;
    return {
      kind: type,
      id: recordId,
      sections: (base.sections || []).concat(created),
    };
  }

  /** @param {"project" | "area" | "client" | "contact" | "meeting"} type @param {Record<string, any>} fields @param {string} recordId */
  function computeIntendedPath(type, fields, recordId) {
    const basePath = folderFor(type) + "/" + normalizeNoteFilename(fields.title) + ".md";
    return fields.distinct ? distinctPath(basePath, recordId) : basePath;
  }

  /**
   * Existing area keys across every area record (including archived ones) and
   * every pending area plan: keys are unique for the vault, not only the
   * working directory, and a plan whose file has not been created yet still
   * reserves its key.
   * @returns {Promise<Set<string>>}
   */
  async function existingAreaKeys() {
    /** @type {Set<string>} */
    const keys = new Set();
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "area" || !frontmatter.area_key) continue;
      keys.add(String(frontmatter.area_key));
    }
    const operations = await deps.journal.allOperations();
    for (const operation of Object.values(operations)) {
      if (!operation || operation.kind !== "create-area") continue;
      const key = operation.input && operation.input.area_key;
      if (key) keys.add(String(key));
    }
    return keys;
  }

  /**
   * @param {"project" | "area" | "client" | "contact" | "meeting"} type
   * @param {Record<string, any>} fields resolved effective fields
   * @param {Record<string, any>} context
   * @param {string} recordId
   * @param {string} intendedPath
   * @param {string | null} [resolvedArea]
   * @param {Record<string, any>} [requestedFields] caller's original request
   * @returns {Promise<Record<string, any>>}
   */
  async function buildPlan(
    type,
    fields,
    context,
    recordId,
    intendedPath,
    resolvedArea,
    requestedFields
  ) {
    const requested = requestedFields || fields;
    const timestamp = deps.clock.timestamp();
    /** @type {Record<string, any>} */
    const plan = {
      type,
      title: String(fields.title).trim(),
      distinct: !!fields.distinct,
      sourcePath: context.sourcePath || null,
      sourceId: context.sourceId || null,
      created_day: deps.clock.day(),
      dateCreated: timestamp,
      created_timezone: deps.clock.timeZone(),
      dailyPath: env.dailyPathFor(deps.clock.day()),
      intendedPath,
      // Scoped dashboard presentation class: full-width record page with the
      // shared Record Dashboard surface (C7). Standard Obsidian cssclasses,
      // like the demo-daily/demo-tasks period dashboards.
      cssclasses: ["demo-record"],
    };
    if (type === "project") {
      plan.area = resolvedArea || String(fields.area);
      plan.client = fields.client ? String(fields.client) : null;
      plan.contacts = Array.isArray(fields.contacts) ? fields.contacts.slice() : [];
      plan.outcome = fields.outcome != null ? String(fields.outcome) : "";
      plan.completion_criteria =
        fields.completion_criteria != null ? String(fields.completion_criteria) : "";
      plan.status = fields.status ? String(fields.status) : PROJECT_DEFAULT_STATUS;
      // The canonical request is retained separately from the resolved plan,
      // so a repeated identical submission (including shorthand wikilinks)
      // compares equal even when a value was resolved, defaulted, or trimmed.
      plan.requested = {
        title: String(requested.title == null ? "" : requested.title).trim(),
        area: requested.area != null ? String(requested.area) : null,
        client: requested.client ? String(requested.client) : null,
        contacts: Array.isArray(requested.contacts) ? requested.contacts.map(String) : [],
        outcome: requested.outcome != null ? String(requested.outcome) : "",
        completion_criteria:
          requested.completion_criteria != null ? String(requested.completion_criteria) : "",
        status: requested.status ? String(requested.status) : PROJECT_DEFAULT_STATUS,
        distinct: !!requested.distinct,
      };
    } else if (type === "area") {
      const requestedKey = fields.area_key ? String(fields.area_key) : null;
      const baseKey = requestedKey || deriveAreaKey(plan.title);
      const keys = await existingAreaKeys();
      plan.area_key = keys.has(baseKey) ? baseKey + "-" + shortId(recordId) : baseKey;
      plan.requested = {
        title: String(requested.title == null ? "" : requested.title).trim(),
        area_key: requested.area_key ? String(requested.area_key) : null,
        distinct: !!requested.distinct,
      };
    } else if (type === "client") {
      plan.website = fields.website != null ? String(fields.website) : "";
      plan.primary_contacts = Array.isArray(fields.primary_contacts)
        ? fields.primary_contacts.map(String)
        : [];
      plan.requested = {
        title: String(requested.title == null ? "" : requested.title).trim(),
        website: requested.website != null ? String(requested.website) : "",
        primary_contacts: Array.isArray(requested.primary_contacts)
          ? requested.primary_contacts.map(String)
          : [],
        distinct: !!requested.distinct,
      };
    } else if (type === "meeting") {
      plan.starts_at = String(fields.starts_at);
      plan.participants = Array.isArray(fields.participants)
        ? fields.participants.map(String)
        : [];
      plan.projects = Array.isArray(fields.projects) ? fields.projects.map(String) : [];
      plan.client = fields.client ? String(fields.client) : null;
      plan.requested = {
        title: String(requested.title == null ? "" : requested.title).trim(),
        starts_at: requested.starts_at ? String(requested.starts_at) : null,
        participants: Array.isArray(requested.participants)
          ? requested.participants.map(String)
          : [],
        projects: Array.isArray(requested.projects) ? requested.projects.map(String) : [],
        client: requested.client ? String(requested.client) : null,
        distinct: !!requested.distinct,
      };
    } else {
      plan.company = fields.company ? String(fields.company) : null;
      plan.role = fields.role != null ? String(fields.role) : "";
      plan.email = fields.email != null ? String(fields.email) : "";
      plan.phone = fields.phone != null ? String(fields.phone) : "";
      plan.requested = {
        title: String(requested.title == null ? "" : requested.title).trim(),
        company: requested.company ? String(requested.company) : null,
        role: requested.role != null ? String(requested.role) : "",
        email: requested.email != null ? String(requested.email) : "",
        phone: requested.phone != null ? String(requested.phone) : "",
        distinct: !!requested.distinct,
      };
    }
    return plan;
  }

  /**
   * Locate a user record by persistent identity anywhere in the vault. A
   * missing or duplicated identity is an integrity signal, not an empty
   * relationship (C2).
   * @param {string} id
   * @param {string | null} [expectType]
   * @returns {Promise<{ state: "found" | "missing" | "conflict" | "wrong-type", path?: string, paths?: string[] }>}
   */
  async function findRecordById(id, expectType) {
    const map = await env.identityMap();
    const paths = map.get(String(id)) || [];
    if (paths.length > 1) return { state: "conflict", paths: paths.slice().sort() };
    if (paths.length === 0) return { state: "missing" };
    const path = paths[0];
    const frontmatter = await deps.vault.getFrontmatter(path);
    if (expectType && (!frontmatter || frontmatter.type !== expectType)) {
      return { state: "wrong-type", path };
    }
    return { state: "found", path };
  }

  /**
   * Resolve a project's primary area to the real area record and return the
   * canonical wikilink plus the record row. A missing, ambiguous, invalid, or
   * duplicated area fails closed (contract C2).
   * @param {unknown} link
   * @returns {Promise<{ state: string, link?: string, id?: string, row?: Record<string, any>, path?: string, reason?: string }>}
   */
  async function resolveAreaLink(link) {
    if (link == null || link === "") return { state: "missing" };
    const located =
      typeof env.resolveLink === "function"
        ? await env.resolveLink(String(link), "")
        : { state: "missing" };
    if (located.state === "ambiguous") return { state: "ambiguous" };
    if (located.state !== "found" || !located.path) return { state: "missing" };
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || frontmatter.type !== "area" || !frontmatter.id) {
      return { state: "invalid" };
    }
    const paths = (await env.identityMap()).get(String(frontmatter.id)) || [];
    if (paths.length > 1) return { state: "conflict" };
    return {
      state: "found",
      link: "[[" + String(located.path).replace(/\.md$/i, "") + "]]",
      id: String(frontmatter.id),
      row: normalizeRecordRow("area", located.path, frontmatter),
    };
  }

  /**
   * Resolve a client link to the real client record (contract C2/C6). Archived
   * clients are never offered for new relationships, so a resolved archived
   * path is reported as unavailable rather than accepted silently.
   * @param {unknown} link
   * @returns {Promise<{ state: string, link?: string, id?: string, row?: Record<string, any>, path?: string, reason?: string }>}
   */
  async function resolveClientLink(link) {
    if (link == null || link === "") return { state: "missing" };
    const located =
      typeof env.resolveLink === "function"
        ? await env.resolveLink(String(link), "")
        : { state: "missing" };
    if (located.state === "ambiguous") return { state: "ambiguous" };
    if (located.state !== "found" || !located.path) return { state: "missing" };
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || frontmatter.type !== "client" || !frontmatter.id) {
      return { state: "invalid" };
    }
    const paths = (await env.identityMap()).get(String(frontmatter.id)) || [];
    if (paths.length > 1) return { state: "conflict" };
    if (isArchivedPath(located.path)) return { state: "archived", path: located.path };
    const readiness = await env.inspectInitialized(located.path, {
      kind: "client",
      id: String(frontmatter.id),
    });
    if (!readiness.ok) return { state: "uninitialized", path: located.path };
    return {
      state: "found",
      link: "[[" + String(located.path).replace(/\.md$/i, "") + "]]",
      id: String(frontmatter.id),
      row: normalizeRecordRow("client", located.path, frontmatter),
    };
  }

  /**
   * Resolve a project link to the real initialized project record (C2). A
   * meeting links at most one project; archived or uninitialized records are
   * rejected for new relationships rather than accepted silently.
   * @param {unknown} link
   * @returns {Promise<{ state: string, link?: string, id?: string, row?: Record<string, any>, path?: string }>}
   */
  async function resolveProjectLink(link) {
    if (link == null || link === "") return { state: "missing" };
    const located =
      typeof env.resolveLink === "function"
        ? await env.resolveLink(String(link), "")
        : { state: "missing" };
    if (located.state === "ambiguous") return { state: "ambiguous" };
    if (located.state !== "found" || !located.path) return { state: "missing" };
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || frontmatter.type !== "project" || !frontmatter.id) {
      return { state: "invalid" };
    }
    const paths = (await env.identityMap()).get(String(frontmatter.id)) || [];
    if (paths.length > 1) return { state: "conflict" };
    if (isArchivedPath(located.path)) return { state: "archived", path: located.path };
    const readiness = await env.inspectInitialized(located.path, {
      kind: "project",
      id: String(frontmatter.id),
    });
    if (!readiness.ok) return { state: "uninitialized", path: located.path };
    return {
      state: "found",
      link: "[[" + String(located.path).replace(/\.md$/i, "") + "]]",
      id: String(frontmatter.id),
      row: normalizeRecordRow("project", located.path, frontmatter),
    };
  }

  /**
   * The working Clients area record (C6: client work implies the Clients
   * area). Missing or duplicated seeded records fail closed.
   * @returns {Promise<{ state: "found" | "missing" | "conflict", row?: Record<string, any>, link?: string }>}
   */
  async function findClientsArea() {
    const areas = await loadRecordRows("area");
    const matches = areas.rows.filter(
      (row) => !row.archived && String(row.area_key || "") === CLIENTS_AREA_KEY
    );
    if (matches.length === 0) return { state: "missing" };
    if (matches.length > 1) return { state: "conflict" };
    return { state: "found", row: matches[0], link: matches[0].link };
  }

  /**
   * The user record a capture was launched from, resolved from explicit
   * context only (never the active leaf). An explicit sourceId is
   * authoritative: when it does not resolve to exactly one record, the result
   * is missing/conflict and the sourcePath is not consulted as a fallback.
   * @param {{ sourceId?: string | null, sourcePath?: string | null }} context
   */
  async function resolveContextSource(context = {}) {
    if (context.sourceId) {
      const paths = (await env.identityMap()).get(String(context.sourceId)) || [];
      if (paths.length > 1) return { state: "conflict", paths: paths.slice().sort() };
      if (paths.length === 0) return { state: "missing" };
      const frontmatter = await deps.vault.getFrontmatter(paths[0]);
      if (!frontmatter) return { state: "missing" };
      return {
        state: "found",
        id: String(context.sourceId),
        type: String(frontmatter.type || ""),
        path: paths[0],
        frontmatter,
      };
    }
    if (context.sourcePath && (await deps.vault.exists(context.sourcePath))) {
      const frontmatter = await deps.vault.getFrontmatter(context.sourcePath);
      if (frontmatter) {
        return {
          state: "found",
          id: frontmatter.id ? String(frontmatter.id) : null,
          type: String(frontmatter.type || ""),
          path: context.sourcePath,
          frontmatter,
        };
      }
    }
    return { state: "none" };
  }

  /**
   * Resolve contact wikilinks to real contact records (C2). Unresolvable or
   * ambiguous links are integrity errors, never an empty people list. The
   * returned field name matches the record field being resolved.
   * @param {string[]} links
   * @param {string | null} sourcePath
   * @param {string} [field]
   * @returns {Promise<{ rows: Array<Record<string, any>>, errors: Array<Record<string, any>> }>}
   */
  async function resolveContactLinks(links, sourcePath, field = "contacts") {
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    /** @type {Array<Record<string, any>>} */
    const errors = [];
    for (const link of links || []) {
      const located =
        typeof env.resolveLink === "function"
          ? await env.resolveLink(String(link), sourcePath || "")
          : { state: "missing" };
      if (located.state === "ambiguous") {
        errors.push({
          field,
          message: "The selected contact link is ambiguous: " + String(link),
        });
        continue;
      }
      if (located.state !== "found" || !located.path) {
        errors.push({
          field,
          message: "The selected contact was not found: " + String(link),
        });
        continue;
      }
      const frontmatter = await deps.vault.getFrontmatter(located.path);
      if (!frontmatter || frontmatter.type !== "contact" || !frontmatter.id) {
        errors.push({
          field,
          message: "Not a contact record: " + String(link),
        });
        continue;
      }
      const paths = (await env.identityMap()).get(String(frontmatter.id)) || [];
      if (paths.length > 1) {
        errors.push({
          field,
          message: "The selected contact identity is duplicated: " + String(link),
        });
        continue;
      }
      rows.push(
        Object.assign(normalizeRecordRow("contact", located.path, frontmatter), {
          link: "[[" + String(located.path).replace(/\.md$/i, "") + "]]",
        })
      );
    }
    return { rows, errors };
  }

  /**
   * Contacts related to one client (C6 zero/one/many rule): contacts whose
   * `company` link resolves to the client plus contacts explicitly listed in
   * the client's `primary_contacts`. Working contacts only; archived people
   * are never offered for new relationships.
   * @param {Record<string, any>} client
   * @returns {Promise<{ rows: Array<Record<string, any>>, errors: Array<Record<string, any>> }>}
   */
  async function relatedContactsForClient(client) {
    const contacts = await loadRecordRows("contact");
    const identity = await env.identityMap();
    /** @type {Set<string>} */
    const primaryIds = new Set();
    /** @type {Array<Record<string, any>>} */
    const errors = [];
    for (const link of client.primary_contacts || []) {
      const located =
        typeof env.resolveLink === "function"
          ? await env.resolveLink(String(link), client.path)
          : { state: "missing" };
      if (located.state === "ambiguous") {
        const candidates = Array.isArray(located.candidates)
          ? located.candidates.map((candidate) => String(candidate)).sort()
          : [];
        errors.push({
          code: "ambiguous-primary-contact",
          path: client.path,
          link: String(link),
          paths: [client.path].concat(candidates),
          message: "Client primary-contact link matches more than one record: " + String(link),
        });
        continue;
      }
      if (located.state !== "found" || !located.path) {
        errors.push({
          code: "unresolved-primary-contact",
          path: client.path,
          link: String(link),
          message: "Client primary-contact link is unresolved: " + String(link),
        });
        continue;
      }
      const frontmatter = await deps.vault.getFrontmatter(located.path);
      if (frontmatter && frontmatter.type === "contact" && frontmatter.id) {
        const id = String(frontmatter.id);
        const paths = identity.get(id) || [];
        if (paths.length > 1) {
          errors.push({
            code: "duplicate-primary-contact",
            path: client.path,
            link: String(link),
            id,
            paths: [client.path].concat(paths.slice().sort()),
            message: "Client primary-contact id " + id + " is carried by more than one record.",
          });
          continue;
        }
        primaryIds.add(id);
      } else {
        errors.push({
          code: "invalid-primary-contact",
          path: client.path,
          link: String(link),
          recordPath: located.path,
          message: "Client primary-contact link is not a contact record: " + String(link),
        });
      }
    }
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    for (const contact of contacts.rows) {
      if (contact.archived) continue;
      let viaCompany = false;
      if (contact.company) {
        const located =
          typeof env.resolveLink === "function"
            ? await env.resolveLink(contact.company, contact.path)
            : { state: "missing" };
        if (located.state === "found" && located.path) {
          const frontmatter = await deps.vault.getFrontmatter(located.path);
          viaCompany =
            !!frontmatter &&
            frontmatter.type === "client" &&
            String(frontmatter.id) === String(client.id);
        }
      }
      const primary = primaryIds.has(contact.id);
      if (!viaCompany && !primary) continue;
      rows.push(
        Object.assign({}, contact, {
          primary,
          relationship: primary ? "primary" : "company",
        })
      );
    }
    rows.sort(
      (a, b) =>
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id).localeCompare(String(b.id))
    );
    return { rows, errors: errors.concat(contacts.errors) };
  }

  /**
   * Shared client-contact creation rule (C3/C6): absent selection defaults to
   * nothing with no related contacts, the sole contact when there is one, and
   * a required choice when there are several. Explicit selections must resolve
   * and be related to the client.
   * @param {string[] | null | undefined} explicitLinks
   * @param {Array<Record<string, any>>} relatedRows
   * @param {string | null} sourcePath
   * @returns {Promise<{ contacts: string[], errors: Array<Record<string, any>> }>}
   */
  async function selectClientContacts(explicitLinks, relatedRows, sourcePath) {
    if (explicitLinks == null || explicitLinks.length === 0) {
      if (relatedRows.length === 0) return { contacts: [], errors: [] };
      if (relatedRows.length === 1) return { contacts: [relatedRows[0].link], errors: [] };
      return {
        contacts: [],
        errors: [
          {
            field: "contacts",
            code: "contact-selection-required",
            availableContacts: relatedRows.map((row) => ({
              id: row.id,
              title: row.title,
              link: row.link,
            })),
            message:
              "This client has " +
              relatedRows.length +
              " contacts; choose one or more.",
          },
        ],
      };
    }
    const resolved = await resolveContactLinks(explicitLinks, sourcePath);
    if (resolved.errors.length > 0) return { contacts: [], errors: resolved.errors };
    const relatedIds = new Set(relatedRows.map((row) => String(row.id)));
    /** @type {Array<Record<string, any>>} */
    const unrelated = resolved.rows.filter((row) => !relatedIds.has(String(row.id)));
    if (unrelated.length > 0) {
      return {
        contacts: [],
        errors: unrelated.map((row) => ({
          field: "contacts",
          message:
            "The selected contact is not related to this client: " +
            String(row.title || row.path),
        })),
      };
    }
    return { contacts: resolved.rows.map((row) => row.link), errors: [] };
  }

  /**
   * @param {"project" | "area" | "client" | "contact" | "meeting"} type
   * @param {Record<string, any>} fields
   * @param {Record<string, any>} context
   */
  async function create(operationId, type, fields, context = {}) {
    const kind = kindFor(type);
    return deps.serializer.run("operation:" + operationId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      if (prior) return resume(prior, { type, fields, context });

      const validation =
        type === "project"
          ? validateProjectInput(fields || {})
          : type === "area"
            ? validateAreaInput(fields || {})
            : type === "client"
              ? validateClientInput(fields || {})
              : type === "meeting"
                ? meetingsModule.validateMeetingInput(fields || {})
                : validateContactInput(fields || {});
      validation.errors.push(
        ...schemas.findTemplateDelimiters(
          { sourcePath: context.sourcePath || null, sourceId: context.sourceId || null },
          "context"
        )
      );
      // Client-page creation defaults (C3/C6): the company relationship and
      // the zero/one/many contact rule are applied here, so every subsequent
      // template (meetings, resources) inherits the same behavior. The caller's
      // original request is preserved separately for idempotent retries.
      const requestedFields = fields || {};
      const effective = Object.assign({}, fields || {});
      const source = await resolveContextSource(context || {});
      if (source.state === "conflict") {
        validation.errors.push({
          field: "source",
          message: "The source page identity is duplicated.",
        });
      } else if (source.state === "missing" && context.sourceId) {
        validation.errors.push({
          field: "source",
          message: "The source page was not found.",
        });
      }
      // A found source UUID alone is not initialization: relationship defaults
      // are only derived from a record that passes the shared readiness probe.
      let sourceReady = true;      if (
        source.state === "found" &&
        source.path &&
        (source.type === "client" || source.type === "contact" || source.type === "project")
      ) {
        const readiness = source.id
          ? await env.inspectInitialized(source.path, { kind: source.type, id: source.id })
          : { ok: false, reason: "missing-id" };
        if (!readiness.ok) {
          sourceReady = false;
          validation.errors.push({
            field: "source",
            message: "The source " + source.type + " page is not initialized: " + readiness.reason,
          });
        }
      }
      // Provenance (C3/C6): the resolved source record is authoritative. A
      // capture launched from a record stores that record's actual path, even
      // when the caller supplied only its id or a stale path, so `origin`
      // always points at the record the capture came from.
      const provenance = Object.assign({}, context || {}, {
        sourcePath:
          source.state === "found" && source.path
            ? String(source.path)
            : context.sourcePath || null,
      });
      const sourceIsClient =
        sourceReady && source.state === "found" && source.type === "client";
      /** @type {Record<string, any> | null} */
      let sourceClient = null;
      if (sourceIsClient && source && source.path) {
        const sourceFrontmatter = source.frontmatter || {};
        sourceClient = normalizeRecordRow(
          "client",
          source.path,
          Object.assign({}, sourceFrontmatter, { id: source.id || "" })
        );
      }
      if (type === "contact" && sourceIsClient && sourceClient && !effective.company) {
        effective.company = sourceClient.link;
      }
      const sourceIsContact =
        sourceReady && source.state === "found" && source.type === "contact";
      /** @type {Record<string, any> | null} */
      let sourceContact = null;
      if (sourceIsContact && source && source.path) {
        sourceContact = normalizeRecordRow(
          "contact",
          source.path,
          Object.assign({}, source.frontmatter || {}, { id: source.id || "" })
        );
      }
      const sourceIsProject =
        sourceReady && source.state === "found" && source.type === "project";
      /** @type {Record<string, any> | null} */
      let sourceProject = null;
      if (sourceIsProject && source && source.path) {
        sourceProject = normalizeRecordRow(
          "project",
          source.path,
          Object.assign({}, source.frontmatter || {}, { id: source.id || "" })
        );
      }
      /** @type {Array<Record<string, any>> | null} */
      let relatedRows = null;
      if (
        (type === "project" || type === "client") &&
        sourceIsClient &&
        sourceClient
      ) {
        const related = await relatedContactsForClient(sourceClient);
        relatedRows = related.rows;
        // Unresolvable, ambiguous, duplicated, or wrong-type primary contacts
        // are integrity failures, never silently zero related contacts.
        for (const relatedError of related.errors) {
          validation.errors.push(
            /** @type {any} */ ({
              field: "contacts",
              code: relatedError.code,
              message: relatedError.message || "A client primary contact could not be resolved.",
            })
          );
        }
      }
      if (type === "project" && sourceIsClient && sourceClient) {
        const suppliedContacts = Array.isArray(effective.contacts)
          ? effective.contacts.map(String)
          : null;
        const selected = await selectClientContacts(
          suppliedContacts,
          relatedRows || [],
          source.path
        );
        validation.errors.push(.../** @type {any} */ (selected.errors));
        effective.contacts = selected.contacts;
        if (!effective.client) effective.client = sourceClient.link;
        else {
          const suppliedClient = await resolveClientLink(effective.client);
          if (suppliedClient.state === "found" && suppliedClient.id !== sourceClient.id) {
            validation.errors.push({
              field: "client",
              message: "The selected client does not match the client page this project was created from.",
            });
          }
        }
        if (!effective.area) {
          const clientsArea = await findClientsArea();
          if (clientsArea.state !== "found" || !clientsArea.link) {
            validation.errors.push({
              field: "area",
              message: "The Clients area is required for a client project.",
            });
          } else {
            effective.area = clientsArea.link;
          }
        }
      }
      // A project's primary area must resolve to a real area record; store the
      // canonical link so the relationship always points at the record.
      /** @type {string | null} */
      let resolvedArea = null;
      /** @type {Record<string, any> | null} */
      let areaRow = null;
      if (type === "project" && validation.errors.length === 0) {
        const areaCheck = await resolveAreaLink(effective.area);
        if (areaCheck.state !== "found" || !areaCheck.link) {
          validation.errors.push({
            field: "area",
            message:
              areaCheck.state === "conflict"
                ? "The selected area identity is duplicated."
                : areaCheck.state === "ambiguous"
                  ? "The selected area link is ambiguous."
                  : "The selected area was not found.",
          });
        } else {
          resolvedArea = areaCheck.link;
          areaRow = areaCheck.row || null;
        }
      }
      // Client projects belong to the Clients area (CONTEXT/C6), and a
      // supplied client must resolve to a real, working, initialized client
      // record: 06 reserved the null slot only, never an unresolved non-null
      // relationship. A source-client default was already resolved above.
      if (type === "project" && effective.client) {
        const clientCheck = await resolveClientLink(effective.client);
        if (clientCheck.state === "found" && clientCheck.link) {
          effective.client = clientCheck.link;
          if (areaRow && areaRow.area_key !== CLIENTS_AREA_KEY) {
            validation.errors.push({
              field: "client",
              message: "Client projects belong to the Clients area.",
            });
          }
        } else {
          validation.errors.push({
            field: "client",
            message:
              clientCheck.state === "conflict"
                ? "The selected client identity is duplicated."
                : clientCheck.state === "ambiguous"
                  ? "The selected client link is ambiguous."
                  : clientCheck.state === "archived"
                    ? "Archived clients cannot be selected for new relationships."
                    : clientCheck.state === "uninitialized"
                      ? "The selected client record is not initialized."
                      : clientCheck.state === "invalid"
                        ? "The selected client link is not a client record."
                        : "The selected client was not found.",
          });
        }
      }
      // Contact company must resolve to a real, working client (C2).
      if (type === "contact" && effective.company) {
        const companyCheck = await resolveClientLink(effective.company);
        if (companyCheck.state === "found" && companyCheck.link) {
          effective.company = companyCheck.link;
        } else {
          validation.errors.push({
            field: "company",
            message:
              companyCheck.state === "conflict"
                ? "The selected company identity is duplicated."
                : companyCheck.state === "ambiguous"
                  ? "The selected company link is ambiguous."
                  : companyCheck.state === "archived"
                    ? "Archived clients cannot be selected for new relationships."
                    : companyCheck.state === "uninitialized"
                      ? "The selected company record is not initialized."
                      : companyCheck.state === "invalid"
                        ? "The selected company link is not a client record."
                        : "The selected company was not found.",
          });
        }
      }
      // Client primary contacts must resolve to real contact records; the
      // canonical links are stored so display resolves by identity (C2).
      if (type === "client" && Array.isArray(effective.primary_contacts) && effective.primary_contacts.length > 0) {
        const resolvedContacts = await resolveContactLinks(
          effective.primary_contacts,
          "",
          "primary_contacts"
        );
        validation.errors.push(.../** @type {any} */ (resolvedContacts.errors));
        effective.primary_contacts = resolvedContacts.rows.map((row) => row.link);
      }
      // Explicit project contacts from a client-page route follow the same
      // related-people rule; without a client source they only need to resolve.
      if (type === "project" && Array.isArray(effective.contacts) && effective.contacts.length > 0 && !sourceIsClient) {
        const resolvedContacts = await resolveContactLinks(effective.contacts, "");
        validation.errors.push(.../** @type {any} */ (resolvedContacts.errors));
        effective.contacts = resolvedContacts.rows.map((row) => row.link);
      }
      // Meeting relationships (C2/C6). The event's participants follow the same
      // zero/one/many company-contact rule whenever the meeting has a company,
      // whether that company comes from the page the meeting was created on, its
      // project, or its own client link. A contact-page source keeps that person
      // alongside any chosen others, and the single optional project is compared
      // by resolved identity rather than by link spelling.
      if (type === "meeting") {
        const participantSource = source && source.path ? source.path : provenance.sourcePath || "";
        // Source defaults are applied before the participants are read, so the
        // source person and the source company take part in one rule.
        if (sourceIsClient && sourceClient && source) {
          if (!effective.client) effective.client = sourceClient.link;
          else {
            const suppliedClient = await resolveClientLink(effective.client);
            if (suppliedClient.state === "found" && suppliedClient.id !== sourceClient.id) {
              validation.errors.push({
                field: "client",
                message:
                  "The selected client does not match the client page this meeting was created from.",
              });
            }
          }
        }
        if (sourceIsProject && sourceProject) {
          if (!Array.isArray(effective.projects) || effective.projects.length === 0) {
            effective.projects = [sourceProject.link];
          }
        }
        if (sourceIsContact && sourceContact && sourceContact.company && !effective.client) {
          const company = await resolveClientLink(sourceContact.company);
          if (company.state === "found" && company.link) effective.client = company.link;
        }
        // A contact-page source keeps that person alongside any chosen others.
        const suppliedParticipants = Array.isArray(effective.participants)
          ? effective.participants.map(String)
          : [];
        let participants = suppliedParticipants.slice();
        if (sourceIsContact && sourceContact) {
          const sourceLink = normalizeLink(sourceContact.link);
          if (!participants.some((link) => normalizeLink(link) === sourceLink)) {
            participants = [sourceContact.link].concat(participants);
          }
        }
        const suppliedProjects = Array.isArray(effective.projects)
          ? effective.projects.slice()
          : [];
        /** @type {Record<string, any> | null} */
        let resolvedProjectRow = null;
        if (suppliedProjects.length === 1) {
          const projectCheck = await resolveProjectLink(suppliedProjects[0]);
          if (projectCheck.state === "found" && projectCheck.link) {
            effective.projects = [projectCheck.link];
            resolvedProjectRow = projectCheck.row || null;
          } else {
            validation.errors.push({
              field: "projects",
              message:
                projectCheck.state === "conflict"
                  ? "The selected project identity is duplicated."
                  : projectCheck.state === "ambiguous"
                    ? "The selected project link is ambiguous."
                    : projectCheck.state === "archived"
                      ? "Archived projects cannot be selected for new meetings."
                      : projectCheck.state === "uninitialized"
                        ? "The selected project record is not initialized."
                        : projectCheck.state === "invalid"
                          ? "The selected project link is not a project record."
                          : "The selected project was not found.",
            });
            effective.projects = [];
          }
        } else {
          effective.projects = [];
        }
        /** @type {Record<string, any> | null} */
        let resolvedClientRow = null;
        if (effective.client) {
          const clientCheck = await resolveClientLink(effective.client);
          if (clientCheck.state === "found" && clientCheck.link) {
            effective.client = clientCheck.link;
            resolvedClientRow = clientCheck.row || null;
          } else {
            validation.errors.push({
              field: "client",
              message:
                clientCheck.state === "conflict"
                  ? "The selected client identity is duplicated."
                  : clientCheck.state === "ambiguous"
                    ? "The selected client link is ambiguous."
                    : clientCheck.state === "archived"
                      ? "Archived clients cannot be selected for new meetings."
                      : clientCheck.state === "uninitialized"
                        ? "The selected client record is not initialized."
                        : clientCheck.state === "invalid"
                          ? "The selected client link is not a client record."
                          : "The selected client was not found.",
            });
            effective.client = null;
          }
        } else {
          effective.client = null;
        }
        // Project and client agreement is decided by resolved identity.
        /** @type {Record<string, any> | null} */
        let projectClientRow = null;
        if (resolvedProjectRow) {
          const projectClient = resolvedProjectRow.client
            ? await resolveClientLink(resolvedProjectRow.client)
            : { state: "missing" };
          projectClientRow =
            projectClient.state === "found" && projectClient.row ? projectClient.row : null;
          if (resolvedClientRow && projectClientRow && projectClientRow.id !== resolvedClientRow.id) {
            validation.errors.push({
              field: "client",
              message: "The selected client does not match the project's client.",
            });
          }
        }
        // The company people rule, wherever the company came from.
        const companyRow = resolvedClientRow || projectClientRow;
        if (companyRow) {
          const related = await relatedContactsForClient(companyRow);
          for (const relatedError of related.errors) {
            if (!String(relatedError.code || "").endsWith("primary-contact")) continue;
            validation.errors.push(
              /** @type {any} */ ({
                field: "participants",
                code: relatedError.code,
                message:
                  relatedError.message || "A client primary contact could not be resolved.",
              })
            );
          }
          const selected = await selectClientContacts(
            participants,
            related.rows,
            participantSource
          );
          validation.errors.push(.../** @type {any} */ (selected.errors));
          effective.participants = selected.contacts;
        } else if (participants.length > 0) {
          const resolved = await resolveContactLinks(participants, participantSource);
          validation.errors.push(.../** @type {any} */ (resolved.errors));
          effective.participants = resolved.rows.map((row) => row.link);
        } else {
          effective.participants = [];
        }
      }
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
      return deps.serializer.run("capture:" + intendedPath, async () => {
        if (!(effective && effective.distinct) && (await deps.vault.exists(intendedPath))) {
          const error = {
            code: type + "-title-conflict",
            existingPath: intendedPath,
            message: "A " + type + " with this title already exists.",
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
        /** @type {Record<string, any>} */
        let plan;
        try {
          plan = await planWithAreaKeyLock(
            operationId,
            type,
            effective,
            provenance,
            recordId,
            intendedPath,
            resolvedArea,
            requestedFields
          );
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
   * Allocate the plan and persist its pending journal entry. Area key
   * allocation is serialized across area captures and scans pending plans as
   * well as existing records, so two concurrent areas cannot reserve the same
   * key through different target paths.
   * @param {string} operationId
   * @param {"project" | "area" | "client" | "contact" | "meeting"} type
   * @param {Record<string, any>} fields
   * @param {Record<string, any>} context
   * @param {string} recordId
   * @param {string} intendedPath
   * @param {string | null} [resolvedArea]
   * @param {Record<string, any>} [requestedFields] caller's original request
   */
  async function planWithAreaKeyLock(
    operationId,
    type,
    fields,
    context,
    recordId,
    intendedPath,
    resolvedArea,
    requestedFields
  ) {
    const kind = kindFor(type);
    const allocate = async () => {
      const plan = await buildPlan(
        type,
        fields,
        context,
        recordId,
        intendedPath,
        resolvedArea,
        requestedFields || fields
      );
      await env.journalRecord(operationId, kind, "pending", {
        input: plan,
        recordId,
        createdPath: null,
        targetPath: plan.intendedPath,
      });
      return plan;
    };
    if (type === "area") return deps.serializer.run("area-key", allocate);
    return allocate();
  }

  /**
   * @param {{ operationId: string, recordId: string, plan: Record<string, any> }} input
   */
  async function perform(input) {
    const { operationId, recordId } = input;
    let plan = input.plan || {};
    const type = /** @type {"project" | "area" | "client" | "contact" | "meeting"} */ (plan.type);
    const kind = kindFor(type);
    const planCheck = validateCapturePlan(plan, type);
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
      return result(STATE.INITIALIZATION_INCOMPLETE, { operationId, recordId, input: plan, error });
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

    // 2. Ensure the record's derived task view exists before the trusted
    //    template renders its embed, then dispatch the QuickAdd Template
    //    choice with the planned filename and identity.
    const adapter = deps.plugins.quickadd;
    const choice = env.captureChoices ? env.captureChoices[type] : null;
    if (!adapter || typeof adapter.createFromTemplate !== "function" || !choice) {
      const error = {
        code: "quickadd-unavailable",
        message: "The QuickAdd template route is unavailable.",
      };
      await env.journalRecord(operationId, kind, STATE.DEPENDENCY_UNAVAILABLE, {
        error,
        targetPath: plan.intendedPath,
      });
      return result(STATE.DEPENDENCY_UNAVAILABLE, { operationId, recordId, input: plan, error });
    }
    try {
      await env.ensureRecordView(recordId);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      await env.journalRecord(operationId, kind, STATE.DEPENDENCY_UNAVAILABLE, {
        error: { code: "record-view-write-failed", message },
        targetPath: plan.intendedPath,
      });
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        recordId,
        input: plan,
        error: { code: "record-view-write-failed", message },
      });
    }
    try {
      await env.journalRecord(operationId, kind, "pending", { createdPath: plan.intendedPath });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      return result(STATE.DEPENDENCY_UNAVAILABLE, {
        operationId,
        recordId,
        input: plan,
        error: { code: "journal-write-failed", message },
      });
    }
    try {
      await adapter.createFromTemplate(choice, {
        filename: plan.intendedPath.slice(plan.intendedPath.lastIndexOf("/") + 1).replace(/\.md$/i, ""),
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
      return result(STATE.DEPENDENCY_UNAVAILABLE, { operationId, recordId, input: plan, error: failure });
    }

    // 3. Await the file-specific initialization condition. A meeting must
    //    already carry its own generated task view, and an Area must already
    //    carry the shared Resources panel its template renders; a template
    //    regression fails here instead of shipping an incomplete record.
    const ready = await env.waitForInitialized(plan.intendedPath, creationExpect(type, recordId));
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
      type,
      title: plan.title,
      initialized: true,
    });
    await env.journalRecord(operationId, kind, STATE.SUCCESS, {
      result: success,
      targetPath: plan.intendedPath,
    });
    await env.refreshTaskViews().catch(() => undefined);
    if (typeof env.migrateRecordPage === "function") {
      await env.migrateRecordPage(plan.intendedPath).catch(() => undefined);
    }
    env.emit({ type: "record-created", recordType: type, recordId, path: plan.intendedPath });
    return success;
  }

  /**
   * @param {import("./journal.js").JournalOperation} prior
   * @param {{ type: "project" | "area" | "client" | "contact" | "meeting", fields: Record<string, any>, context: Record<string, any> }} request
   */
  async function resume(prior, request) {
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
    if (planInputChanged(prior.input || {}, request.fields || {}, request.type)) {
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
    if (plan.intendedPath) {
      return deps.serializer.run("capture:" + plan.intendedPath, () =>
        resumeLocked(prior, request, plan)
      );
    }
    return resumeLocked(prior, request, plan);
  }

  /**
   * @param {import("./journal.js").JournalOperation} prior
   * @param {{ type: "project" | "area" | "client" | "contact" | "meeting" }} request
   * @param {Record<string, any>} plan
   */
  async function resumeLocked(prior, request, plan) {
    const type = /** @type {"project" | "area" | "client" | "contact" | "meeting"} */ (plan.type || request.type);
    const kind = kindFor(type);
    const recordId = prior.recordId || "";
    const planCheck = validateCapturePlan(plan, type);
    if (!planCheck.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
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

    // Always resolve identity uniqueness first: a duplicate UUID is a conflict
    // even when the originally recorded path still exists.
    /** @type {string | null} */
    let path = null;
    if (recordId) {
      const located = await findRecordById(recordId, type);
      if (located.state === "conflict") {
        return result(STATE.CONFLICT, {
          operationId: prior.operationId,
          recordId,
          error: {
            code: "duplicate-record-identity",
            message: "More than one record carries the allocated id " + recordId,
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

    if (!path) {
      // Dispatch evidence, not journal state, decides safe redispatch: an
      // operation that failed before the dispatch attempt (daily dependency,
      // record-view write, journal failure) never created a file and may
      // re-run; once a dispatch was journaled, a vanished target is a repair
      // case. This matches the accepted note/fragment retry rule.
      if (prior.createdPath == null) {
        return perform({ operationId: prior.operationId, recordId, plan });
      }
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        input: plan,
        error: {
          code: "original-target-missing",
          message: "The incomplete record is no longer present; no replacement was created.",
        },
      });
    }

    // A planned target taken by a different record is a conflict, never a
    // silent replacement.
    const locatedTarget = await deps.vault.getFrontmatter(path);
    if (recordId && locatedTarget && locatedTarget.id && String(locatedTarget.id) !== recordId) {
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
    const ready = await env.waitForInitialized(path, creationExpect(type, recordId));
    if (!ready.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path,
        input: plan,
        error: {
          code: "still-incomplete",
          message: "Record is still not initialized: " + ready.reason,
        },
      });
    }
    const success = result(STATE.SUCCESS, {
      operationId: prior.operationId,
      recordId,
      path,
      type,
      title: plan.title,
      initialized: true,
      recovered: true,
    });
    await env.journalRecord(prior.operationId, kind, STATE.SUCCESS, {
      result: success,
      targetPath: path,
    });
    await env.refreshTaskViews().catch(() => undefined);
    if (typeof env.migrateRecordPage === "function") {
      await env.migrateRecordPage(path).catch(() => undefined);
    }
    env.emit({ type: "record-created", recordType: type, recordId, path, recovered: true });
    return success;
  }

  /**
   * Metadata for the trusted template that QuickAdd renders. Reads the pending
   * plan keyed by the exact target path and merges the entity-specific fields
   * into the common creation metadata.
   * @param {string} path
   * @param {string} kind
   */
  async function getCaptureMetadata(path, kind) {
    if (
      kind !== "project" &&
      kind !== "area" &&
      kind !== "client" &&
      kind !== "contact" &&
      kind !== "meeting"
    ) {
      return null;
    }
    const expectedKind = kindFor(kind);
    const operation = await deps.journal.findOperationByPath(path);
    if (!operation || operation.kind !== expectedKind || !operation.recordId) return null;
    const plan = operation.input || {};
    if (plan.type !== kind) return null;
    const fields = buildMetadata({
      id: String(operation.recordId),
      type: kind,
      title: String(plan.title || ""),
      day: String(plan.created_day || ""),
      timestamp: String(plan.dateCreated || ""),
      timeZone: String(plan.created_timezone || ""),
      dailyPath: plan.dailyPath ? String(plan.dailyPath) : null,
      origin: plan.sourcePath ? String(plan.sourcePath) : null,
    });
    if (kind === "project") {
      fields.area = plan.area ? String(plan.area) : null;
      fields.client = plan.client == null ? null : String(plan.client);
      fields.contacts = Array.isArray(plan.contacts) ? plan.contacts.map(String) : [];
      fields.outcome = plan.outcome == null ? "" : String(plan.outcome);
      fields.completion_criteria =
        plan.completion_criteria == null ? "" : String(plan.completion_criteria);
      fields.status = String(plan.status || PROJECT_DEFAULT_STATUS);
    } else if (kind === "area") {
      fields.area_key = String(plan.area_key || "");
    } else if (kind === "client") {
      fields.website = plan.website == null ? "" : String(plan.website);
      fields.primary_contacts = Array.isArray(plan.primary_contacts)
        ? plan.primary_contacts.map(String)
        : [];
    } else if (kind === "meeting") {
      fields.starts_at = plan.starts_at == null ? "" : String(plan.starts_at);
      fields.participants = Array.isArray(plan.participants)
        ? plan.participants.map(String)
        : [];
      fields.projects = Array.isArray(plan.projects) ? plan.projects.map(String) : [];
      fields.client = plan.client == null ? null : String(plan.client);
    } else {
      fields.company = plan.company == null ? null : String(plan.company);
      fields.role = plan.role == null ? "" : String(plan.role);
      fields.email = plan.email == null ? "" : String(plan.email);
      fields.phone = plan.phone == null ? "" : String(plan.phone);
    }
    fields.cssclasses = ["demo-record"];
    return { recordId: operation.recordId, plan, fields };
  }

  /**
   * Working and archived entity records with identity and readiness
   * integrity. Archived paths are marked, never dropped: relationship
   * resolution still needs them.
   * @param {"project" | "area" | "client" | "contact" | "meeting"} type
   */
  async function loadRecordRows(type) {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    const identity = await env.identityMap();
    const files = await deps.vault.listMarkdownFiles();
    /** @type {Set<string>} */
    const checked = new Set();
    for (const path of files) {
      if (path.startsWith("System/") || path.startsWith(".scratch/") || path.startsWith(".obsidian/")) {
        continue;
      }
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== type) continue;
      if (!frontmatter.id) {
        errors.push({
          code: "missing-id",
          path,
          message: type + " record has no id.",
        });
        continue;
      }
      const id = String(frontmatter.id);
      if (checked.has(id)) continue;
      checked.add(id);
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
      const readiness = await env.inspectInitialized(path, { kind: type, id });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: type + " record is not initialized: " + readiness.reason,
        });
        continue;
      }
      const row = normalizeRecordRow(type, path, frontmatter);
      // Meeting day membership is the device-local calendar day of the stored
      // instant (C5), resolved through the shared injected clock.
      if (type === "meeting") row.startsDay = env.asDay(frontmatter.starts_at);
      rows.push(row);
    }
    rows.sort(
      (a, b) =>
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id).localeCompare(String(b.id))
    );
    return { rows, errors };
  }

  /**
   * Real entity choices for capture prefills and dashboard filters. Working
   * directories exclude archived paths (C2), and archived records are never
   * offered for new relationships. A client-page source also returns its
   * related contacts and restricts project choices to that client (C6) unless
   * the caller asks for unscoped options, which independent associations use.
   * @param {{ sourcePath?: string | null, unscoped?: boolean } | null} [options]
   */
  async function contextOptions(options = {}) {
    const areas = await loadRecordRows("area");
    const projects = await loadRecordRows("project");
    const clients = await loadRecordRows("client");
    const contacts = await loadRecordRows("contact");
    const workingAreas = areas.rows.filter((row) => !row.archived);
    const workingProjects = projects.rows.filter((row) => !row.archived);
    const workingClients = clients.rows.filter((row) => !row.archived);
    const workingContacts = contacts.rows.filter((row) => !row.archived);
    /** @type {Record<string, any> | null} */
    let source = null;
    /** @type {Record<string, any> | null} */
    let area = null;
    /** @type {Record<string, any> | null} */
    let project = null;
    /** @type {Record<string, any> | null} */
    let client = null;
    /** @type {Record<string, any> | null} */
    let contact = null;
    /** @type {Array<Record<string, any>> | null} */
    let relatedContacts = null;
    /** @type {Array<Record<string, any>>} */
    let relatedContactsErrors = [];
    let candidateProjects = workingProjects;
    const sourcePath = options.sourcePath ? String(options.sourcePath) : null;
    if (sourcePath) {
      const frontmatter = await deps.vault.getFrontmatter(sourcePath);
      if (frontmatter && frontmatter.id) {
        const type = String(frontmatter.type || "");
        if (type === "project") {
          project = workingProjects.find((row) => row.id === String(frontmatter.id)) || null;
          if (!project) {
            project = projects.rows.find((row) => row.id === String(frontmatter.id)) || null;
          }
          if (project && project.area) {
            area =
              areas.rows.find((row) => normalizeLink(row.link) === normalizeLink(project.area)) ||
              null;
          }
        } else if (type === "area") {
          area = workingAreas.find((row) => row.id === String(frontmatter.id)) || null;
        } else if (type === "client") {
          client =
            workingClients.find((row) => row.id === String(frontmatter.id)) ||
            clients.rows.find((row) => row.id === String(frontmatter.id)) ||
            null;
          if (client) {
            const related = await relatedContactsForClient(client);
            relatedContacts = related.rows;
            // Only this client's primary-contact resolution failures are
            // specific to the related set; contact-record integrity errors are
            // already surfaced through the working contact list.
            relatedContactsErrors = related.errors.filter((error) =>
              String(error.code || "").endsWith("primary-contact")
            );
            candidateProjects = [];
            for (const candidate of workingProjects) {
              if (!candidate.client) continue;
              const located =
                typeof env.resolveLink === "function"
                  ? await env.resolveLink(candidate.client, candidate.path)
                  : { state: "missing" };
              if (located.state !== "found" || !located.path) continue;
              const target = await deps.vault.getFrontmatter(located.path);
              if (
                target &&
                target.type === "client" &&
                String(target.id) === String(client.id)
              ) {
                candidateProjects.push(candidate);
              }
            }
          }
        } else if (type === "contact") {
          contact =
            workingContacts.find((row) => row.id === String(frontmatter.id)) ||
            contacts.rows.find((row) => row.id === String(frontmatter.id)) ||
            null;
          if (contact && contact.company) {
            const located =
              typeof env.resolveLink === "function"
                ? await env.resolveLink(contact.company, sourcePath)
                : { state: "missing" };
            if (located.state === "found" && located.path) {
              const target = await deps.vault.getFrontmatter(located.path);
              if (target && target.type === "client" && target.id) {
                client = normalizeRecordRow("client", located.path, target);
              }
            }
          }
        }
        // The source type comes from the actual source record, never inferred
        // from which related row happened to resolve: a contact with a company
        // is still a contact source with the company as a related default.
        const sourceType = String(frontmatter.type || "");
        if (ENTITY_TYPES.includes(sourceType)) {
          source = {
            id: String(frontmatter.id),
            type: sourceType,
            path: sourcePath,
          };
        }
      }
    }
    return result(STATE.SUCCESS, {
      source,
      area,
      project,
      client,
      contact,
      relatedContacts,
      relatedContactsErrors,
      areas: workingAreas,
      // Independent associations (resources) must not inherit the task/project
      // ownership restriction: an unscoped caller still gets the source
      // defaults above, but the full working project list here.
      projects: options.unscoped ? workingProjects : candidateProjects,
      clients: workingClients,
      contacts: workingContacts,
      integrity: {
        errors: areas.errors
          .concat(projects.errors)
          .concat(clients.errors)
          .concat(contacts.errors)
          .concat(relatedContactsErrors),
      },
    });
  }

  /**
   * Tabs for each entity record type: projects show Tasks/Notes, clients
   * organise company work as Projects/Tasks/Notes, both carry the ticket-10
   * Resources panel and the ticket-08 Meetings panel, contacts show
   * Tasks/Meetings, and a meeting page shows its linked follow-up TaskNotes.
   * Every area gets the shared Overview/Projects/Tasks/Resources layout (11),
   * which supersedes its ticket-10 Resources panel; the tab ids stay in sync
   * with the pure area module through the record query.
   * @param {string} type
   */
  function tabsForRecord(type) {
    if (type === "client") return ["projects", "tasks", "notes", "resources", "meetings"];
    if (type === "project") return ["tasks", "notes", "resources", "meetings"];
    if (type === "contact") return ["tasks", "meetings"];
    if (type === "area") return ["overview", "projects", "tasks", "resources"];
    return ["tasks"];
  }

  /**
   * Task membership for one entity record (C6): project tasks by resolved
   * project identity, area tasks by effective classification (standalone or
   * project-derived, including a standalone client's implied Clients area),
   * client tasks combine inherited project work and standalone client work,
   * and a contact page lists the tasks that include that person.
   * @param {Record<string, any>} record
   * @param {Record<string, any>} row
   */
  function matchesRecordTask(record, row) {
    if (record.type === "project") return row.projectId === record.id;
    if (record.type === "area") return row.effectiveAreaId === record.id;
    if (record.type === "client") {
      // Effective classification is authoritative: an unresolved declared
      // project never leaks its stray client field into a client task list.
      return row.effectiveClientId === record.id;
    }
    if (record.type === "contact") {
      return Array.isArray(row.contactIds) && row.contactIds.includes(record.id);
    }
    if (record.type === "meeting") {
      return row.meetingId === record.id;
    }
    return false;
  }

  /**
   * A single entity record for a containing page. Archived records still
   * resolve their page; working listings are filtered elsewhere.
   * @param {string} containerPath
   */
  async function recordState(containerPath) {
    if (!containerPath || !(await deps.vault.exists(containerPath))) {
      return result(STATE.VALIDATION_ERROR, {
        error: { code: "missing-page", message: "Record page not found: " + String(containerPath) },
      });
    }
    const frontmatter = await deps.vault.getFrontmatter(containerPath);
    const type = frontmatter ? String(frontmatter.type || "") : "";
    if (!frontmatter || !ENTITY_TYPES.includes(type)) {
      return result(STATE.VALIDATION_ERROR, {
        error: {
          code: "unsupported-record",
          message: "Not an entity record: " + String(containerPath),
        },
      });
    }
    const id = String(frontmatter.id || "");
    const readiness = await env.inspectInitialized(containerPath, readExpect(type, id));
    if (!readiness.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        recordId: id,
        path: containerPath,
        error: {
          code: "record-not-initialized",
          message: "Record is not initialized: " + readiness.reason,
        },
      });
    }
    const row = normalizeRecordRow(
      /** @type {"project" | "area" | "client" | "contact" | "meeting"} */ (type),
      containerPath,
      frontmatter
    );
    return result(STATE.SUCCESS, {
      record: row,
      tabs: tabsForRecord(type),
    });
  }

  /**
   * Tasks belonging to one record through the single membership predicate
   * shared with the generated native views and the dashboard refresh.
   * @param {{ containerPath: string, includeTerminal?: boolean }} input
   */
  async function recordTasks(input) {
    const record = await recordState(input.containerPath);
    if (record.state !== STATE.SUCCESS) return record;
    const loaded = await env.loadTaskRows();
    const relevant = loaded.rows.filter((row) => {
      if (!input.includeTerminal && row.terminal) return false;
      return matchesRecordTask(record.record, row);
    });
    // Same documented ordering as every shared task view: earliest attention
    // date, then title and ID. Native Bases sort identically, so rendered card
    // order and query order compare exactly (contract C5).
    const day = deps.clock.day();
    const rows = relevant
      .map((row) => decorateGlobalRow(row, day, "all"))
      .sort(compareRows);
    return result(STATE.SUCCESS, {
      view: "record-tasks",
      record: record.record,
      rows,
      integrity: { errors: loaded.errors },
    });
  }

  /**
   * Projects belonging to one client (client Projects tab) or one area (the
   * shared area Projects tab). A declared client link must resolve to this
   * client's identity, and an area project must resolve to this area's
   * identity; unresolved links are not silently listed as belonging. Area
   * rows come from the shared project read model so the area list carries the
   * same counts, attention flags, and archive-aware membership as the global
   * portfolio.
   * @param {{ containerPath: string }} input
   */
  async function recordProjects(input) {
    const record = await recordState(input.containerPath);
    if (record.state !== STATE.SUCCESS) return record;
    if (record.record.type !== "client" && record.record.type !== "area") {
      return result(STATE.VALIDATION_ERROR, {
        error: {
          code: "unsupported-record",
          message: "Only client and area records list projects.",
        },
      });
    }
    if (record.record.type === "area") {
      const projects = await projectRows({ day: deps.clock.day() });
      const rows = projects.rows.filter((row) => row.areaId === record.record.id);
      return result(STATE.SUCCESS, {
        view: "record-projects",
        record: record.record,
        rows,
        integrity: {
          errors: projects.integrity && Array.isArray(projects.integrity.errors)
            ? projects.integrity.errors
            : [],
        },
      });
    }
    const projects = await loadRecordRows("project");
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    for (const row of projects.rows) {
      if (!row.client) continue;
      const located =
        typeof env.resolveLink === "function"
          ? await env.resolveLink(row.client, row.path)
          : { state: "missing" };
      if (located.state !== "found" || !located.path) continue;
      const target = await deps.vault.getFrontmatter(located.path);
      if (target && target.type === "client" && String(target.id) === record.record.id) {
        rows.push(row);
      }
    }
    rows.sort(
      (a, b) =>
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id).localeCompare(String(b.id))
    );
    return result(STATE.SUCCESS, {
      view: "record-projects",
      record: record.record,
      rows,
      integrity: { errors: projects.errors },
    });
  }

  /**
   * People related to one client record (page summary and creation choices).
   * @param {{ containerPath: string }} input
   */
  async function recordContacts(input) {
    const record = await recordState(input.containerPath);
    if (record.state !== STATE.SUCCESS) return record;
    if (record.record.type !== "client") {
      return result(STATE.VALIDATION_ERROR, {
        error: {
          code: "unsupported-record",
          message: "Only client records list related contacts.",
        },
      });
    }
    const related = await relatedContactsForClient(record.record);
    return result(STATE.SUCCESS, {
      view: "record-contacts",
      record: record.record,
      rows: related.rows,
      integrity: { errors: related.errors },
    });
  }

  /**
   * Note and journal records explicitly associated with a record or created
   * from its page (origin). Identity is checked across all user records before
   * membership or readiness (C2).
   * @param {{ containerPath: string }} input
   */
  async function recordNotes(input) {
    const record = await recordState(input.containerPath);
    if (record.state !== STATE.SUCCESS) return record;
    const relationshipField =
      record.record.type === "project"
        ? "projects"
        : record.record.type === "area"
          ? "areas"
          : record.record.type === "client"
            ? "clients"
            : "contacts";
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<{ id: string, path: string, type: string, title: unknown, dateCreated: string, relationship: string }>} */
    const rows = [];
    const identity = await env.identityMap();
    const files = await deps.vault.listMarkdownFiles();
    /** @type {Map<string, string | null>} */
    const linkCache = new Map();
    /** @param {string} link */
    async function resolveLinkId(link) {
      if (linkCache.has(link)) return linkCache.get(link);
      const located =
        typeof env.resolveLink === "function"
          ? await env.resolveLink(link, input.containerPath)
          : { state: "missing" };
      let id = null;
      const locatedPath = /** @type {any} */ (located).path;
      if (located.state === "found" && locatedPath) {
        const frontmatter = await deps.vault.getFrontmatter(String(locatedPath));
        if (frontmatter && frontmatter.id) id = String(frontmatter.id);
      }
      linkCache.set(link, id);
      return id;
    }
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter) continue;
      const type = String(frontmatter.type || "");
      if (type !== "note" && type !== "journal") continue;
      if (!frontmatter.id) {
        errors.push({ code: "missing-id", path, message: "Record has no id." });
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
      /** @type {string | null} */
      let relationship = null;
      for (const link of normalizeLinkList(frontmatter[relationshipField])) {
        if ((await resolveLinkId(link)) === record.record.id) {
          relationship = "association";
          break;
        }
      }
      if (!relationship && frontmatter.origin) {
        const originLink = normalizeLink(frontmatter.origin);
        if (originLink && (await resolveLinkId(originLink)) === record.record.id) {
          relationship = "origin";
        }
      }
      if (!relationship) continue;
      const readiness = await env.inspectInitialized(path, { kind: type, id });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Record is not initialized: " + readiness.reason,
        });
        continue;
      }
      rows.push({
        id,
        path,
        type,
        title: frontmatter.title || null,
        dateCreated: String(frontmatter.dateCreated || ""),
        relationship,
      });
    }
    rows.sort(
      (a, b) =>
        String(a.dateCreated).localeCompare(String(b.dateCreated)) ||
        String(a.path).localeCompare(String(b.path))
    );
    return result(STATE.SUCCESS, {
      view: "record-notes",
      record: record.record,
      rows,
      integrity: { errors },
    });
  }

  /**
   * Unfinished tasks whose declared project link points at this project but
   * did not resolve to a countable row. Used only by the closure guard so a
   * malformed or uninitialized child can never be missed; closure fails
   * closed.
   * @param {{ id: string, path: string, title: unknown }} project
   * @param {Set<string>} countedIds task ids already counted as open children
   */
  async function declaredUnresolvedChildren(project, countedIds) {
    const projectPath = withoutExtension(project.path);
    const projectBase = projectPath.slice(projectPath.lastIndexOf("/") + 1);
    const projectTitle = project.title ? String(project.title) : null;
    /** @type {Array<Record<string, unknown>>} */
    const unresolved = [];
    const files = await deps.vault.listFiles(env.paths.taskFolder);
    for (const path of files) {
      if (!path.endsWith(".md")) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "task") continue;
      if (schemas.isTerminalStatus(String(frontmatter.status || ""))) continue;
      const id = frontmatter.id ? String(frontmatter.id) : null;
      if (id && countedIds.has(id)) continue;
      const declared = normalizeLinkList(frontmatter.projects);
      if (declared.length === 0) continue;
      let pointsHere = false;
      for (const link of declared) {
        const normalized = normalizeLink(link);
        const relative = resolveRelativeLinkTarget(link, path);
        if (
          normalized === projectPath ||
          normalized === projectBase ||
          relative === projectPath ||
          relative === projectBase ||
          (projectTitle && normalized === projectTitle) ||
          (projectTitle && relative === projectTitle)
        ) {
          pointsHere = true;
          break;
        }
        // A link that resolves through the vault to this project's identity
        // points here even when its text is written differently.
        const located =
          typeof env.resolveLink === "function"
            ? await env.resolveLink(link, path)
            : { state: "missing" };
        if (located.state === "found" && located.path) {
          const locatedFrontmatter = await deps.vault.getFrontmatter(located.path);
          if (locatedFrontmatter && String(locatedFrontmatter.id || "") === project.id) {
            pointsHere = true;
            break;
          }
        }
      }
      if (!pointsHere) continue;
      unresolved.push({
        id,
        path,
        title: frontmatter.title || null,
        status: frontmatter.status || null,
        reason: "declared-project-link-not-resolved",
      });
    }
    return unresolved;
  }

  /**
   * Guarded project status change (contract C6). Completion and cancellation
   * re-read the project's unfinished tasks immediately before committing; any
   * unresolved child blocks the change and returns its identity. Nothing is
   * moved or renamed, and reopening a closed project is a direct status change.
   * @param {{ operationId?: string, projectId: string, status: string }} input
   */
  async function changeProject(input) {
    const operationId = input.operationId || uuid();
    if (!input.projectId) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        errors: [{ field: "projectId", message: "A project ID is required." }],
      });
    }
    if (!isProjectStatus(input.status)) {
      return result(STATE.VALIDATION_ERROR, {
        operationId,
        errors: [{ field: "status", message: "Unknown project status: " + String(input.status) }],
      });
    }
    return deps.serializer.run("project:" + input.projectId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      if (prior) {
        const sameRequest =
          prior.kind === "change-project" &&
          prior.input &&
          String(prior.input.projectId || "") === String(input.projectId) &&
          String(prior.input.status || "") === String(input.status);
        if (!sameRequest) {
          return result(STATE.CONFLICT, {
            operationId,
            error: {
              code: "operation-input-changed",
              message:
                "This operation already has a captured request; start a new operation for a different project or status.",
            },
          });
        }
      }
      const located = await findRecordById(input.projectId, "project");
      if (located.state === "missing" || located.state === "wrong-type") {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: [{ field: "projectId", message: "No project record has id " + input.projectId }],
        });
      }
      if (located.state === "conflict") {
        return result(STATE.CONFLICT, {
          operationId,
          recordId: input.projectId,
          duplicates: located.paths || [],
          error: {
            code: "duplicate-project-identity",
            message: "More than one record carries the id " + input.projectId,
          },
        });
      }
      const path = /** @type {string} */ (located.path);
      const readiness = await env.inspectInitialized(path, { kind: "project", id: input.projectId });
      if (!readiness.ok) {
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          recordId: input.projectId,
          path,
          error: {
            code: "record-not-initialized",
            message: "Project record is not initialized: " + readiness.reason,
          },
        });
      }
      const before = await deps.vault.getFrontmatter(path);
      if (!before) {
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          recordId: input.projectId,
          errors: [{ field: "projectId", message: "Project file is missing: " + path }],
        });
      }

      // A successful replay short-circuits only after the current identity,
      // readiness, and path are re-validated: it returns the recorded result
      // and never re-applies the status. A later explicit operation (for
      // example a reopen) owns the project's newer state.
      if (prior && prior.state === STATE.SUCCESS) {
        const recorded = /** @type {Record<string, any>} */ (prior.result || {});
        const recordedProject = recorded.project
          ? Object.assign({}, recorded.project, { path })
          : normalizeRecordRow("project", path, before);
        return result(STATE.SUCCESS, Object.assign({}, recorded, {
          operationId,
          recordId: input.projectId,
          path,
          project: recordedProject,
        }));
      }

      // A mutation was already attempted for this operation: confirm through
      // the current cache, but never re-apply the status (later work may own
      // it). The durable write_attempted_at evidence, not a stale cache read,
      // is what distinguishes an attempted write from "not persisted".
      if (prior && prior.input && prior.input.write_attempted_at) {
        const observed = String(before.status || "");
        if (observed === input.status) {
          const recovered = result(STATE.SUCCESS, {
            operationId,
            recordId: input.projectId,
            path,
            project: normalizeRecordRow("project", path, before),
            writeAttemptedAt: String(prior.input.write_attempted_at),
            confirmedBy: "cache-after-replay",
          });
          const journalFailure = await persistSuccess(recovered);
          if (journalFailure) {
            return result(STATE.DEPENDENCY_UNAVAILABLE, {
              operationId,
              recordId: input.projectId,
              path,
              project: recovered.project,
              writeAttemptedAt: String(prior.input.write_attempted_at),
              error: journalFailure,
            });
          }
          await env.refreshTaskViews().catch(() => undefined);
          return recovered;
        }
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          recordId: input.projectId,
          path,
          project: normalizeRecordRow("project", path, before),
          error: {
            code: "project-change-unconfirmed",
            message:
              "This operation's status write was attempted but is not confirmed by the metadata cache, and a different status is currently present. No re-application was performed; resolve this operation explicitly.",
            writeAttemptedAt: String(prior.input.write_attempted_at),
            requestedStatus: input.status,
            observedStatus: observed || null,
          },
        });
      }

      if (String(before.status || "") === input.status) {
        const noop = result(STATE.SUCCESS, {
          operationId,
          recordId: input.projectId,
          path,
          project: normalizeRecordRow("project", path, before),
        });
        const journalFailure = await persistSuccess(noop);
        if (journalFailure) {
          return result(STATE.DEPENDENCY_UNAVAILABLE, {
            operationId,
            recordId: input.projectId,
            path,
            error: journalFailure,
          });
        }
        return noop;
      }

      /**
       * Re-read the project's unresolved children. Non-terminal tasks resolving
       * to this project and declared links that fail to resolve both count;
       * closure fails closed. Called before the pending journal write and again
       * immediately before the status commit (C6), so a child added or reopened
       * during persistence still blocks closure.
       * @returns {Promise<Array<Record<string, unknown>>>}
       */
      async function closureBlockers() {
        const loaded = await env.loadTaskRows();
        const openChildren = loaded.rows.filter(
          (row) => row.projectId === input.projectId && !row.terminal
        );
        const countedIds = new Set(openChildren.map((row) => String(row.id)));
        const declared = await declaredUnresolvedChildren(
          { id: input.projectId, path, title: before.title },
          countedIds
        );
        return /** @type {Array<Record<string, unknown>>} */ (
          openChildren
            .map((row) => ({
              id: row.id,
              path: row.path,
              title: row.title,
              status: row.status,
              reason: "unfinished-task",
            }))
        ).concat(declared);
      }

      /** @param {Array<Record<string, unknown>>} unresolved */
      async function refuseClosure(unresolved) {
        const error = {
          code: "unresolved-project-tasks",
          message:
            unresolved.length +
            " unfinished " +
            (unresolved.length === 1 ? "task" : "tasks") +
            " must be completed, moved, or cancelled before this project can close.",
        };
        // Clearing the input drops any attempt evidence: reaching this path
        // means no mutation was attempted.
        await env.journalRecord(operationId, "change-project", STATE.CONFLICT, {
          input: { projectId: input.projectId, status: input.status },
          recordId: input.projectId,
          targetPath: path,
          error,
        });
        return result(STATE.CONFLICT, {
          operationId,
          recordId: input.projectId,
          path,
          unresolvedTaskIds: unresolved
            .map((entry) => (entry.id ? String(entry.id) : null))
            .filter(Boolean),
          unresolved,
          error,
        });
      }

      /**
       * Persist a confirmed success. A journal failure must not undo or
       * re-apply the mutation: the durable pending entry keeps
       * write_attempted_at, so a replay confirms instead of re-applying.
       * @param {Record<string, any>} successResult
       * @returns {Promise<{ code: string, message: string } | null>}
       */
      async function persistSuccess(successResult) {
        try {
          await env.journalRecord(operationId, "change-project", STATE.SUCCESS, {
            input: { projectId: input.projectId, status: input.status },
            recordId: input.projectId,
            targetPath: path,
            result: successResult,
          });
          return null;
        } catch (error) {
          return {
            code: "journal-write-failed",
            message: error && error.message ? error.message : String(error),
          };
        }
      }

      // Fast path: report known blocking children without a pending journal write.
      if (isClosedProjectStatus(input.status)) {
        const blockers = await closureBlockers();
        if (blockers.length > 0) return refuseClosure(blockers);
      }

      await env.journalRecord(operationId, "change-project", "pending", {
        input: { projectId: input.projectId, status: input.status },
        recordId: input.projectId,
        targetPath: path,
      });

      // Authoritative guard: the re-read happens after the first awaited
      // journal write and immediately before attempt evidence is recorded.
      if (isClosedProjectStatus(input.status)) {
        const blockers = await closureBlockers();
        if (blockers.length > 0) return refuseClosure(blockers);
      }

      // Durable write-attempt evidence, recorded before the mutation: a crash,
      // an unconfirmed cache, or a failed success-journal write after this
      // point must never make a replay re-apply an already attempted status.
      const writeAttemptedAt = deps.clock.timestamp();
      try {
        await env.journalRecord(operationId, "change-project", "pending", {
          input: {
            projectId: input.projectId,
            status: input.status,
            write_attempted_at: writeAttemptedAt,
          },
          recordId: input.projectId,
          targetPath: path,
        });
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.projectId,
          path,
          error: { code: "journal-write-failed", message },
        });
      }

      // The closure guard stays last: a final re-read after the attempt
      // evidence write and immediately before the mutation. A block here
      // means no mutation was attempted, so refuseClosure clears the evidence.
      if (isClosedProjectStatus(input.status)) {
        const blockers = await closureBlockers();
        if (blockers.length > 0) return refuseClosure(blockers);
      }

      try {
        await deps.vault.updateFrontmatter(path, (frontmatter) => {
          frontmatter.status = input.status;
        });
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        const failure = { code: "project-change-failed", message, writeAttemptedAt };
        await env.journalRecord(operationId, "change-project", STATE.DEPENDENCY_UNAVAILABLE, {
          input: {
            projectId: input.projectId,
            status: input.status,
            write_attempted_at: writeAttemptedAt,
          },
          error: failure,
        });
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.projectId,
          path,
          writeAttemptedAt,
          error: failure,
        });
      }

      // Bounded native cache confirmation. A stale cache is not proof that the
      // disk write failed: report the unconfirmed attempt without re-applying.
      const confirmDeadline =
        (deps.nowMs ? deps.nowMs() : Date.now()) + (deps.cacheTimeoutMs || 8000);
      let after = await deps.vault.getFrontmatter(path);
      while (
        (!after || String(after.status || "") !== input.status) &&
        (deps.nowMs ? deps.nowMs() : Date.now()) < confirmDeadline
      ) {
        await (deps.sleep ? deps.sleep(150) : new Promise((resolve) => setTimeout(resolve, 150)));
        after = await deps.vault.getFrontmatter(path);
      }
      if (!after || String(after.status || "") !== input.status) {
        const failure = {
          code: "project-change-unconfirmed",
          message:
            "The status write was attempted but the metadata cache has not confirmed it; it may already be applied. No re-application was performed; resolve this operation explicitly if needed.",
          writeAttemptedAt,
          requestedStatus: input.status,
          observedStatus: after ? String(after.status || "") : null,
        };
        await env.journalRecord(operationId, "change-project", STATE.INITIALIZATION_INCOMPLETE, {
          input: {
            projectId: input.projectId,
            status: input.status,
            write_attempted_at: writeAttemptedAt,
          },
          recordId: input.projectId,
          targetPath: path,
          error: failure,
        });
        return result(STATE.INITIALIZATION_INCOMPLETE, {
          operationId,
          recordId: input.projectId,
          path,
          project: after ? normalizeRecordRow("project", path, after) : null,
          error: failure,
        });
      }
      const success = result(STATE.SUCCESS, {
        operationId,
        recordId: input.projectId,
        path,
        project: normalizeRecordRow("project", path, after),
        writeAttemptedAt,
        confirmedAt: deps.clock.timestamp(),
      });
      const successJournalFailure = await persistSuccess(success);
      if (successJournalFailure) {
        return result(STATE.DEPENDENCY_UNAVAILABLE, {
          operationId,
          recordId: input.projectId,
          path,
          project: success.project,
          writeAttemptedAt,
          error: successJournalFailure,
        });
      }
      await env.refreshTaskViews().catch(() => undefined);
      env.emit({
        type: "project-changed",
        recordId: input.projectId,
        path,
        status: input.status,
      });
      return success;
    });
  }

  /**
   * Project read model for the portfolio, dashboards, and closure review:
   * resolved Area/Client identity, open task counts by status, the exact
   * seven-day outstanding schedule, a missing-Ready-action signal kept separate
   * from current Next Actions eligibility, and directly edited closures that
   * still have unresolved children (never auto-changed).
   * @param {{ includeArchived?: boolean, day?: string }} [options]
   */
  async function projectRows(options = {}) {
    const day = options.day ? String(options.day) : deps.clock.day();
    const schedule = portfolio.scheduleWindow(day);
    const loadedProjects = await loadRecordRows("project");
    const loadedTasks = await env.loadTaskRows();
    const identity = await env.identityMap();
    /** @type {Array<Record<string, unknown>>} */
    const relationshipErrors = [];

    /**
     * Resolve a declared Area/Client link to a real record identity. Missing,
     * ambiguous, invalid, or duplicated relationships fail closed: the link
     * never silently resolves to a different record, and an unresolved
     * relationship is integrity evidence, never an empty relationship (C2).
     * @param {string | null} link
     * @param {string} sourcePath
     * @param {"area" | "client"} expectType
     * @returns {Promise<Record<string, any>>}
     */
    async function resolveRelationship(link, sourcePath, expectType) {
      if (link == null || link === "") {
        return { state: "none", id: null, title: null, path: null, archived: false };
      }
      const located =
        typeof env.resolveLink === "function"
          ? await env.resolveLink(String(link), sourcePath)
          : { state: "missing" };
      if (located.state === "ambiguous") {
        return {
          state: "ambiguous",
          id: null,
          title: null,
          path: null,
          archived: false,
          candidates: Array.isArray(located.candidates)
            ? located.candidates.map(String).sort()
            : [],
        };
      }
      const locatedPath = /** @type {any} */ (located).path;
      if (located.state !== "found" || !locatedPath) {
        return { state: "missing", id: null, title: null, path: null, archived: false };
      }
      const frontmatter = await deps.vault.getFrontmatter(String(locatedPath));
      if (!frontmatter || frontmatter.type !== expectType || !frontmatter.id) {
        return { state: "invalid", id: null, title: null, path: String(locatedPath), archived: false };
      }
      const id = String(frontmatter.id);
      const paths = identity.get(id) || [];
      if (paths.length > 1) {
        // A duplicated identity is an integrity conflict: the link must not
        // resolve to one of the duplicates, so no id is exposed for filtering.
        return {
          state: "conflict",
          id: null,
          conflictId: id,
          title: frontmatter.title ? String(frontmatter.title) : null,
          path: String(locatedPath),
          archived: isArchivedPath(String(locatedPath)),
          paths: paths.slice().sort(),
        };
      }
      // Shared readiness stays authoritative for relationships (C2/C7): an
      // uninitialized record cannot establish a filterable relationship.
      const readiness = await env.inspectInitialized(String(locatedPath), {
        kind: expectType,
        id,
      });
      if (!readiness.ok) {
        return {
          state: "uninitialized",
          id: null,
          title: frontmatter.title ? String(frontmatter.title) : null,
          path: String(locatedPath),
          archived: isArchivedPath(String(locatedPath)),
          reason: readiness.reason,
        };
      }
      return {
        state: "found",
        id,
        title: frontmatter.title ? String(frontmatter.title) : null,
        path: String(locatedPath),
        archived: isArchivedPath(String(locatedPath)),
      };
    }

    const rows = [];
    /**
     * Declared project ids for a task path referenced by a task integrity
     * error. A duplicate, uninitialized, or malformed child is excluded from
     * the normalized rows, so its declared project link is the only way to
     * attribute the finding to the project it belongs to.
     * @type {Map<string, Set<string>>}
     */
    const errorDeclaredProjects = new Map();
    /** @param {string} taskPath @returns {Promise<Set<string>>} */
    async function declaredProjectIdsForTaskPath(taskPath) {
      const cached = errorDeclaredProjects.get(taskPath);
      if (cached) return cached;
      /** @type {Set<string>} */
      const ids = new Set();
      const frontmatter = await deps.vault.getFrontmatter(taskPath);
      if (frontmatter && frontmatter.type === "task") {
        for (const link of normalizeLinkList(frontmatter.projects)) {
          const located =
            typeof env.resolveLink === "function"
              ? await env.resolveLink(link, taskPath)
              : { state: "missing" };
          const locatedPath = /** @type {any} */ (located).path;
          if (located.state !== "found" || !locatedPath) continue;
          const target = await deps.vault.getFrontmatter(String(locatedPath));
          if (target && target.type === "project" && target.id) ids.add(String(target.id));
        }
      }
      errorDeclaredProjects.set(taskPath, ids);
      return ids;
    }
    for (const row of loadedProjects.rows) {
      if (!options.includeArchived && row.archived) continue;
      const children = loadedTasks.rows.filter((task) => task.projectId === row.id);
      const open = children.filter((task) => !task.terminal);
      /** @type {Record<string, number>} */
      const counts = {};
      for (const task of open) {
        const status = String(task.status || "unknown");
        counts[status] = (counts[status] || 0) + 1;
      }
      // Resolved relationship identity and titles for filters and display.
      const areaRelationship = await resolveRelationship(row.area, row.path, "area");
      const clientRelationship = await resolveRelationship(row.client, row.path, "client");
      if (row.area && areaRelationship.state !== "found") {
        relationshipErrors.push({
          code: "unresolved-project-area",
          path: row.path,
          link: row.area,
          reason: areaRelationship.state,
          message: "Project area relationship did not resolve to one area record: " + String(row.area),
        });
      }
      if (row.client && clientRelationship.state !== "found") {
        relationshipErrors.push({
          code: "unresolved-project-client",
          path: row.path,
          link: row.client,
          reason: clientRelationship.state,
          message: "Project client relationship did not resolve to one client record: " + String(row.client),
        });
      }
      // Current Next Actions eligibility through the shared selector, never a
      // second rules engine. This is deliberately separate from the missing-
      // Ready-action signal: a Ready task scheduled in the future still counts
      // as a Ready action but is not currently available.
      const nextActions = taskSelectors.selectTaskView("next-actions", {
        rows: children,
        day,
      });
      const nextActionDates = nextActions
        .map((task) => (task.scheduled ? String(task.scheduled) : null))
        .filter(Boolean)
        .sort();
      // Exact seven-day outstanding schedule: one count per stored scheduled
      // day, recurring parents counted once, and no projected occurrences.
      const scheduleCounts = portfolio.countSchedule(schedule, open, day);
      const scheduleTotal = scheduleCounts.reduce((sum, entry) => sum + entry.count, 0);
      const readyTasks = open.filter((task) => String(task.status) === "ready");
      // A future Ready schedule is claimed only for one-off work: recurring
      // Ready parents never become Next Actions, so their stored day is not a
      // future action to point at.
      const readyScheduledAhead = readyTasks.filter(
        (task) =>
          !task.recurring &&
          task.scheduled &&
          String(task.scheduled) > day &&
          portfolio.isOutstandingOccurrence(task)
      ).length;
      const readyRecurringCount = readyTasks.filter((task) => task.recurring).length;
      // Child task integrity is attributed through a literal path match or the
      // child's declared project link, so a duplicate/malformed child surfaces
      // on its project instead of reading as an empty project.
      /** @type {Array<Record<string, unknown>>} */
      const rowIntegrity = [];
      for (const error of loadedTasks.errors) {
        /** @type {string[]} */
        const candidates = [];
        if (typeof error.path === "string") candidates.push(error.path);
        if (Array.isArray(error.paths)) {
          for (const candidate of error.paths) {
            if (typeof candidate === "string") candidates.push(candidate);
          }
        }
        let attributed = false;
        for (const candidate of candidates) {
          if (candidate === row.path) {
            attributed = true;
            break;
          }
          if (!candidate.endsWith(".md")) continue;
          const declaredIds = await declaredProjectIdsForTaskPath(candidate);
          if (declaredIds.has(row.id)) {
            attributed = true;
            break;
          }
        }
        if (attributed) rowIntegrity.push(error);
      }
      // A directly closed project must surface every unfinished child,
      // including declared links that fail to resolve (never auto-changed).
      let declared = [];
      if (row.closed) {
        const countedIds = new Set(open.map((task) => String(task.id)));
        declared = await declaredUnresolvedChildren(
          { id: row.id, path: row.path, title: row.title },
          countedIds
        );
      }
      const declaredIds = declared
        .map((entry) => (entry.id ? String(entry.id) : null))
        .filter(Boolean);
      rows.push(
        Object.assign({}, row, {
          openTaskCount: open.length,
          openByStatus: counts,
          openStatusCounts: portfolio.openStatusCounts({ openByStatus: counts }),
          readyTaskCount: Number(counts.ready || 0),
          readyScheduledAhead,
          readyRecurringCount,
          needsReadyAction: Number(counts.ready || 0) === 0,
          availableNextActions: nextActions.length,
          nextActionDate: nextActionDates[0] || null,
          schedule: scheduleCounts,
          scheduleTotal,
          areaId: areaRelationship.id || null,
          areaTitle: areaRelationship.title || null,
          areaArchived: !!areaRelationship.archived,
          clientId: clientRelationship.id || null,
          clientTitle: clientRelationship.title || null,
          clientArchived: !!clientRelationship.archived,
          inconsistentClosed: row.closed && (open.length > 0 || declared.length > 0),
          unresolvedTaskIds: open.map((task) => task.id).concat(declaredIds),
          declaredUnresolved: declared,
          integrity: rowIntegrity,
          integrityIssue: rowIntegrity.length > 0,
        })
      );
    }
    return result(STATE.SUCCESS, {
      view: "projects",
      day,
      scheduleWindow: schedule,
      rows,
      taskIntegrity: loadedTasks.errors,
      integrity: { errors: loadedProjects.errors.concat(relationshipErrors) },
    });
  }

  /**
   * Content-preserving presentation upgrade (C7): every existing entity
   * record receives the scoped `demo-record` dashboard class through
   * Obsidian's frontmatter update, which keeps authored fields and body
   * untouched. Records without an identity or that fail to update are
   * reported as conflicts instead of being rewritten.
   */
  async function upgradeRecordPages() {
    /** @type {Array<{ path: string, reason: string }>} */
    const conflicts = [];
    let checked = 0;
    let upgraded = 0;
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || !ENTITY_TYPES.includes(String(frontmatter.type || ""))) {
        continue;
      }
      checked += 1;
      if (!frontmatter.id) {
        conflicts.push({ path, reason: "missing-id" });
        continue;
      }
      const existing = Array.isArray(frontmatter.cssclasses)
        ? frontmatter.cssclasses.map(String)
        : frontmatter.cssclasses
          ? [String(frontmatter.cssclasses)]
          : [];
      if (existing.includes("demo-record")) continue;
      try {
        await deps.vault.updateFrontmatter(path, (current) => {
          const classes = Array.isArray(current.cssclasses)
            ? current.cssclasses.map(String)
            : current.cssclasses
              ? [String(current.cssclasses)]
              : [];
          current.cssclasses = classes.includes("demo-record")
            ? classes
            : classes.concat("demo-record");
        });
        upgraded += 1;
        env.emit({ type: "record-page-upgraded", path });
      } catch (error) {
        conflicts.push({
          path,
          reason: "update-failed: " + (error && error.message ? error.message : String(error)),
        });
      }
    }
    return result(STATE.SUCCESS, { checked, upgraded, conflicts });
  }

  /**
   * Ticket 07's initial Clients directory (C7). The seeded Clients area page
   * gains the generated directory embed immediately before its known generated
   * task-view embed; authored text and the marker are preserved. A page whose
   * generated structure is unrecognized is reported as a conflict, never
   * regenerated, and the upgrade is idempotent.
   */
  async function upgradeClientsDirectory() {
    const areas = await loadRecordRows("area");
    const clientsAreas = areas.rows.filter(
      (row) => String(row.area_key || "") === CLIENTS_AREA_KEY
    );
    /** @type {Array<{ path: string, reason: string }>} */
    const conflicts = [];
    let checked = 0;
    let upgraded = 0;
    for (const area of clientsAreas) {
      checked += 1;
      const content = await deps.vault.read(area.path);
      if (content.includes("[[" + CLIENTS_DIRECTORY_VIEW + "]]")) continue;
      const taskViewEmbed = "![[System/Views/Dashboards/" + area.id + "/tasks.base]]";
      const markerPattern = /<!-- demo-template kind=area version=1 record=[^>]+ -->/;
      if (!content.includes(taskViewEmbed) || !markerPattern.test(content)) {
        conflicts.push({ path: area.path, reason: "unrecognized-clients-structure" });
        continue;
      }
      const next = content.replace(
        taskViewEmbed,
        "![[" + CLIENTS_DIRECTORY_VIEW + "]]\n\n" + taskViewEmbed
      );
      if (next === content) continue;
      await deps.vault.write(area.path, next);
      upgraded += 1;
      env.emit({ type: "clients-directory-upgraded", path: area.path });
    }
    return result(STATE.SUCCESS, { checked, upgraded, conflicts });
  }

  return {
    create,
    getCaptureMetadata,
    changeProject,
    contextOptions,
    recordState,
    recordTasks,
    recordProjects,
    recordContacts,
    recordNotes,
    projectRows,
    loadRecordRows,
    findRecordById,
    resolveContextSource,
    resolveClientLink,
    findClientsArea,
    resolveContactLinks,
    relatedContactsForClient,
    selectClientContacts,
    matchesRecordTask,
    tabsForRecord,
    upgradeRecordPages,
    upgradeClientsDirectory,
  };
}

module.exports = {
  PROJECT_STATUSES,
  PROJECT_STATUS_VALUES,
  PROJECT_DEFAULT_STATUS,
  SEEDED_AREAS,
  ENTITY_TYPES,
  CLIENTS_AREA_KEY,
  CLIENTS_DIRECTORY_VIEW,
  isProjectStatus,
  isClosedProjectStatus,
  projectStatusLabel,
  deriveAreaKey,
  isAreaKey,
  validateProjectInput,
  validateAreaInput,
  validateClientInput,
  validateContactInput,
  planInputChanged,
  validateCapturePlan,
  normalizeRecordRow,
  createProjectFlow,
};
