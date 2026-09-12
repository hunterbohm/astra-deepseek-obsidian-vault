/**
 * QuickAdd user script for the "Resource" choice. Collects a title, a Type
 * from the single five-value picker, optional Topics and URL, and optional
 * area/project/client associations, then creates the record through the shared
 * vault runtime: the runtime owns identity, the creation-day daily link, the
 * origin link, strict association resolution, and the planned filename; the
 * configured QuickAdd Template choice owns the file itself.
 *
 * A client-page launch links that company and applies the shared zero/one/many
 * contact rule; a project/area/contact launch links that source record. Every
 * prompt can be cancelled without creating anything. A failed initialization
 * exposes the retained target and offers a safe retry that reuses the same
 * operation ID and captured input.
 */

const PROMPT_CANCELLED_MESSAGE = "Input cancelled by user";

/** The single Type picker for the one Resource template (contract C7). */
const RESOURCE_TYPE_OPTIONS = [
  { value: "book", label: "Book" },
  { value: "article", label: "Article" },
  { value: "video", label: "Video" },
  { value: "document", label: "Document" },
  { value: "reference", label: "Reference" },
];

/**
 * QuickAdd throws `UserCancelError` (name inherited as "MacroAbortError") from
 * every prompt the user dismisses with Escape/Cancel. Dismissal is a normal
 * cancellation, not a failure: no record may be created and no error notice is
 * shown.
 * @param {unknown} error
 * @returns {boolean}
 */
function isQuickAddCancellation(error) {
  if (!error || typeof error !== "object") return false;
  const candidate = /** @type {{ name?: unknown, message?: unknown, constructor?: { name?: string } }} */ (error);
  const name = String(candidate.name || (candidate.constructor && candidate.constructor.name) || "");
  const message = String(candidate.message || "");
  if (name === "MacroAbortError" || name === "UserCancelError") return true;
  return message === PROMPT_CANCELLED_MESSAGE;
}

/**
 * Comma-separated topics to a normalized list; empty entries are dropped.
 * @param {unknown} value
 * @returns {string[]}
 */
