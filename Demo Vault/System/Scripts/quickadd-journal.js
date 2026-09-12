/**
 * QuickAdd user script for the "Journal Fragment" choice. Stream-of-
 * consciousness capture asks no planning questions: the fragment is created
 * through the shared vault runtime with a timestamped title derived from the
 * captured clock, the creation-day daily link, and the origin link, then
 * opened for free writing and linking.
 *
 * A failed initialization exposes the retained target and offers a safe retry
 * that reuses the same operation ID and captured input.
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

const runJournal = async (params) => {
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
      notify("Journal capture is not ready yet. Reload Obsidian and try again.");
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
        notify(
          "Journal fragment not created: this client's primary contacts could not be resolved."
        );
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
    const fields = Object.assign({}, relationships);
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("journal", fields, context);

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Journal fragment not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("journal", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Journal fragment created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Journal fragment still not initialized (" +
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
      notify("Journal fragment created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Journal fragment not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Journal fragment not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Journal capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runJournal.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runJournal;
