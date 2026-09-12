/**
 * QuickAdd user script for the "Daily" choice. Opens the day's record through
 * the shared vault runtime: today is created by Periodic Notes and an existing
 * day is opened unchanged. Other days are never created through this choice;
 * an explicit page context can open an existing date, and a missing
 * non-current day remains unavailable.
 *
 * Every prompt can be cancelled without creating anything. A failed
 * initialization exposes the retained target and offers a safe retry that
 * reuses the same operation ID and captured input, so no duplicate record can
 * be produced and no input is lost.
 */

const PROMPT_CANCELLED_MESSAGE = "Input cancelled by user";

/**
 * QuickAdd throws `UserCancelError` (name inherited as "MacroAbortError") from
 * every prompt the user dismisses with Escape/Cancel. Dismissal is a normal
 * cancellation, not a failure.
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

const runDaily = async (params) => {
  const app = params.app;
  const quickAddApi = params.quickAddApi;
  const NoticeCtor =
    (params.obsidian && params.obsidian.Notice) || window.Notice || null;
  const notify = (message) => {
    if (NoticeCtor) new NoticeCtor(message);
    else console.warn("[demo]", message);
  };

  try {
    if (!window.demoVault || typeof window.demoVault.ensureRuntime !== "function") {
      notify("Daily note is not ready yet. Reload Obsidian and try again.");
      return;
    }

    // Page controls pass the explicit target day; command-palette launches
    // (no context) mean today.
    const captureContext =
      typeof window.demoVault.consumeCaptureContext === "function"
        ? window.demoVault.consumeCaptureContext()
        : null;
    const runtime = await window.demoVault.ensureRuntime(app);
    const day =
      captureContext && captureContext.periodKind === "daily" && captureContext.periodDay
        ? String(captureContext.periodDay)
        : runtime.today();
    const context = { operationId: runtime.newOperationId() };

    let result = await runtime.openPeriod("daily", day, context);
    if (result.state === "initialization-incomplete") {
      const target = result.path || "(unknown target)";
      notify("Daily note not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        // Same operation ID and input: the original target is inspected first.
        result = await runtime.openPeriod("daily", day, context);
        if (result.state === "success") {
          notify("Daily note: " + String(result.path).split("/").pop());
        } else {
          notify(
            "Daily note still not initialized (" +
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
      notify("Daily note: " + String(result.path).split("/").pop());
      return;
    }
    if (result.state === "non-current-period-unavailable") {
      notify("No daily note exists for " + day + ".");
      return;
    }
    notify(
      "Daily note not opened (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      return;
    }
    notify("Daily note failed: " + (error && error.message ? error.message : String(error)));
  }
};

runDaily.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runDaily;
