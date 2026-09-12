/**
 * QuickAdd user script for the "Task" choice. Collects capture input, then
 * creates the task through the shared vault runtime (TaskNotes owns the task
 * file; the runtime owns identity, the daily link, and the final filename).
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

const runTask = async (params) => {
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
      notify("Task capture is not ready yet. Reload Obsidian and try again.");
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

    const title = await quickAddApi.inputPrompt("Task title");
    if (title === null || title === undefined) return; // cancelled
    const trimmed = String(title).trim();
    if (!trimmed) {
      notify("Task not created: a title is required.");
      return;
    }

    const scheduleInput = await quickAddApi.inputPrompt(
      "Scheduled date (YYYY-MM-DD, today, tomorrow — or leave empty)",
      "today"
    );
    if (scheduleInput === null || scheduleInput === undefined) return; // cancelled
    const rawSchedule = String(scheduleInput).trim().toLowerCase();
    let scheduled = null;
    if (rawSchedule === "today") {
      scheduled = window.moment().format("YYYY-MM-DD");
    } else if (rawSchedule === "tomorrow") {
      scheduled = window.moment().add(1, "day").format("YYYY-MM-DD");
    } else if (rawSchedule) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawSchedule)) {
        notify("Task not created: use a date like 2026-09-11.");
        return;
      }
      scheduled = rawSchedule;
    }

    const recurrenceOptions = [
      ["None", "none"],
      ["Daily", "FREQ=DAILY"],
      ["Weekly", "FREQ=WEEKLY"],
      ["Monthly", "FREQ=MONTHLY"],
      ["Yearly", "FREQ=YEARLY"],
    ];
    const recurrenceChoice = await quickAddApi.suggester(
      recurrenceOptions.map((entry) => entry[0]),
      recurrenceOptions.map((entry) => entry[1]),
      "Repeats"
    );
    if (recurrenceChoice === undefined || recurrenceChoice === null) return; // cancelled
    const recurrence = recurrenceChoice === "none" ? null : recurrenceChoice;
    if (recurrence && !scheduled) {
      notify("A recurring task needs a scheduled date.");
      return;
    }

    const statuses = [
      ["Auto (Ready when dated, otherwise Inbox)", "auto"],
      ["Inbox", "inbox"],
      ["Ready", "ready"],
      ["Planned", "planned"],
      ["In Progress", "in-progress"],
      ["Waiting", "waiting"],
      ["Someday/Maybe", "someday"],
    ];
    const statusChoice = await quickAddApi.suggester(
      statuses.map((entry) => entry[0]),
      statuses.map((entry) => entry[1]),
      "Status"
    );
    if (statusChoice === undefined || statusChoice === null) return; // cancelled
    const status = statusChoice === "auto" ? null : statusChoice;

    const runtime = await window.demoVault.ensureRuntime(app);
    const options =
      typeof runtime.query === "function"
        ? await runtime.query("context-options", { sourcePath }).catch(() => null)
        : null;
    // Broken primary-contact relationships must never be inferred as "no
    // related people": surface the integrity failure instead of dispatching.
    if (
      options &&
      options.source &&
      options.source.type === "client" &&
      Array.isArray(options.relatedContactsErrors) &&
      options.relatedContactsErrors.length > 0
    ) {
      notify("Task not created: this client's primary contacts could not be resolved.");
      return;
    }

    // Contextual prefill: a task captured from a project page uses that
    // project; from an area page the project choices are restricted to that
    // area. The shared workflow enforces the same restriction.
    /** @type {string | null} */
    let project = options && options.project ? options.project.link : null;
    if (!project) {
      const candidates = ((options && options.projects) || []).filter((entry) => {
        if (options.area && entry.area) return entry.area === options.area.link;
        return true;
      });
      if (candidates.length > 0) {
        const selection = await quickAddApi.suggester(
          ["(none)"].concat(
            candidates.map((entry) =>
              String(entry.title) + (entry.statusLabel ? " \u00b7 " + entry.statusLabel : "")
            )
          ),
          [null].concat(candidates.map((entry) => entry.link)),
          "Project"
        );
        if (selection === undefined) return; // cancelled
        project = selection;
      }
    }

    // Client context applies the zero/one/many contact rule whether or not a
    // project is selected: a project task still records involved people (C2).
    // The source type is read from the source record itself; a contact with a
    // company stays a contact source with the company as a related default.
    const sourceClient =
      options && options.client && options.source && options.source.type === "client"
        ? options.client
        : null;
    /** @type {string | null} */
    let area = null;
    /** @type {string | null} */
    let client = sourceClient ? sourceClient.link : null;
    /** @type {Record<string, any> | null} */
    let clientRow = sourceClient || null;
    /** @type {Array<string> | null} */
    let contacts = null;
    if (!project) {
      if (
        !client &&
        !(options && options.contact) &&
        !(options && options.area)
      ) {
        const clients = (options && options.clients) || [];
        if (clients.length > 0) {
          const selection = await quickAddApi.suggester(
            ["(none)"].concat(clients.map((entry) => String(entry.title))),
            [null].concat(clients.map((entry) => entry.link)),
            "Client"
          );
          if (selection === undefined) return; // cancelled
          if (selection !== null) {
            client = String(selection);
            clientRow = clients.find((entry) => entry.link === selection) || null;
          }
        }
        if (!client) {
          const areas = (options && options.areas) || [];
          if (areas.length > 0) {
            const selection = await quickAddApi.suggester(
              ["(none)"].concat(areas.map((entry) => String(entry.title))),
              [null].concat(areas.map((entry) => entry.link)),
              "Area"
            );
            if (selection === undefined) return; // cancelled
            area = selection;
          }
        }
      } else if (!client && options && options.area) {
        // A task captured from the Clients area offers standalone client
        // selection (client implies Clients); other area pages keep their
        // area restriction.
        const sourceAreaIsClients =
          String(options.area.area_key || "") === "clients";
        const areaClients = (options && options.clients) || [];
        if (sourceAreaIsClients && areaClients.length > 0) {
          const selection = await quickAddApi.suggester(
            ["(no client)"].concat(areaClients.map((entry) => String(entry.title))),
            [null].concat(areaClients.map((entry) => entry.link)),
            "Client"
          );
          if (selection === undefined) return; // cancelled
          if (selection !== null) {
            client = String(selection);
            clientRow = areaClients.find((entry) => entry.link === selection) || null;
          } else {
            area = options.area.link;
          }
        } else {
          area = options.area.link;
        }
      }
      // A contact-page source keeps that person through the shared workflow;
      // no company is invented for a personal contact (round 13 rule).
    }
    if (client && clientRow) {
      const pick =
        window.demoVault && typeof window.demoVault.pickContacts === "function"
          ? window.demoVault.pickContacts
          : null;
      /** @type {Array<Record<string, any>> | null} */
      let related = sourceClient
        ? Array.isArray(options.relatedContacts)
          ? options.relatedContacts
          : []
        : null;
      if (!sourceClient && typeof runtime.query === "function" && clientRow.path) {
        const clientOptions = await runtime
          .query("context-options", { sourcePath: clientRow.path })
          .catch(() => null);
        if (
          clientOptions &&
          Array.isArray(clientOptions.relatedContactsErrors) &&
          clientOptions.relatedContactsErrors.length > 0
        ) {
          notify("Task not created: this client's primary contacts could not be resolved.");
          return;
        }
        related =
          clientOptions && Array.isArray(clientOptions.relatedContacts)
            ? clientOptions.relatedContacts
            : [];
      }
      if (pick && related && related.length > 0) {
        const picked = await pick(quickAddApi, related);
        if (picked.cancelled) return; // cancelled
        if (picked.contacts.length > 0) contacts = picked.contacts;
      }
    }

    const operationId = runtime.newOperationId();
    const fields = {
      title: trimmed,
      scheduled,
      status,
      recurrence,
      projects: project ? [project] : null,
      area: project ? null : area,
    };
    if (!project && client) fields.client = client;
    if (contacts && contacts.length > 0) fields.contacts = contacts;
    const context = { sourcePath, sourceId, operationId };

    let result = await runtime.createRecord("task", fields, context);
    if (result.state === "initialization-incomplete") {
      const target = result.path || result.error && result.error.target || "(unknown target)";
      notify("Task not fully initialized at " + target + ".");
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
          notify("Task initialized: " + String(result.path).split("/").pop());
        } else {
          notify(
            "Task still not initialized (" +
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
      notify("Task created: " + String(result.path).split("/").pop());
      return;
    }
    if (result.state === "validation-error") {
      notify(
        "Task not created: " +
          ((result.errors && result.errors[0] && result.errors[0].message) || "invalid input")
      );
      return;
    }
    notify(
      "Task not created (" +
        result.state +
        ")" +
        (result.error && result.error.message ? ": " + result.error.message : "")
    );
  } catch (error) {
    if (isQuickAddCancellation(error)) {
      // The user dismissed a prompt: normal cancellation, nothing created.
      return;
    }
    notify("Task capture failed: " + (error && error.message ? error.message : String(error)));
  }
};

runTask.isQuickAddCancellation = isQuickAddCancellation;
module.exports = runTask;
