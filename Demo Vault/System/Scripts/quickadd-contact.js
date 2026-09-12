/**
 * QuickAdd user script for the "Contact" choice. Collects the person's name,
 * optional company, role, email, and phone, then creates the record through the
 * shared vault runtime: the runtime owns identity, the creation-day daily link,
 * the origin link, and the planned filename; the configured QuickAdd Template
 * choice owns the file itself.
 *
 * A contact may be personal: no company is required. When launched from a
 * client page the containing company is preselected. Every prompt can be
 * cancelled without creating anything, and a failed initialization offers a
 * safe retry that reuses the same operation ID and captured input.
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

const runContact = async (params) => {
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
      notify("Contact capture is not ready yet. Reload Obsidian and try again.");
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

    const title = await quickAddApi.inputPrompt("Contact name");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Contact not created: a name is required.");
      return;
    }
    const roleInput = await quickAddApi.inputPrompt("Role (optional)", "");
    if (roleInput === null || roleInput === undefined) return; // cancelled
    const emailInput = await quickAddApi.inputPrompt("Email (optional)", "");
    if (emailInput === null || emailInput === undefined) return; // cancelled
    const phoneInput = await quickAddApi.inputPrompt("Phone (optional)", "");
    if (phoneInput === null || phoneInput === undefined) return; // cancelled

    const runtime = await window.demoVault.ensureRuntime(app);
    const options =
      typeof runtime.query === "function"
        ? await runtime.query("context-options", { sourcePath }).catch(() => null)
        : null;
    const clients = options && Array.isArray(options.clients) ? options.clients : [];

    // The containing client is used directly; otherwise choose a real client
    // record or keep the contact personal. Only an actual client-page source
    // preselects a company (a contact source with a company is still a person).
    let company =
      options && options.client && options.source && options.source.type === "client"
        ? options.client.link
        : null;
    if (!company && clients.length > 0) {
      const selection = await quickAddApi.suggester(
        ["(personal / no company)"].concat(clients.map((entry) => String(entry.title))),
        [null].concat(clients.map((entry) => entry.link)),
        "Company"
      );
      if (selection === undefined) return; // cancelled
      company = selection === null ? null : String(selection);
    }

    const fields = {
      title: trimmed,
      company,
      role: String(roleInput).trim(),
      email: String(emailInput).trim(),
      phone: String(phoneInput).trim(),
    };
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("contact", fields, context);

    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "contact-title-conflict"
    ) {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing contact", "Create a distinct contact"],
        ["open", "distinct"],
        "A contact with this name already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields.distinct = true;
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("contact", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Contact not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("contact", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Contact created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Contact still not initialized (" +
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
      notify("Contact created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Contact not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Contact not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Contact capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runContact.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runContact;
