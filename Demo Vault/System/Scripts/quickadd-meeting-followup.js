/**
 * QuickAdd user script for the "Meeting Follow-up" choice. Creates one
 * TaskNote linked to the meeting it was launched from: the shared workflow
 * derives the meeting link from the source record, carries the meeting's
 * project or client context, and includes the meeting's participants as
 * involved people. The follow-up's own scheduled date is independent of the
 * meeting's event date.
 *
 * Every prompt can be cancelled without creating anything, and a failed
 * initialization offers a safe retry that reuses the same operation ID and
 * captured input.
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

const runMeetingFollowUp = async (params) => {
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
      notify("Follow-up capture is not ready yet. Reload Obsidian and try again.");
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
    const sourceType =
      options && options.source && options.source.type ? String(options.source.type) : null;
    if (sourceType !== "meeting") {
      notify("Follow-up not created: open a meeting page first.");
      return;
    }

    const title = await quickAddApi.inputPrompt("Follow-up title");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Follow-up not created: a title is required.");
      return;
    }

    const scheduleInput = await quickAddApi.inputPrompt(
      "Scheduled date (YYYY-MM-DD, today, tomorrow — or leave empty)",
      "today"
    );
    if (scheduleInput === null || scheduleInput === undefined) return; // cancelled
    const rawSchedule = String(scheduleInput).trim().toLowerCase();
    /** @type {string | null} */
    let scheduled = null;
    if (rawSchedule === "today") {
      scheduled = runtime.today();
    } else if (rawSchedule === "tomorrow") {
      scheduled = runtime.dates.addDays(runtime.today(), 1);
    } else if (rawSchedule) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawSchedule) || !runtime.dates.parseDay(rawSchedule)) {
        notify("Follow-up not created: use a date like 2026-09-11.");
        return;
      }
      scheduled = rawSchedule;
    }

    const fields = { title: trimmed, scheduled };
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("task", fields, context);

    if (result.state === "initialization-incomplete") {
      const target = result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Follow-up not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("task", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Follow-up created: " + String(result.path).split("/").pop());
        } else {
          notify(
            "Follow-up still not initialized (" +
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
      notify("Follow-up created: " + String(result.path).split("/").pop());
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Follow-up not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Follow-up not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Follow-up capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runMeetingFollowUp.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runMeetingFollowUp;
