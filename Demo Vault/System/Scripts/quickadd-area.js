/**
 * QuickAdd user script for the "Area" choice. Collects the area name, then
 * creates the record through the shared vault runtime: the runtime owns
 * identity, the unique area key, the creation-day daily link, the origin
 * link, and the planned filename; the configured QuickAdd Template choice
 * owns the file itself.
 *
 * Every prompt can be cancelled without creating anything. A failed
 * initialization exposes the retained target and offers a safe retry that
 * reuses the same operation ID and captured input. A name collision asks
 * whether to open the existing area or create a deliberately distinct one.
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

const runArea = async (params) => {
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
      notify("Area capture is not ready yet. Reload Obsidian and try again.");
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

    const title = await quickAddApi.inputPrompt("Area name", "Health");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Area not created: a name is required.");
      return;
    }

    const runtime = await window.demoVault.ensureRuntime(app);
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let fields = { title: trimmed };
    let result = await runtime.createRecord("area", fields, context);

    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "area-title-conflict"
    ) {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing area", "Create a distinct area"],
        ["open", "distinct"],
        "An area with this name already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields = { title: trimmed, distinct: true };
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("area", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Area not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("area", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Area created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Area still not initialized (" +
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
      notify("Area created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Area not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Area not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Area capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runArea.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runArea;
