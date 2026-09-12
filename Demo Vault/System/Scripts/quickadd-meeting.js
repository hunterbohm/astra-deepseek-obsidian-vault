/**
 * QuickAdd user script for the "Meeting" choice. Collects the meeting title,
 * date, time, participants, and an optional project or client, then creates the
 * record through the shared vault runtime: the runtime owns identity, the
 * creation-day daily link, the origin link, the relationship resolution, and
 * the planned filename; the configured QuickAdd Template choice owns the file
 * itself.
 *
 * `starts_at` is the meeting's own local event date and time with its offset,
 * built by the shared date helpers from the device zone. It is independent of
 * the record's creation day. Every prompt can be cancelled without creating
 * anything, and a failed initialization offers a safe retry that reuses the
 * same operation ID and captured input.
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

const runMeeting = async (params) => {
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
      notify("Meeting capture is not ready yet. Reload Obsidian and try again.");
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

    const title = await quickAddApi.inputPrompt("Meeting title");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Meeting not created: a title is required.");
      return;
    }
    const dayInput = await quickAddApi.inputPrompt(
      "Date (YYYY-MM-DD)",
      runtime.today()
    );
    if (dayInput === null || dayInput === undefined) return; // cancelled
    const timeInput = await quickAddApi.inputPrompt("Time (HH:MM)", "09:00");
    if (timeInput === null || timeInput === undefined) return; // cancelled
    const startsAt = runtime.dates.timedAt(String(dayInput).trim(), String(timeInput).trim());
    if (!startsAt) {
      notify("Meeting not created: that date and time is not a valid local time.");
      return;
    }

    // Participants are optional and may be several people: a client/company
    // event can hold any number, in any combination.
    const contacts = options && Array.isArray(options.contacts) ? options.contacts : [];
    /** @type {string[]} */
    const participants = [];
    if (contacts.length > 0) {
      const remaining = contacts.slice();
      for (;;) {
        const labels =
          participants.length === 0
            ? ["(none)"].concat(remaining.map((entry) => String(entry.title)))
            : ["(done)"].concat(remaining.map((entry) => String(entry.title)));
        const values =
          participants.length === 0
            ? [null].concat(remaining.map((entry) => entry.link))
            : [null].concat(remaining.map((entry) => entry.link));
        const selection = await quickAddApi.suggester(
          labels,
          values,
          participants.length === 0 ? "Participants" : "Add another participant"
        );
        if (selection === undefined) return; // cancelled
        if (selection === null) break;
        participants.push(String(selection));
        const index = remaining.findIndex((entry) => String(entry.link) === String(selection));
        if (index >= 0) remaining.splice(index, 1);
        if (remaining.length === 0) break;
      }
    }

    // Optional project or client. A source project page supplies its own
    // project; a source client page supplies the client and restricts the
    // project choices to that company's projects.
    /** @type {string[]} */
    let projects = [];
    /** @type {string | null} */
    let client = null;
    if (sourceType === "project" && options.project && options.project.link) {
      projects = [String(options.project.link)];
    } else {
      const projectChoices = options && Array.isArray(options.projects) ? options.projects : [];
      if (sourceType === "client" && options.client && options.client.link) {
        client = String(options.client.link);
      }
      if (projectChoices.length > 0) {
        const selection = await quickAddApi.suggester(
          ["(no project)"].concat(projectChoices.map((entry) => String(entry.title))),
          [null].concat(projectChoices.map((entry) => entry.link)),
          "Project"
        );
        if (selection === undefined) return; // cancelled
        if (selection !== null) projects = [String(selection)];
      }
      if (projects.length === 0 && !client) {
        const clientChoices = options && Array.isArray(options.clients) ? options.clients : [];
        if (clientChoices.length > 0) {
          const selection = await quickAddApi.suggester(
            ["(no client)"].concat(clientChoices.map((entry) => String(entry.title))),
            [null].concat(clientChoices.map((entry) => entry.link)),
            "Client"
          );
          if (selection === undefined) return; // cancelled
          if (selection !== null) client = String(selection);
        }
      }
    }

    const fields = {
      title: trimmed,
      starts_at: startsAt,
      participants,
      projects,
      client,
    };
    const context = { sourcePath, sourceId, operationId: runtime.newOperationId() };
    let result = await runtime.createRecord("meeting", fields, context);

    if (result.state === "conflict" && result.error && result.error.code === "meeting-title-conflict") {
      const existingPath =
        result.existingPath || (result.error && result.error.existingPath) || null;
      const selection = await quickAddApi.suggester(
        ["Open the existing meeting", "Create a distinct meeting"],
        ["open", "distinct"],
        "A meeting with this title already exists"
      );
      if (selection === "open") {
        if (existingPath) await openFile(existingPath);
        return;
      }
      if (selection !== "distinct") return; // cancelled
      fields.distinct = true;
      context.operationId = runtime.newOperationId();
      result = await runtime.createRecord("meeting", fields, context);
    }

    if (result.state === "initialization-incomplete") {
      const target =
        result.path || (result.error && result.error.target) || "(unknown target)";
      notify("Meeting not fully initialized at " + target + ".");
      const retry =
        typeof quickAddApi.yesNoPrompt === "function"
          ? await quickAddApi.yesNoPrompt(
              "Retry initialization?",
              "The incomplete record is kept in place."
            )
          : false;
      if (retry) {
        result = await runtime.createRecord("meeting", fields, context); // same operation ID and input
        if (result.state === "success") {
          notify("Meeting created: " + String(result.title || "").trim());
          if (result.path) await openFile(result.path);
        } else {
          notify(
            "Meeting still not initialized (" +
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
      notify("Meeting created: " + String(result.title || "").trim());
      if (result.path) await openFile(result.path);
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Meeting not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Meeting not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Meeting capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runMeeting.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runMeeting;
