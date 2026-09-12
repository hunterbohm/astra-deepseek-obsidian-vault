/**
 * QuickAdd user script for the "Project" choice. Collects the outcome,
 * completion criteria, primary area, and one of the six statuses, then creates
 * the record through the shared vault runtime: the runtime owns identity, the
 * reserved (null) client slot, the creation-day daily link, the origin link,
 * and the planned filename; the configured QuickAdd Template choice owns the
 * file itself.
 *
 * When launched from an area page the containing area is used directly.
 * Every prompt can be cancelled without creating anything. A failed
 * initialization exposes the retained target and offers a safe retry that
 * reuses the same operation ID and captured input.
 */

const PROMPT_CANCELLED_MESSAGE = "Input cancelled by user";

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

const runProject = async (params) => {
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
      notify("Project capture is not ready yet. Reload Obsidian and try again.");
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

    const runtime = await window.demoVault.ensureRuntime(app);
    const options =
      typeof runtime.query === "function"
        ? await runtime.query("context-options", { sourcePath }).catch(() => null)
        : null;
    const availableAreas = options && Array.isArray(options.areas) ? options.areas : [];
    if (availableAreas.length === 0) {
      notify("Project not created: no area records exist.");
      return;
    }

    const title = await quickAddApi.inputPrompt("Project title");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Project not created: a title is required.");
      return;
    }

    const outcomeInput = await quickAddApi.inputPrompt(
      "Outcome (what does done look like?)",
      ""
    );
    if (outcomeInput === null || outcomeInput === undefined) return; // cancelled
    const completionInput = await quickAddApi.inputPrompt(
      "Completion criteria",
      ""
    );
    if (completionInput === null || completionInput === undefined) return; // cancelled

    // Contextual prefill: a project captured from a client page belongs to
    // that company and the Clients area; a project captured from a non-Clients
    // area page stays area-owned. Otherwise choose a real client (forcing the
    // Clients area) or a primary area.
    const areas = options && Array.isArray(options.areas) ? options.areas : [];
    const clients = options && Array.isArray(options.clients) ? options.clients : [];
    const clientsArea = areas.find((entry) => String(entry.area_key || "") === "clients") || null;
    const sourceArea = options && options.area ? options.area : null;
    const sourceClient =
      options && options.client && options.source && options.source.type === "client"
        ? options.client
        : null;
    /** @type {string | null} */
    let area = sourceArea ? sourceArea.link : null;
    /** @type {string | null} */
    let client = sourceClient ? sourceClient.link : null;
    /** @type {Record<string, any> | null} */
    let clientRow = sourceClient || null;
    /** @type {Array<Record<string, any>> | null} */
    let relatedContacts =
      sourceClient && options && Array.isArray(options.relatedContacts)
        ? options.relatedContacts
        : null;
    /** @type {Array<Record<string, any>>} */
    let relatedContactsErrors =
      sourceClient && options && Array.isArray(options.relatedContactsErrors)
        ? options.relatedContactsErrors
        : [];
    if (!client && clients.length > 0 && (!sourceArea || String(sourceArea.area_key || "") === "clients")) {
      const selection = await quickAddApi.suggester(
        ["(no client)"].concat(clients.map((entry) => String(entry.title))),
        [null].concat(clients.map((entry) => entry.link)),
        "Client"
      );
      if (selection === undefined) return; // cancelled
      if (selection !== null) {
        clientRow = clients.find((entry) => entry.link === selection) || null;
        client = clientRow ? clientRow.link : String(selection);
      }
    }
    if (client) {
      // Client projects belong to the Clients area (CONTEXT/C6).
      if (!clientsArea) {
        notify("Project not created: the Clients area record is missing.");
        return;
      }
      area = clientsArea.link;
      if (relatedContacts === null && clientRow && clientRow.path && typeof runtime.query === "function") {
        const clientOptions = await runtime
          .query("context-options", { sourcePath: clientRow.path })
          .catch(() => null);
        relatedContactsErrors =
          clientOptions && Array.isArray(clientOptions.relatedContactsErrors)
            ? clientOptions.relatedContactsErrors
            : [];
        relatedContacts =
          clientOptions && Array.isArray(clientOptions.relatedContacts)
            ? clientOptions.relatedContacts
            : [];
      }
      // Broken primary-contact relationships must never be inferred as "no
      // related people": surface the integrity failure instead of dispatching.
      if (relatedContactsErrors.length > 0) {
        notify("Project not created: this client's primary contacts could not be resolved.");
        return;
      }
    }
    if (!area) {
      const selection = await quickAddApi.suggester(
        areas.map((entry) => String(entry.title)),
        areas.map((entry) => entry.link),
        "Primary area"
      );
      if (selection === undefined || selection === null) return; // cancelled
      area = selection;
    }

    // Client-page creation applies the zero/one/many contact rule (C6).
    let contacts = null;
    if (client && relatedContacts && relatedContacts.length > 0) {
      const pick =
        window.demoVault && typeof window.demoVault.pickContacts === "function"
          ? window.demoVault.pickContacts
          : null;
      if (pick) {
        const picked = await pick(quickAddApi, relatedContacts);
        if (picked.cancelled) return; // cancelled
        contacts = picked.contacts;
      }
    }

    const statuses = [
      ["Active", "active"],
      ["Planned", "planned"],
      ["On Hold", "on-hold"],
      ["Someday/Maybe", "someday"],
      ["Completed", "completed"],
      ["Cancelled", "cancelled"],
    ];
    const statusChoice = await quickAddApi.suggester(
      statuses.map((entry) => entry[0]),
      statuses.map((entry) => entry[1]),
      "Status"
    );
    if (statusChoice === undefined || statusChoice === null) return; // cancelled

    const fields = {
      title: trimmed,
      outcome: String(outcomeInput).trim(),
      completion_criteria: String(completionInput).trim(),
      area,
      status: statusChoice,
    };
    if (client) fields.client = client;
    if (contacts && contacts.length > 0) fields.contacts = contacts;
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("project", fields, context);

    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "project-title-conflict"
    ) {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing project", "Create a distinct project"],
        ["open", "distinct"],
        "A project with this title already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields.distinct = true;
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("project", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Project not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("project", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Project created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Project still not initialized (" +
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
      notify("Project created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Project not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Project not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Project capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runProject.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runProject;
