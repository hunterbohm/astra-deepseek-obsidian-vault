"use strict";

/**
 * Reusable Resource records (contracts C2/C3/C5/C6/C7).
 *
 * One resource is created once through the shared QuickAdd Template route and
 * appears in the global Resources collection and on every associated
 * project/client/area page. Resource associations are independent optional
 * wikilink lists (areas, projects, clients, contacts); nothing forces a single
 * project ownership onto a resource. The global collection also lists filed
 * `type=note` records outside Inbox/Archive as reference material (C6).
 *
 * Creation reuses the same immutable-plan, journal, readiness, and safe-retry
 * rules as every other capture: the workflow allocates identity and persists
 * the complete plan before the configured QuickAdd choice creates the file,
 * and the trusted template reads metadata from that pending plan.
 */

const { uuid, shortId } = require("./ids.js");
const { buildMetadata } = require("./metadata.js");
const schemas = require("./schemas.js");
const { normalizeLinkList } = require("./taskSelectors.js");
const { normalizeNoteFilename, distinctPath } = require("./notes.js");
const { isArchivedPath, ARCHIVE_FOLDER } = require("./archive.js");
const taskViews = require("./taskViews.js");

/** @param {string} value */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The five resource types behind one template and its Type picker. */
const RESOURCE_TYPES = Object.freeze([
  { value: "book", label: "Book" },
  { value: "article", label: "Article" },
  { value: "video", label: "Video" },
  { value: "document", label: "Document" },
  { value: "reference", label: "Reference" },
]);

const RESOURCE_TYPE_VALUES = new Set(RESOURCE_TYPES.map((type) => type.value));

/** Storage folder for created resources (C2). */
const RESOURCES_FOLDER = "Resources";
const INBOX_FOLDER = "Inbox";

/** Generated area/record Resources panel embed (ticket 10). */
const RECORD_RESOURCES_VIEW = "System/Views/Record Resources.md";

const SYSTEM_PATH_PREFIXES = ["System/", ".scratch/", ".obsidian/", "build docs/"];

/** @param {unknown} value */
function isResourceType(value) {
  return RESOURCE_TYPE_VALUES.has(String(value));
}

/** @param {unknown} value */
function resourceTypeLabel(value) {
  const entry = RESOURCE_TYPES.find((type) => type.value === String(value));
  return entry ? entry.label : String(value == null ? "" : value);
}

/**
 * Normalize a topics list: trimmed, non-empty, deduplicated, order preserved.
 * @param {unknown} value
 * @returns {string[]}
 */
function normalizeTopics(value) {
  if (!Array.isArray(value)) return [];
  /** @type {string[]} */
  const topics = [];
  for (const entry of value) {
    const topic = String(entry == null ? "" : entry).trim();
    if (!topic) continue;
    if (!topics.includes(topic)) topics.push(topic);
  }
  return topics;
}

/**
 * @param {Record<string, any> | null | undefined} fields
 * @returns {{ ok: boolean, errors: Array<{ field: string, message: string }> }}
 */
function validateResourceInput(fields) {
  /** @type {Array<{ field: string, message: string }>} */
  const errors = [];
  const input = fields || {};
  if (typeof input.title !== "string" || !input.title.trim()) {
    errors.push({ field: "title", message: "A resource title is required." });
  }
  if (typeof input.resource_type !== "string" || !isResourceType(input.resource_type)) {
    errors.push({
      field: "resource_type",
      message:
        "Resource type must be one of: " +
        RESOURCE_TYPES.map((type) => type.value).join(", ") +
        ".",
    });
  }
  if (
    input.topics != null &&
    (!Array.isArray(input.topics) ||
      input.topics.some((entry) => typeof entry !== "string" || !entry.trim()))
  ) {
    errors.push({ field: "topics", message: "Topics must be non-empty text." });
  }
  if (input.url != null && typeof input.url !== "string") {
    errors.push({ field: "url", message: "Expected text for the URL." });
  }
  for (const field of ["areas", "projects", "clients", "contacts"]) {
    const value = input[field];
    if (value == null) continue;
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || !entry)) {
      errors.push({ field, message: field + " must be wikilinks." });
    }
  }
  errors.push(...schemas.findTemplateDelimiters(input, "input"));
  return { ok: errors.length === 0, errors };
}

