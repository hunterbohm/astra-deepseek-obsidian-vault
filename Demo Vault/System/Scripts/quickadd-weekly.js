/**
 * QuickAdd user script for the "Weekly" choice. Opens the Sunday-based weekly
 * record through the shared vault runtime: the current week is created by
 * Periodic Notes and an existing week is opened unchanged. Other weeks are
 * never created through this choice.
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

const runWeekly = async (params) => {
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
      notify("Weekly note is not ready yet. Reload Obsidian and try again.");
      return;
    }

    // Page controls pass the explicit target period; command-palette launches
    // (no context) mean This Week.
    const captureContext =
      typeof window.demoVault.consumeCaptureContext === "function"
        ? window.demoVault.consumeCaptureContext()
        : null;
    const runtime = await window.demoVault.ensureRuntime(app);
    const day =
      captureContext && captureContext.periodKind === "weekly" && captureContext.periodDay
        ? String(captureContext.periodDay)
        : runtime.today();
    const context = { operationId: runtime.newOperationId() };

    let result = await runtime.openPeriod("weekly", day, context);
    if (result.state === "initialization-incomplete") {
      const target = result.path || "(unknown target)";
      notify("Weekly note not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        // Same operation ID and input: the original target is inspected first.
        result = await runtime.openPeriod("weekly", day, context);
        if (result.state === "success") {
          notify("Weekly note: " + String(result.path).split("/").pop());
        } else {
          notify(
            "Weekly note still not initialized (" +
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
      notify("Weekly note: " + String(result.path).split("/").pop());
      return;
    }
    if (result.state === "non-current-period-unavailable") {
      notify("No weekly note exists for " + runtime.dates.formatWeekRange(day) + ".");
      return;
    }
    notify(
      "Weekly note not opened (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      return;
    }
    notify("Weekly note failed: " + (error && error.message ? error.message : String(error)));
  }
};

runWeekly.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runWeekly;