function parseTopics(value) {
  return String(value == null ? "" : value)
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

const runResource = async (params) => {
  const app = params.app;
  const quickAddApi = params.quickAddApi;
  const NoticeCtor =
    (params.obsidian && params.obsidian.Notice) || window.Notice || null;
  const notify = (message) => {
    if (NoticeCtor) new NoticeCtor(message);
    else console.warn("[demo]", message);
  };
  const openFile = async (path) => {
    try {
      const file = app.vault.getAbstractFileByPath(path);
      if (file) await app.workspace.getLeaf(false).openFile(file);
    } catch (error) {
      // Opening is a convenience; the created record itself is already durable.
    }
  };

  try {
    if (!window.demoVault || typeof window.demoVault.ensureRuntime !== "function") {
      notify("Resource capture is not ready yet. Reload Obsidian and try again.");
      return;
    }

    const captureContext =
      typeof window.demoVault.consumeCaptureContext === "function"
        ? window.demoVault.consumeCaptureContext()
        : null;
    const activeFile = app.workspace.getActiveFile();
    const sourcePath =
      (captureContext && captureContext.sourcePath) || (activeFile ? activeFile.path : null);
    const sourceId = captureContext && captureContext.sourceId ? captureContext.sourceId : null;

    const title = await quickAddApi.inputPrompt("Resource title");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Resource not created: a title is required.");
      return;
    }

    const typeSelection = await quickAddApi.suggester(
      RESOURCE_TYPE_OPTIONS.map((option) => option.label),
      RESOURCE_TYPE_OPTIONS.map((option) => option.value),
      "Resource type"
    );
    if (typeSelection === undefined || typeSelection === null) return; // cancelled

    const topicsInput = await quickAddApi.inputPrompt("Topics (comma separated, optional)", "");
    if (topicsInput === null || topicsInput === undefined) return; // cancelled
    const urlInput = await quickAddApi.inputPrompt("URL (optional)", "");
    if (urlInput === null || urlInput === undefined) return; // cancelled

    const runtime = await window.demoVault.ensureRuntime(app);
    const options =
      typeof runtime.query === "function"
        ? // Unscoped: a resource's area/project/client links are independent of
          // task/project ownership, so the picker offers every working record
          // while the source still supplies the defaults above.
          await runtime
            .query("context-options", { sourcePath, unscoped: true })
            .catch(() => null)
        : null;

    /** @type {Record<string, string[]>} */
    const relationships = {};
    if (options && options.project) {
      relationships.projects = [options.project.link];
    } else if (options && options.area) {
      relationships.areas = [options.area.link];
    } else if (
      options &&
      options.client &&
      options.source &&
      options.source.type === "client"
    ) {
      // Client-page launch: link the company and apply the zero/one/many
      // contact rule. Broken primary-contact relationships are integrity
      // failures, never inferred as no related people.
      relationships.clients = [options.client.link];
      if (
        Array.isArray(options.relatedContactsErrors) &&
        options.relatedContactsErrors.length > 0
      ) {
        notify("Resource not created: this client's primary contacts could not be resolved.");
        return;
      }
      const related = Array.isArray(options.relatedContacts) ? options.relatedContacts : [];
      const pick =
        window.demoVault && typeof window.demoVault.pickContacts === "function"
          ? window.demoVault.pickContacts
          : null;
      if (pick && related.length > 0) {
        const picked = await pick(quickAddApi, related);
        if (picked.cancelled) return; // cancelled
        if (picked.contacts.length > 0) relationships.contacts = picked.contacts;
      }
    }

    // Optional independent area/project/client links. Any number may be added;
    // no single project ownership is forced onto the resource (C6).
    /** @type {Array<{ field: string, link: string, label: string }>} */
    const candidates = [];
    const addCandidates = (rows, field, prefix) => {
      for (const row of rows || []) {
        if (!row || !row.link) continue;
        candidates.push({
          field,
          link: String(row.link),
          label: prefix + String(row.title || row.link),
        });
      }
    };
    addCandidates(options && options.areas, "areas", "Area \u00b7 ");
    addCandidates(options && options.projects, "projects", "Project \u00b7 ");
    addCandidates(options && options.clients, "clients", "Client \u00b7 ");
    for (;;) {
      const remaining = candidates.filter(
        (candidate) => !(relationships[candidate.field] || []).includes(candidate.link)
      );
      if (remaining.length === 0) break;
      const labels = ["(done)"].concat(remaining.map((candidate) => candidate.label));
      const values = [null].concat(
        remaining.map((candidate) => candidate.field + "\u0000" + candidate.link)
      );
      const selection = await quickAddApi.suggester(labels, values, "Add related records");
      if (selection === undefined) return; // cancelled
      if (selection === null) break;
      const [field, link] = String(selection).split("\u0000");
      relationships[field] = (relationships[field] || []).concat(link);
    }

    /** @type {Record<string, any>} */
    const fields = Object.assign(
      {
        title: trimmed,
        resource_type: String(typeSelection),
        topics: parseTopics(topicsInput),
        url: String(urlInput).trim(),
      },
      relationships
    );
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("resource", fields, context);

    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "resource-title-conflict"
    ) {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing record", "Create a distinct resource"],
        ["open", "distinct"],
        "A record with this title already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields.distinct = true;
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("resource", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Resource not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("resource", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Resource created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Resource still not initialized (" +
              result.state +
              ") at " +
              (result.path || target) +
              ". It was left in place for repair."
          );
        }
      }
      return;
    }
    if (result.state === "success") {
      notify("Resource created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Resource not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Resource not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Resource capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runResource.isQuickAddCancellation = isQuickAddCancellation;
runResource.parseTopics = parseTopics;
runResource.RESOURCE_TYPE_OPTIONS = RESOURCE_TYPE_OPTIONS;
module.exports = runResource;
