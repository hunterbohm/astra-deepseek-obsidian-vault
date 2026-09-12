/**
 * QuickAdd user script for the "Inbox Note" choice. Collects a title, then
 * creates the loose note through the shared vault runtime: the runtime owns
 * identity, the creation-day daily link, the origin link, and the planned
 * filename; the configured QuickAdd Template choice owns the file itself.
 *
 * Every prompt can be cancelled without creating anything. A failed
 * initialization exposes the retained target and offers a safe retry that
 * reuses the same operation ID and captured input. A title collision asks
 * whether to open the existing note or capture a deliberately distinct one.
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

const runInboxNote = async (params) => {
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
      notify("Inbox note capture is not ready yet. Reload Obsidian and try again.");
      return;
    }

    // The page button passes the containing page's explicit context; the
    // active leaf is only a fallback for command-palette launches.
    const captureContext =
      typeof window.demoVault.consumeCaptureContext === "function"
        ? window.demoVault.consumeCaptureContext()
        : null;
    const activeFile = app.workspace.getActiveFile();
    const sourcePath =
      (captureContext && captureContext.sourcePath) || (activeFile ? activeFile.path : null);
    const sourceId = captureContext && captureContext.sourceId ? captureContext.sourceId : null;

    const title = await quickAddApi.inputPrompt("Note title");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Note not created: a title is required.");
      return;
    }

    const runtime = await window.demoVault.ensureRuntime(app);
    const options =
      typeof runtime.query === "function"
        ? await runtime.query("context-options", { sourcePath }).catch(() => null)
        : null;
    /** @type {Record<string, string[]>} */
    const relationships = {};
    if (options && options.project) relationships.projects = [options.project.link];
    else if (options && options.area) relationships.areas = [options.area.link];
    else if (
      options &&
      options.client &&
      options.source &&
      options.source.type === "client"
    ) {
      // Client-page capture links the company and applies the zero/one/many
      // contact rule (C6). Broken primary-contact relationships are integrity
      // failures, never inferred as no related people.
      relationships.clients = [options.client.link];
      if (
        Array.isArray(options.relatedContactsErrors) &&
        options.relatedContactsErrors.length > 0
      ) {
        notify("Note not created: this client's primary contacts could not be resolved.");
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
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let fields = Object.assign({ title: trimmed }, relationships);
    let result = await runtime.createRecord("note", fields, context);

    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "note-title-conflict"
    ) {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing note", "Create a distinct note"],
        ["open", "distinct"],
        "A note with this title already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields = Object.assign({ title: trimmed, distinct: true }, relationships);
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("note", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Note not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("note", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Inbox note created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Note still not initialized (" +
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
      notify("Inbox note created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Note not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Note not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Note capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runInboxNote.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runInboxNote;