/**
 * Retry comparison for a captured resource plan. Only fields the caller
 * actually supplied are compared against the originally requested values, so
 * repeating the original submission (including shorthand links) is not treated
 * as changed input.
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
  /** @param {unknown} value */
  const text = (value) => (value == null ? "" : String(value));
  if (incoming.title !== undefined && text(incoming.title).trim() !== text(base.title)) {
    return true;
  }
  if (
    incoming.resource_type !== undefined &&
    text(incoming.resource_type) !== text(base.resource_type)
  ) {
    return true;
  }
  if (incoming.url !== undefined && text(incoming.url) !== text(base.url)) return true;
  if (incoming.topics !== undefined) {
    const a = JSON.stringify(normalizeTopics(base.topics));
    const b = JSON.stringify(normalizeTopics(incoming.topics));
    if (a !== b) return true;
  }
  for (const field of ["areas", "projects", "clients", "contacts"]) {
    if (incoming[field] === undefined) continue;
    const a = JSON.stringify(Array.isArray(base[field]) ? base[field].map(String) : []);
    const b = JSON.stringify(Array.isArray(incoming[field]) ? incoming[field].map(String) : []);
    if (a !== b) return true;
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
 * @returns {{ ok: boolean, missing: string[] }}
 */
function validateCapturePlan(plan) {
  const required = [
    "type",
    "title",
    "resource_type",
    "created_day",
    "dateCreated",
    "created_timezone",
    "dailyPath",
    "intendedPath",
  ];
  const missing = required.filter((key) => !plan || plan[key] == null || plan[key] === "");
  if (plan && plan.type !== "resource") missing.push("type");
  return { ok: missing.length === 0, missing };
}

/**
 * @param {string} path
 * @param {Record<string, any>} frontmatter
 * @param {"resource" | "note"} recordType
 */
function normalizeResourceRow(path, frontmatter, recordType) {
  const reference = recordType === "note";
  // A filed `type=note` record is displayed as reference material under the
  // single `reference` Type without reclassifying it on disk (C6).
  const resourceType = reference
    ? "reference"
    : frontmatter.resource_type
      ? String(frontmatter.resource_type)
      : null;
  return {
    id: String(frontmatter.id),
    path,
    recordType,
    type: reference ? "note" : "resource",
    reference,
    title: frontmatter.title || null,
    resource_type: resourceType,
    resourceTypeLabel: resourceTypeLabel(resourceType),
    topics: reference ? [] : normalizeTopics(frontmatter.topics),
    url: frontmatter.url ? String(frontmatter.url) : null,
    areas: normalizeLinkList(frontmatter.areas),
    projects: normalizeLinkList(frontmatter.projects),
    clients: normalizeLinkList(frontmatter.clients),
    contacts: normalizeLinkList(frontmatter.contacts),
    dateCreated: String(frontmatter.dateCreated || ""),
    archived: isArchivedPath(path),
  };
}

/**
 * @typedef {object} ResourceFlowEnv
 * @property {import("./workflow.js").WorkflowDeps} deps
 * @property {{ resourcesFolder?: string, inboxFolder?: string }} paths
 * @property {Record<string, string>} STATE
 * @property {Record<string, string>} [captureChoices]
 * @property {(day: string) => string} dailyPathFor
 * @property {(kind: string, day: string, context: object) => Promise<Record<string, any>>} openPeriod
 * @property {(operationId: string, kind: string, state: string, fields: Record<string, any>) => Promise<unknown>} journalRecord
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} waitForInitialized
 * @property {(path: string, expect: Record<string, any>) => Promise<Record<string, any>>} inspectInitialized
 * @property {() => Promise<Map<string, string[]>>} identityMap
 * @property {(containerPath: string) => Promise<Record<string, any>>} recordState
 * @property {(context: Record<string, any>) => Promise<Record<string, any>>} resolveContextSource
 * @property {{
 *   resolveLink: (link: string, sourcePath: string) => Promise<Record<string, any>> | Record<string, any>,
 *   resolveClientLink: (link: unknown) => Promise<Record<string, any>>,
 *   resolveContactLinks: (links: string[], sourcePath: string | null, field?: string) => Promise<{ rows: Array<Record<string, any>>, errors: Array<Record<string, any>> }>,
 *   relatedContactsForClient: (client: Record<string, any>) => Promise<{ rows: Array<Record<string, any>>, errors: Array<Record<string, any>> }>,
 *   selectClientContacts: (links: string[] | null, relatedRows: Array<Record<string, any>>, sourcePath: string | null) => Promise<{ contacts: string[], errors: Array<Record<string, any>> }>,
 *   normalizeRecordRow: (type: string, path: string, frontmatter: Record<string, any>) => Record<string, any>
 * }} relationships
 * @property {(event: Record<string, unknown>) => void} emit
 */

/**
 * @param {ResourceFlowEnv} env
 */
function createResourceFlow(env) {
  const deps = env.deps;
  const STATE = env.STATE;
  const resourcesFolder = env.paths.resourcesFolder || RESOURCES_FOLDER;
  const inboxFolder = env.paths.inboxFolder || INBOX_FOLDER;

  /** @param {string} state @param {Record<string, unknown>} extra @returns {Record<string, any>} */
  function result(state, extra) {
    return Object.assign({ state }, extra);
  }

  /** @param {string} path */
  function withoutExtension(path) {
    return String(path).replace(/\.md$/i, "");
  }

  /**
   * Resolve a link to a real, working, initialized record of the expected
   * type (C2). Missing, ambiguous, duplicated, archived, uninitialized, and
   * wrong-type targets are distinct outcomes, never an empty association.
   * @param {unknown} link
   * @param {"area" | "project" | "client" | "contact"} expectedType
   */
  async function resolveTypedLink(link, expectedType) {
    if (link == null || link === "") return { state: "missing" };
    const located = await env.relationships.resolveLink(String(link), "");
    if (located.state === "ambiguous") return { state: "ambiguous" };
    if (located.state !== "found" || !located.path) return { state: "missing" };
    const frontmatter = await deps.vault.getFrontmatter(located.path);
    if (!frontmatter || String(frontmatter.type || "") !== expectedType || !frontmatter.id) {
      return { state: "invalid" };
    }
    const paths = (await env.identityMap()).get(String(frontmatter.id)) || [];
    if (paths.length > 1) return { state: "conflict" };
    if (isArchivedPath(located.path)) return { state: "archived" };
    const readiness = await env.inspectInitialized(located.path, {
      kind: expectedType,
      id: String(frontmatter.id),
    });
    if (!readiness.ok) return { state: "uninitialized" };
    return {
      state: "found",
      link: "[[" + withoutExtension(located.path) + "]]",
      id: String(frontmatter.id),
      path: located.path,
      row: env.relationships.normalizeRecordRow(expectedType, located.path, frontmatter),
    };
  }

  /**
   * @param {"areas" | "projects" | "clients" | "contacts"} field
   * @returns {"area" | "project" | "client" | "contact"}
   */
  function expectedTypeFor(field) {
    if (field === "areas") return "area";
    if (field === "projects") return "project";
    if (field === "clients") return "client";
    return "contact";
  }

  /** @param {string} field @param {string} state */
  function relationshipMessage(field, state) {
    if (state === "conflict") return "The selected " + field + " identity is duplicated.";
    if (state === "ambiguous") return "The selected " + field + " link is ambiguous.";
    if (state === "archived") return "Archived records cannot be selected for new relationships.";
    if (state === "uninitialized") return "The selected " + field + " record is not initialized.";
    if (state === "invalid") return "The selected link is not a " + field + " record.";
    return "The selected " + field + " was not found.";
  }

  /**
   * Resolve one optional association list to canonical links for real records.
   * @param {"areas" | "projects" | "clients"} field
   * @param {unknown} value
   * @param {Array<{ field: string, message: string }>} errors
   * @returns {Promise<string[]>}
   */
  async function resolveAssociationList(field, value, errors) {
    if (!Array.isArray(value)) return [];
    /** @type {string[]} */
    const links = [];
    for (const entry of value) {
      const resolved = await resolveTypedLink(entry, expectedTypeFor(field));
      if (resolved.state === "found" && resolved.link && resolved.id) {
        if (!links.includes(resolved.link)) links.push(resolved.link);
      } else {
        errors.push({ field, message: relationshipMessage(field, resolved.state) });
      }
    }
    return links;
  }

  /** @param {Record<string, any>} fields @param {string} recordId */
  function computeIntendedPath(fields, recordId) {
    const basePath = resourcesFolder + "/" + normalizeNoteFilename(fields.title) + ".md";
    return fields.distinct ? distinctPath(basePath, recordId) : basePath;
  }

  /**
   * @param {Record<string, any>} fields resolved effective fields
   * @param {{ path: string | null, id: string | null }} origin authoritative resolved source
   * @param {string} recordId
   * @param {string} intendedPath
   * @param {Record<string, any>} requestedFields caller's original request
   * @returns {Record<string, any>}
   */
  function buildPlan(fields, origin, recordId, intendedPath, requestedFields) {
    /** @type {Record<string, any>} */
    const plan = {
      type: "resource",
      title: String(fields.title).trim(),
      distinct: !!fields.distinct,
      resource_type: String(fields.resource_type),
      topics: normalizeTopics(fields.topics),
      url: fields.url != null ? String(fields.url) : "",
      areas: Array.isArray(fields.areas) ? fields.areas.map(String) : [],
      projects: Array.isArray(fields.projects) ? fields.projects.map(String) : [],
      clients: Array.isArray(fields.clients) ? fields.clients.map(String) : [],
      contacts: Array.isArray(fields.contacts) ? fields.contacts.map(String) : [],
      sourcePath: origin.path || null,
      sourceId: origin.id || null,
      created_day: deps.clock.day(),
      dateCreated: deps.clock.timestamp(),
      created_timezone: deps.clock.timeZone(),
      dailyPath: env.dailyPathFor(deps.clock.day()),
      intendedPath,
      // Presentation class for the resource page: a resource keeps Obsidian's
      // own Properties panel visible so Type, Topics, URL and associations are
      // editable through the supported native route, while still adopting the
      // demo reading/writing conventions.
      cssclasses: ["demo-resource"],
      // The canonical request is retained separately from resolved links so an
      // identical retry compares equal (C3 immutable plan).
      requested: {
        title: String(requestedFields.title == null ? "" : requestedFields.title).trim(),
        resource_type:
          requestedFields.resource_type == null ? null : String(requestedFields.resource_type),
        topics: normalizeTopics(requestedFields.topics),
        url: requestedFields.url == null ? "" : String(requestedFields.url),
        areas: Array.isArray(requestedFields.areas)
          ? requestedFields.areas.map(String)
          : undefined,
        projects: Array.isArray(requestedFields.projects)
          ? requestedFields.projects.map(String)
          : undefined,
        clients: Array.isArray(requestedFields.clients)
          ? requestedFields.clients.map(String)
          : undefined,
        contacts: Array.isArray(requestedFields.contacts)
          ? requestedFields.contacts.map(String)
          : undefined,
        distinct: !!requestedFields.distinct,
      },
    };
    return plan;
  }

  /**
   * @param {string} operationId
   * @param {Record<string, any>} fields caller's original request
   * @param {Record<string, any>} context
   */
  async function create(operationId, fields, context = {}) {
    return deps.serializer.run("operation:" + operationId, async () => {
      const prior = await deps.journal.getOperation(operationId);
      if (prior) return resume(prior, { fields, context });

      const requestedFields = fields || {};
      const validation = validateResourceInput(fields || {});
      validation.errors.push(
        ...schemas.findTemplateDelimiters(
          { sourcePath: context.sourcePath || null, sourceId: context.sourceId || null },
          "context"
        )
      );
      const effective = Object.assign({}, fields || {});
      // Source-page context defaults (C3/C6): a project/area/contact page
      // contributes its own association; a client page contributes the company
      // and applies the shared zero/one/many contact rule. Associations stay
      // independent optional links, so nothing forces one project ownership.
      const source = await env.resolveContextSource(context || {});
      if (source.state === "conflict") {
        validation.errors.push({
          field: "source",
          message: "The source page identity is duplicated.",
        });
      } else if (source.state === "missing" && context.sourceId) {
        validation.errors.push({ field: "source", message: "The source page was not found." });
      }
      const sourceType =
        source.state === "found" ? String(source.type || "") : "";
      const ENTITY_SOURCE_TYPES = ["project", "area", "client", "contact"];
      /** @type {Record<string, any> | null} */
      let sourceClientRow = null;
      let sourceReady = true;
      // Every entity source must be initialized, even when the caller supplies
      // explicit association lists that omit the source record.
      if (source.state === "found" && source.path && ENTITY_SOURCE_TYPES.includes(sourceType)) {
        const readiness = source.id
          ? await env.inspectInitialized(source.path, { kind: sourceType, id: String(source.id) })
          : { ok: false, reason: "missing-id" };
        if (!readiness.ok) {
          sourceReady = false;
          validation.errors.push({
            field: "source",
            message: "The source " + sourceType + " page is not initialized: " + readiness.reason,
          });
        } else if (sourceType === "client") {
          sourceClientRow = env.relationships.normalizeRecordRow(
            "client",
            source.path,
            source.frontmatter || {}
          );
        }
      }
      // Origin comes from the authoritative resolved source, never the caller's
      // raw path: a sourceId-only caller keeps its origin, and a stale or
      // mismatching path cannot record the wrong origin (C2/C3).
      const origin = {
        path: source.state === "found" && source.path ? String(source.path) : null,
        id:
          source.state === "found" && source.id
            ? String(source.id)
            : context.sourceId
              ? String(context.sourceId)
              : null,
      };
      /** @type {Array<Record<string, any>> | null} */
      let relatedRows = null;
      if (sourceReady && sourceClientRow) {
        const related = await env.relationships.relatedContactsForClient(sourceClientRow);
        relatedRows = related.rows;
        for (const relatedError of related.errors) {
          validation.errors.push(
            /** @type {any} */ ({
              field: "contacts",
              code: relatedError.code,
              message:
                relatedError.message || "A client primary contact could not be resolved.",
            })
          );
        }
      }
      // Source-page association defaults. A supplied explicit list is kept and
      // simply validated below; a missing list inherits the source record.
      if (sourceReady && source.state === "found" && source.path && !effective.areas) {
        if (sourceType === "area") effective.areas = ["[[" + withoutExtension(source.path) + "]]"];
      }
      if (sourceReady && source.state === "found" && source.path && !effective.projects) {
        if (sourceType === "project") effective.projects = ["[[" + withoutExtension(source.path) + "]]"];
      }
      if (sourceReady && source.state === "found" && source.path && !effective.contacts) {
        if (sourceType === "contact") effective.contacts = ["[[" + withoutExtension(source.path) + "]]"];
      }

      const areas = await resolveAssociationList("areas", effective.areas, validation.errors);
      const projects = await resolveAssociationList(
        "projects",
        effective.projects,
        validation.errors
      );
      let clients = await resolveAssociationList(
        "clients",
        effective.clients,
        validation.errors
      );
      // A client-page launch always preserves the originating company, even
      // when other independent associations are supplied, while still
      // permitting multiple client links (C3/C6).
      if (sourceClientRow && !clients.includes(sourceClientRow.link)) {
        clients = [sourceClientRow.link].concat(clients);
      }
      effective.areas = areas;
      effective.projects = projects;
      effective.clients = clients;

      const suppliedContacts = Array.isArray(effective.contacts)
        ? effective.contacts.map(String)
        : null;
      if (sourceClientRow) {
        const selected = await env.relationships.selectClientContacts(
          suppliedContacts,
          relatedRows || [],
          source.path || null
        );
        validation.errors.push(.../** @type {any} */ (selected.errors));
        effective.contacts = selected.contacts;
      } else if (suppliedContacts != null && suppliedContacts.length > 0) {
        const resolved = await env.relationships.resolveContactLinks(
          suppliedContacts,
          source.path || null
        );
        validation.errors.push(.../** @type {any} */ (resolved.errors));
        effective.contacts = resolved.rows.map((row) => row.link);
      } else {
        effective.contacts = [];
      }

      if (validation.errors.length > 0) {
        const error = {
          code: "validation-error",
          message: validation.errors.map((entry) => entry.message).join(" "),
          errors: validation.errors,
        };
        await env.journalRecord(operationId, "create-resource", STATE.VALIDATION_ERROR, {
          input: requestedFields,
          error,
        });
        return result(STATE.VALIDATION_ERROR, {
          operationId,
          errors: validation.errors,
          input: requestedFields,
        });
      }

      const recordId = uuid();
      const intendedPath = computeIntendedPath(effective, recordId);
      return deps.serializer.run("capture:" + intendedPath, async () => {
        if (!effective.distinct && (await deps.vault.exists(intendedPath))) {
          const error = {
            code: "resource-title-conflict",
            existingPath: intendedPath,
            message: "A resource or record with this title already exists.",
          };
          await env.journalRecord(operationId, "create-resource", STATE.CONFLICT, {
            input: requestedFields,
            error,
          });
          return result(STATE.CONFLICT, {
            operationId,
            existingPath: intendedPath,
            input: requestedFields,
            error,
          });
        }
        /** @type {Record<string, any>} */
        let plan;
        try {
          plan = buildPlan(effective, origin, recordId, intendedPath, requestedFields);
          await env.journalRecord(operationId, "create-resource", "pending", {
            input: plan,
            recordId,
            createdPath: null,
            targetPath: plan.intendedPath,
          });
        } catch (error) {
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
    const planCheck = validateCapturePlan(plan);
    if (!planCheck.ok) {
      const error = {
        code: "incompatible-journal-plan",
        message:
          "Stored creation plan is incomplete (missing " +
          planCheck.missing.join(", ") +
          "); no record was created.",
      };
      await env.journalRecord(operationId, "create-resource", STATE.INITIALIZATION_INCOMPLETE, {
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
      await env.journalRecord(operationId, "create-resource", STATE.INITIALIZATION_INCOMPLETE, {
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
        await env.journalRecord(operationId, "create-resource", "pending", {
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

    // 2. Dispatch the QuickAdd Template choice with the planned filename.
    const adapter = deps.plugins.quickadd;
    const choice = env.captureChoices ? env.captureChoices.resource : null;
    if (!adapter || typeof adapter.createFromTemplate !== "function" || !choice) {
      const error = {
        code: "quickadd-unavailable",
        message: "The QuickAdd template route is unavailable.",
      };
      await env.journalRecord(operationId, "create-resource", STATE.DEPENDENCY_UNAVAILABLE, {
        error,
        targetPath: plan.intendedPath,
      });
      return result(STATE.DEPENDENCY_UNAVAILABLE, { operationId, recordId, input: plan, error });
    }
    try {
      await env.journalRecord(operationId, "create-resource", "pending", {
        createdPath: plan.intendedPath,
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
    try {
      await adapter.createFromTemplate(choice, {
        filename: plan.intendedPath
          .slice(plan.intendedPath.lastIndexOf("/") + 1)
          .replace(/\.md$/i, ""),
        recordId,
        title: plan.title,
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      const failure = { code: "capture-creation-failed", message };
      await env.journalRecord(operationId, "create-resource", STATE.DEPENDENCY_UNAVAILABLE, {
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
      kind: "resource",
      id: recordId,
    });
    if (!ready.ok) {
      const error = {
        code: "initialization-timeout",
        message: "Resource did not finish initializing: " + ready.reason,
      };
      await env.journalRecord(operationId, "create-resource", STATE.INITIALIZATION_INCOMPLETE, {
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
      type: "resource",
      title: plan.title,
      initialized: true,
    });
    await env.journalRecord(operationId, "create-resource", STATE.SUCCESS, {
      result: success,
      targetPath: plan.intendedPath,
    });
    env.emit({
      type: "record-created",
      recordType: "resource",
      recordId,
      path: plan.intendedPath,
    });
    return success;
  }

  /**
   * @param {import("./journal.js").JournalOperation} prior
   * @param {{ fields: Record<string, any>, context: Record<string, any> }} request
   */
  async function resume(prior, request) {
    if (prior.kind !== "create-resource") {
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
    if (plan.intendedPath) {
      return deps.serializer.run("capture:" + plan.intendedPath, () =>
        resumeLocked(prior, plan)
      );
    }
    return resumeLocked(prior, plan);
  }

  /**
   * @param {import("./journal.js").JournalOperation} prior
   * @param {Record<string, any>} plan
   */
  async function resumeLocked(prior, plan) {
    const recordId = prior.recordId || "";
    const planCheck = validateCapturePlan(plan);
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
    /** @type {string | null} */
    let path = null;
    if (recordId) {
      const located = await findResourceById(recordId);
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
    const ready = await env.waitForInitialized(path, { kind: "resource", id: recordId });
    if (!ready.ok) {
      return result(STATE.INITIALIZATION_INCOMPLETE, {
        operationId: prior.operationId,
        recordId,
        path,
        input: plan,
        error: {
          code: "still-incomplete",
          message: "Resource is still not initialized: " + ready.reason,
        },
      });
    }
    const success = result(STATE.SUCCESS, {
      operationId: prior.operationId,
      recordId,
      path,
      type: "resource",
      title: plan.title,
      initialized: true,
      recovered: true,
    });
    await env.journalRecord(prior.operationId, "create-resource", STATE.SUCCESS, {
      result: success,
      targetPath: path,
    });
    env.emit({
      type: "record-created",
      recordType: "resource",
      recordId,
      path,
      recovered: true,
    });
    return success;
  }

  /**
   * Locate a resource by persistent identity anywhere in the user vault.
   * @param {string} id
   * @returns {Promise<{ state: "found" | "missing" | "conflict", path?: string }>}
   */
  async function findResourceById(id) {
    /** @type {string[]} */
    const matches = [];
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (frontmatter && frontmatter.type === "resource" && String(frontmatter.id) === String(id)) {
        matches.push(path);
      }
    }
    if (matches.length === 1) return { state: "found", path: matches[0] };
    if (matches.length === 0) return { state: "missing" };
    return { state: "conflict" };
  }

  /**
   * Metadata for the trusted template that QuickAdd renders.
   * @param {string} path
   * @param {string} kind
   */
  async function getCaptureMetadata(path, kind) {
    if (kind !== "resource") return null;
    const operation = await deps.journal.findOperationByPath(path);
    if (!operation || operation.kind !== "create-resource" || !operation.recordId) return null;
    const plan = operation.input || {};
    if (plan.type !== "resource") return null;
    const fields = buildMetadata({
      id: String(operation.recordId),
      type: "resource",
      title: String(plan.title || ""),
      day: String(plan.created_day || ""),
      timestamp: String(plan.dateCreated || ""),
      timeZone: String(plan.created_timezone || ""),
      dailyPath: plan.dailyPath ? String(plan.dailyPath) : null,
      origin: plan.sourcePath ? String(plan.sourcePath) : null,
    });
    fields.resource_type = String(plan.resource_type || "");
    fields.topics = normalizeTopics(plan.topics);
    fields.url = plan.url == null ? "" : String(plan.url);
    fields.areas = Array.isArray(plan.areas) ? plan.areas.map(String) : [];
    fields.projects = Array.isArray(plan.projects) ? plan.projects.map(String) : [];
    fields.clients = Array.isArray(plan.clients) ? plan.clients.map(String) : [];
    fields.contacts = Array.isArray(plan.contacts) ? plan.contacts.map(String) : [];
    fields.cssclasses = ["demo-resource"];
    return { recordId: operation.recordId, plan, fields };
  }

  /**
   * Working-collection membership (C6): resource records plus filed `type=note`
   * reference records outside Inbox/Archive. A loose Inbox note and any
   * archived path stay out of the working collection; identity and readiness
   * are checked before membership.
   * @param {string} path
   * @param {Record<string, any>} frontmatter
   */
  function isWorkingCollectionRecord(path, frontmatter) {
    const type = String(frontmatter.type || "");
    if (type === "resource") return !isArchivedPath(path);
    if (type !== "note") return false;
    if (path.startsWith(inboxFolder + "/")) return false;
    return !isArchivedPath(path);
  }

  /**
   * Resolve one declared resource association to a real record of the expected
   * relationship type. Wrong-type, ambiguous, duplicated, unresolved, and
   * uninitialized targets are integrity findings, never a silent non-match.
   * Archived targets still resolve (relationship resolution searches archived
   * records); only the panel's own resource rows are limited to working paths.
   * @param {string} link
   * @param {"area" | "project" | "client" | "contact"} expectedType
   * @param {string} sourcePath
   * @returns {Promise<{ state: "found", id: string, path: string } | { state: "error", reason: string }>}
   */
  async function resolveAssociationTarget(link, expectedType, sourcePath) {
    const located = await env.relationships.resolveLink(String(link), sourcePath);
    if (located.state === "ambiguous") return { state: "error", reason: "ambiguous" };
    if (located.state !== "found" || !located.path) {
      return { state: "error", reason: "unresolved" };
    }
    const frontmatter = await deps.vault.getFrontmatter(String(located.path));
    if (!frontmatter || String(frontmatter.type || "") !== expectedType || !frontmatter.id) {
      return { state: "error", reason: "wrong-type" };
    }
    const id = String(frontmatter.id);
    const paths = (await env.identityMap()).get(id) || [];
    if (paths.length > 1) return { state: "error", reason: "duplicate-identity" };
    const readiness = await env.inspectInitialized(String(located.path), {
      kind: expectedType,
      id,
    });
    if (!readiness.ok) return { state: "error", reason: "uninitialized" };
    return { state: "found", id, path: String(located.path) };
  }

  /** @param {string} reason @param {"area" | "project" | "client" | "contact"} expectedType */
  function associationErrorMessage(reason, expectedType) {
    if (reason === "ambiguous") return "The association link is ambiguous.";
    if (reason === "wrong-type") return "The association link is not a " + expectedType + " record.";
    if (reason === "duplicate-identity") {
      return "The association target identity is duplicated.";
    }
    if (reason === "uninitialized") return "The association target is not initialized.";
    return "The association link is unresolved.";
  }

  /**
   * The global Resources collection: resource records plus filed `type=note`
   * reference records outside Inbox/Archive (C6). Facet counts and rows share
   * the same working membership, so archived records never inflate a Type or
   * Topic count.
   * @param {{ type?: string | null, topic?: string | null }} [options]
   */
  async function collection(options = {}) {
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<Record<string, any>>} */
    const all = [];
    const identity = await env.identityMap();
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter) continue;
      if (!isWorkingCollectionRecord(path, frontmatter)) continue;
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
      const kind = String(frontmatter.type || "");
      const readiness = await env.inspectInitialized(path, { kind, id });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Record is not initialized: " + readiness.reason,
        });
        continue;
      }
      all.push(normalizeResourceRow(path, frontmatter, /** @type {any} */ (kind)));
    }

    /** @type {Map<string, number>} */
    const typeCounts = new Map();
    /** @type {Map<string, number>} */
    const topicCounts = new Map();
    for (const row of all) {
      const key = String(row.resource_type || "");
      typeCounts.set(key, (typeCounts.get(key) || 0) + 1);
      for (const topic of row.topics) {
        topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1);
      }
    }
    const types = RESOURCE_TYPES.map((type) => ({
      value: type.value,
      label: type.label,
      count: typeCounts.get(type.value) || 0,
    }));
    const topics = Array.from(topicCounts.keys())
      .sort((a, b) => a.localeCompare(b))
      .map((topic) => ({ value: topic, label: topic, count: topicCounts.get(topic) || 0 }));

    const requestedType =
      options.type == null || options.type === "" ? null : String(options.type);
    const requestedTopic =
      options.topic == null || options.topic === "" ? null : String(options.topic);
    const rows = all
      .filter((row) => {
        // A filed reference note carries the `reference` Type for display and
        // filtering; its on-disk type stays `note` (no reclassification).
        if (requestedType && row.resource_type !== requestedType) return false;
        if (requestedTopic && !row.topics.includes(requestedTopic)) return false;
        return true;
      })
      .sort(
        (a, b) =>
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
    if (requestedTopic) {
      activeFilters.push({ field: "topic", value: requestedTopic, label: requestedTopic });
    }

    return result(STATE.SUCCESS, {
      view: "resources",
      rows,
      facets: { types, topics },
      filters: { type: requestedType, topic: requestedTopic },
      activeFilters,
      integrity: { errors },
    });
  }

  /**
   * Resources associated with one project/client/area (C6): the same working
   * collection membership as the global collection, including filed `type=note`
   * reference material. Declared associations resolve to identity and expected
   * relationship type, so a broken, ambiguous, duplicated, wrong-type, or
   * uninitialized link is reported rather than silently listed or dropped.
   * @param {{ containerPath: string }} input
   */
  async function recordResources(input) {
    const record = await env.recordState(input.containerPath);
    if (record.state !== STATE.SUCCESS) return record;
    const relationshipField =
      record.record.type === "project"
        ? "projects"
        : record.record.type === "area"
          ? "areas"
          : record.record.type === "client"
            ? "clients"
            : "contacts";
    const expectedType = expectedTypeFor(relationshipField);
    /** @type {Array<Record<string, unknown>>} */
    const errors = [];
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    const identity = await env.identityMap();
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter) continue;
      if (!isWorkingCollectionRecord(path, frontmatter)) continue;
      const kind = String(frontmatter.type || "");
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
      const readiness = await env.inspectInitialized(path, { kind, id });
      if (!readiness.ok) {
        errors.push({
          code: "uninitialized-record",
          path,
          reason: readiness.reason,
          message: "Record is not initialized: " + readiness.reason,
        });
        continue;
      }
      const declared = normalizeLinkList(frontmatter[relationshipField]);
      let related = false;
      for (const link of declared) {
        const target = await resolveAssociationTarget(link, expectedType, path);
        if (target.state === "found") {
          if (target.id === record.record.id) related = true;
        } else {
          errors.push({
            code: "unresolved-resource-association",
            path,
            link,
            field: relationshipField,
            reason: target.reason,
            message:
              "Resource association " +
              String(link) +
              " in " +
              path +
              ": " +
              associationErrorMessage(target.reason, expectedType),
          });
        }
      }
      if (!related) continue;
      rows.push(
        Object.assign(normalizeResourceRow(path, frontmatter, /** @type {any} */ (kind)), {
          relationship: "association",
        })
      );
    }
    rows.sort(
      (a, b) =>
        String(a.title || "").localeCompare(String(b.title || "")) ||
        String(a.id).localeCompare(String(b.id))
    );
    return result(STATE.SUCCESS, {
      view: "record-resources",
      record: record.record,
      rows,
      integrity: { errors },
    });
  }

  /**
   * Content-preserving area Resources panel (C7): the recognized pre-ticket-10
   * area page (its generated task-view embed directly before the record
   * marker) gains a `## Resources` section with the shared panel embed
   * immediately before that marker. Authored text, headings, and lookalike
   * embeds elsewhere in the body are preserved; any other structure is a
   * conflict, never a rewrite; and the upgrade is idempotent. The complete
   * shared area layout arrives in 11 and reuses this panel.
   */
  async function upgradeAreaPanels() {
    /** @type {Array<{ path: string, reason: string }>} */
    const conflicts = [];
    let checked = 0;
    let upgraded = 0;
    const files = await deps.vault.listMarkdownFiles();
    for (const path of files) {
      if (SYSTEM_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
      const frontmatter = await deps.vault.getFrontmatter(path);
      if (!frontmatter || frontmatter.type !== "area") continue;
      checked += 1;
      const content = await deps.vault.read(path);
      // The ticket-11 shared area layout owns the Resources tab; an area
      // already on that layout (or carrying any marked record region, which is
      // not this migration's to rewrite) must not receive a second standalone
      // panel.
      if (content.includes("![[System/Views/Area Dashboard.md]]")) continue;
      if (content.includes("<!-- demo:record-view:start -->")) continue;
      if (content.includes("![[" + RECORD_RESOURCES_VIEW + "]]")) continue;
      const id = frontmatter.id ? String(frontmatter.id) : "";
      const markerPattern = /<!-- demo-template kind=area version=1 record=([0-9a-fA-F-]{8,}) -->/;
      const marker = content.match(markerPattern);
      if (!id || !marker || marker[1] !== id) {
        conflicts.push({ path, reason: "unrecognized-area-structure" });
        continue;
      }
      // The panel belongs to the recognized pre-ticket-10 area page only: the
      // record's own generated task-view embed directly before the record
      // marker. Any other structure is user-authored (a marker-only page, or
      // authored Resources lookalikes elsewhere) and is reported, not
      // rewritten, so the ticket-11 migration sees the real shape.
      const taskEmbed =
        "!\\[\\[" +
        escapeRegExp(taskViews.recordTaskViewPath(id)) +
        "\\]\\]";
      const tail = content.slice(0, content.indexOf(marker[0]));
      if (!new RegExp(taskEmbed + "\\s*$").test(tail)) {
        conflicts.push({ path, reason: "unrecognized-area-structure" });
        continue;
      }
      const section = "## Resources\n\n![[" + RECORD_RESOURCES_VIEW + "]]\n\n";
      const next = content.replace(markerPattern, section + "$&");
      if (next === content) continue;
      await deps.vault.write(path, next);
      upgraded += 1;
      env.emit({ type: "area-resources-panel-added", path });
    }
    return result(STATE.SUCCESS, { checked, upgraded, conflicts });
  }

  return {
    create,
    getCaptureMetadata,
    collection,
    recordResources,
    upgradeAreaPanels,
    findResourceById,
  };
}

module.exports = {
  RESOURCE_TYPES,
  RESOURCE_TYPE_VALUES,
  RESOURCES_FOLDER,
  RECORD_RESOURCES_VIEW,
  isResourceType,
  resourceTypeLabel,
  normalizeTopics,
  validateResourceInput,
  planInputChanged,
  validateCapturePlan,
  normalizeResourceRow,
  createResourceFlow,
};
