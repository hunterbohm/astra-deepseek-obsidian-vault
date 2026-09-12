/**
 * QuickAdd user script for the "Client" choice. Collects the company name,
 * optional website, and optional primary contacts, then creates the record
 * through the shared vault runtime: the runtime owns identity, the
 * creation-day daily link, the origin link, and the planned filename; the
 * configured QuickAdd Template choice owns the file itself.
 *
 * Every prompt can be cancelled without creating anything. A failed
 * initialization exposes the retained target and offers a safe retry that
 * reuses the same operation ID and captured input. Primary contacts are picked
 * from existing contact records; no person is required.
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

const runClient = async (params) => {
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
      notify("Client capture is not ready yet. Reload Obsidian and try again.");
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

    const title = await quickAddApi.inputPrompt("Client name");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Client not created: a name is required.");
      return;
    }
    const websiteInput = await quickAddApi.inputPrompt(
      "Website (optional)",
      ""
    );
    if (websiteInput === null || websiteInput === undefined) return; // cancelled

    const runtime = await window.demoVault.ensureRuntime(app);
    const options =
      typeof runtime.query === "function"
        ? await runtime.query("context-options", { sourcePath }).catch(() => null)
        : null;
    const contacts = options && Array.isArray(options.contacts) ? options.contacts : [];

    /** @type {string[]} */
    const primaryContacts = [];
    if (contacts.length > 0) {
      const remaining = contacts.slice();
      for (;;) {
        const labels =
          primaryContacts.length === 0
            ? ["(none)"].concat(remaining.map((entry) => String(entry.title)))
            : remaining.map((entry) => String(entry.title));
        const values =
          primaryContacts.length === 0
            ? [null].concat(remaining.map((entry) => entry.link))
            : remaining.map((entry) => entry.link);
        const selection = await quickAddApi.suggester(
          labels,
          values,
          primaryContacts.length === 0 ? "Primary contacts" : "Add another primary contact"
        );
        if (selection === undefined) return; // cancelled
        if (selection === null) break; // none
        primaryContacts.push(String(selection));
        const index = remaining.findIndex((entry) => String(entry.link) === String(selection));
        if (index >= 0) remaining.splice(index, 1);
        if (remaining.length === 0) break;
        const more =
          typeof quickAddApi.yesNoPrompt === "function"
            ? await quickAddApi.yesNoPrompt("Add another primary contact?", "")
            : false;
        if (more !== true) break;
      }
    }

    const fields = {
      title: trimmed,
      website: String(websiteInput).trim(),
      primary_contacts: primaryContacts,
    };
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("client", fields, context);

    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "client-title-conflict"
    ) {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing client", "Create a distinct client"],
        ["open", "distinct"],
        "A client with this name already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields.distinct = true;
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("client", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Client not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("client", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Client created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Client still not initialized (" +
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
      notify("Client created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Client not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Client not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Client capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runClient.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runClient;
