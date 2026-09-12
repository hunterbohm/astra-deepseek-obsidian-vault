// Shared task-list composition (dataview custom view, loaded with dv.view).
//
// Approved C3/C7 recurring-row exception. The pinned native TaskNotes Base
// list acts on the view day, so this view composes the shared query's ordered
// membership as:
//   - native one-off rows: normal generated TaskNotes Base embeds, one per
//     contiguous run, with the run's exact admitted paths and comparator;
//   - recurring rows: shared rows with explicit Complete/Skip/native Edit for
//     the displayed outstanding occurrence and a distinct explicit series
//     cancel. Native TaskNotes remains the sole task/recurrence authority and
//     no native status cycle is reimplemented here.
//
// Surfaces (input):
//   { surface: "daily", section: "overdue" | "today" }
//   { surface: "tasks" }   the Tasks dashboard's current tab and filters
//   { surface: "record" }  the containing project/area/client/contact record
//   { surface: "history", day }  one frozen past day's observations (C4)
//   { surface: "review", section, weekStart }  one weekly-review list (C8)
const app = window.app;
const container = dv.container;
const token = String(Date.now()) + ":" + Math.random();
container.dataset.demoTaskListRender = token;
container.empty();
container.dataset.demoEmptySection = "false";
const runtime = await window.demoVault.ensureRuntime(app);
if (container.dataset.demoTaskListRender !== token) return;

const surface = String((input && input.surface) || "");
const containerPath = runtime.containingPath(container);
const notify = (message) => runtime.notify(message);
const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");

let fileFrontmatter = {};
if (containerPath) {
  const file = app.vault.getAbstractFileByPath(containerPath);
  const cache = file ? app.metadataCache.getFileCache(file) : null;
  fileFrontmatter = (cache && cache.frontmatter) || {};
}
const day =
  fileFrontmatter.date && /^\d{4}-\d{2}-\d{2}/.test(String(fileFrontmatter.date))
    ? String(fileFrontmatter.date).slice(0, 10)
    : runtime.today();

// Pending operation IDs survive re-renders so a retry reuses the captured
// operation instead of creating a second one (C3/C4).
const vaultState = (window.demoVault = window.demoVault || {});
vaultState.taskListOps = vaultState.taskListOps || {};
const operationFor = (key) => {
  if (!vaultState.taskListOps[key]) vaultState.taskListOps[key] = runtime.newOperationId();
  return vaultState.taskListOps[key];
};
const clearOperation = (key) => {
  delete vaultState.taskListOps[key];
};

// Accepted focus-continuity pattern: remember the control the user activated,
// scoped to this page and leaf, and restore it after a redraw. The descriptor
// is retained across repeated delayed re-renders (and stays armed after a
// successful restore) until its absolute expiry, cancelled only by real user
// focus/navigation, never by our own programmatic restore. The
// handler is descriptor-scoped, never a captured container, so both daily
// sections share one policy.
const FOCUS_SLOT = "taskListFocus";
vaultState[FOCUS_SLOT] = vaultState[FOCUS_SLOT] || {
  pending: null,
  component: null,
  handler: null,
  restoring: false,
};
const focusStore = vaultState[FOCUS_SLOT];
const FOCUS_EXPIRY_MS = 15000;
const nearestHeading = (element) => {
  // The section headings are authored in the page, above the Dataview block,
  // so walk previous siblings up the ancestor chain to the nearest heading.
  let node = element;
  while (node) {
    let sibling = node.previousElementSibling;
    while (sibling) {
      if (sibling.tagName && /^H[1-6]$/.test(sibling.tagName)) return sibling;
      if (typeof sibling.querySelector === "function") {
        const inner = sibling.querySelector("h1, h2, h3, h4, h5, h6");
        if (inner) return inner;
      }
      sibling = sibling.previousElementSibling;
    }
    node = node.parentElement;
  }
  return null;
};
const leafElementFor = (element) => {
  let found = null;
  if (!app.workspace || typeof app.workspace.iterateAllLeaves !== "function") return null;
  app.workspace.iterateAllLeaves((leaf) => {
    const viewInstance = leaf && leaf.view;
    if (!found && viewInstance && viewInstance.containerEl && viewInstance.containerEl.contains(element)) {
      found = viewInstance.containerEl;
    }
  });
  return found;
};
// Hidden source-mode or nested-preview duplicates can match a leaf-wide
// selector; focusing one silently fails and leaves focus on BODY. Only a
// visible node may receive restoration focus.
const isVisibleNode = (element) => {
  if (!element || typeof element.getBoundingClientRect !== "function") return false;
  const rect = element.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return false;
  if (typeof element.closest === "function" && element.closest(".markdown-source-view")) {
    return false;
  }
  return true;
};
const rememberFocus = (element, control, taskId, occurrenceDate, operationId) => {
  // Registered on every activation, including macOS AX clicks that do not
  // move focus onto the control; a real user navigation cancels it below.
  focusStore.pending = {
    containerPath,
    control,
    taskId: taskId || null,
    occurrenceDate: occurrenceDate || null,
    operationId: operationId || null,
    leaf: leafElementFor(element),
    at: Date.now(),
  };
};
// Whether the pending task still renders in the daily page's other section.
const taskInOtherSection = async () => {
  if (surface !== "daily" || !focusStore.pending || !focusStore.pending.taskId) return false;
  const otherSection =
    String((input && input.section) || "") === "overdue" ? "today" : "overdue";
  try {
    const plans = await runtime.taskListPlans({
      surface: "daily",
      section: otherSection,
      day,
    });
    return (plans.plans || []).some((plan) =>
      (plan.runs || []).some((run) =>
        run.kind === "recurring"
          ? (run.rows || []).some((row) => row.id === focusStore.pending.taskId)
          : (run.ids || []).includes(focusStore.pending.taskId)
      )
    );
  } catch (error) {
    return false;
  }
};

// A safe, non-mutating landing spot: the nearest section heading, or (when the
// page has none, like the Tasks dashboard) the containing task-list region
// itself. Both are made programmatically focusable in the DOM only; no note
// content changes and no task action is ever focused.
const focusSectionHeading = () => {
  const candidates = [];
  const heading = nearestHeading(container);
  if (heading) candidates.push(heading);
  const region = container.querySelector(".demo-task-list") || container;
  if (region && region !== heading) candidates.push(region);
  for (const candidate of candidates) {
    if (
      !candidate ||
      typeof candidate.focus !== "function" ||
      typeof candidate.setAttribute !== "function" ||
      !isVisibleNode(candidate)
    ) {
      continue;
    }
    const hasTabindex =
      typeof candidate.hasAttribute === "function"
        ? candidate.hasAttribute("tabindex")
        : candidate.attributes && candidate.attributes.tabindex != null;
    if (!hasTabindex) candidate.setAttribute("tabindex", "-1");
    focusStore.restoring = true;
    try {
      candidate.focus();
    } finally {
      focusStore.restoring = false;
    }
    // A hidden or otherwise unfocusable candidate fails silently; only report
    // success when focus actually moved, so the next candidate can be tried.
    if (
      typeof document !== "undefined" &&
      document.activeElement &&
      document.activeElement !== candidate
    ) {
      continue;
    }
    return true;
  }
  return false;
};
if (
  dv.component &&
  typeof dv.component.registerDomEvent === "function" &&
  focusStore.component !== dv.component &&
  typeof document !== "undefined"
) {
  const owner = dv.component;
  focusStore.component = owner;
  if (!focusStore.handler) {
    // Descriptor-scoped: focus inside the pending page/leaf (either daily
    // section, any task-list container) keeps the descriptor; focus in
    // another leaf or page cancels it. Body/no-leaf focus during a redraw is
    // not user navigation and keeps the descriptor for the delayed render.
    focusStore.handler = (event) => {
      const pending = focusStore.pending;
      if (!pending || focusStore.restoring) return;
      const target = event.target;
      if (!target) return;
      const targetLeaf = leafElementFor(target);
      if (pending.leaf && targetLeaf && pending.leaf !== targetLeaf) {
        focusStore.pending = null;
        return;
      }
      const targetPage =
        targetLeaf && typeof runtime.containingPath === "function"
          ? runtime.containingPath(target)
          : null;
      if (pending.containerPath && targetPage && targetPage !== pending.containerPath) {
        focusStore.pending = null;
      }
    };
  }
  owner.registerDomEvent(document, "focusin", focusStore.handler, true);
  if (typeof owner.register === "function") {
    owner.register(() => {
      if (focusStore.component === owner) focusStore.component = null;
    });
  }
}

/**
 * Read-only frozen daily history (contract C4). Display values are copied from
 * the day's observations; the current record link is resolved from the
 * immutable task ID at render time, so a rename or move still resolves and a
 * deleted or duplicated source is shown as unresolved without rewriting the
 * frozen row. Past-day rows expose no status-changing controls.
 */
const historyStatusLabel = (status) => {
  const labels = {
    inbox: "Inbox",
    planned: "Planned",
    ready: "Ready",
    "in-progress": "In Progress",
    waiting: "Waiting",
    someday: "Someday/Maybe",
    completed: "Completed",
    cancelled: "Cancelled",
  };
  return labels[String(status || "")] || String(status || "Unknown");
};
/**
 * Observation times are clock instants (`clock.timestamp()` may carry a UTC or
 * any offset), so they are rendered in the device's local timezone with the
 * zone name. The day is only prefixed when the instant falls on a different
 * local date than the record, which is the case worth disambiguating.
 */
const OBSERVED_TIME_FORMAT = {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZoneName: "short",
};
const observedTimeLabel = (value, day) => {
  const text = String(value == null ? "" : value);
  if (!text) return null;
  const instant = new Date(text);
  if (!Number.isFinite(instant.getTime())) return null;
  const time = instant.toLocaleTimeString([], OBSERVED_TIME_FORMAT);
  const localDay =
    instant.getFullYear() +
    "-" +
    String(instant.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(instant.getDate()).padStart(2, "0");
  const target = String(day == null ? "" : day);
  if (target && localDay !== target) {
    return instant.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + time;
  }
  return time;
};
const historyCoverageLabel = (record) => {
  const first = observedTimeLabel(record.firstObservedAt, record.day);
  const last = observedTimeLabel(record.lastObservedAt, record.day);
  const parts = [
    record.coverage === "observed"
      ? "Observed all day"
      : "Observed from " + (first || "the first pass"),
  ];
  if (last) parts.push("last observed " + last);
  return parts.join(" \u00b7 ");
};

/** @param {Record<string, any>} row @param {HTMLElement} listElement */
async function renderHistoryRow(row, listElement) {
  const rowElement = listElement.createDiv({ cls: "demo-task-row demo-task-row--history" });
  rowElement.dataset.taskId = row.taskId || "";
  rowElement.dataset.status = row.status || "";
  const outcome = row.outcome || {};
  const label = outcome.complete
    ? "Completed"
    : outcome.skipped
      ? "Skipped"
      : historyStatusLabel(row.status);
  rowElement.createSpan({ cls: "demo-task-status", text: label });

  let located = null;
  try {
    located = await runtime.resolveTaskPath(row.taskId);
  } catch (error) {
    located = null;
  }
  const titleText = row.title || displayName(String(row.taskId || ""));
  if (located && located.state === "success" && located.path) {
    const anchor = rowElement.createEl("a", {
      cls: "internal-link demo-task-title",
      text: titleText,
      href: located.path,
    });
    anchor.dataset.href = located.path;
    anchor.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(located.path, "", false);
    });
  } else {
    const unresolved = rowElement.createSpan({
      cls: "demo-task-title demo-task-unresolved",
      text: titleText,
    });
    const reason =
      located && located.error && located.error.message
        ? String(located.error.message)
        : "No current record resolves this ID.";
    unresolved.setAttribute("title", reason);
  }

  const meta = rowElement.createDiv({ cls: "demo-task-meta" });
  if (row.scheduled) {
    meta.createSpan({
      cls: "demo-task-date",
      text:
        "Scheduled " +
        (runtime.dates.formatDay(String(row.scheduled), false) || row.scheduled),
    });
  }
  if (row.due) {
    meta.createSpan({
      cls: "demo-task-date",
      text: "Deadline " + (runtime.dates.formatDay(String(row.due), false) || row.due),
    });
  }
  if (row.recurring && row.occurrenceDate) {
    meta.createSpan({
      cls: "demo-task-occurrence",
      text:
        "Repeats \u00b7 " +
        (runtime.dates.formatDay(String(row.occurrenceDate), false) || row.occurrenceDate),
    });
  }
  if (row.projects && row.projects.length > 0) {
    meta.createSpan({ cls: "demo-task-project", text: displayName(row.projects[0]) });
  }
}

/**
 * Render one frozen day. Returns true once it has rendered a state, including
 * the explicit unavailable state: an absent or failing history reader is a
 * dependency problem, never the same thing as a day with no recorded history.
 * @param {string} targetDay
 * @returns {Promise<boolean>}
 */
async function renderHistory(targetDay) {
  const unavailable = (detail) => {
    container.createDiv({
      cls: "demo-task-frozen demo-task-history-unavailable",
      text: detail ? "Task history unavailable: " + detail : "Task history unavailable.",
    });
  };
  if (typeof runtime.historyDay !== "function") {
    unavailable("the running vault runtime has no history reader.");
    return true;
  }
  let record;
  try {
    record = await runtime.historyDay(String(targetDay));
  } catch (error) {
    unavailable(error && error.message ? error.message : String(error));
    return true;
  }
  if (!record || typeof record !== "object") {
    unavailable("the history reader returned no record.");
    return true;
  }
  if (record.coverage === "missing") {
    container.createDiv({
      cls: "demo-task-frozen",
      text: "No task history recorded for this day.",
    });
    return true;
  }
  const incomplete = record.coverage !== "observed";
  const list = container.createDiv({ cls: "demo-task-history" });
  const rows = Array.isArray(record.rows) ? record.rows : [];
  if (rows.length === 0) {
    // A partial day that saw nothing is not the same state as a
    // continuously observed day that saw nothing.
    list.createDiv({
      cls: incomplete
        ? "demo-task-history-empty demo-task-history-empty--partial"
        : "demo-task-history-empty",
      text: incomplete
        ? "No tasks recorded yet for this day."
        : "No tasks observed this day.",
    });
  } else {
    for (const row of rows) await renderHistoryRow(row, list);
  }
  const meta = container.createDiv({ cls: "demo-task-history-meta" });
  meta.createSpan({ cls: "demo-task-history-coverage", text: historyCoverageLabel(record) });
  return true;
}

async function loadPlans() {
  if (surface === "daily") {
    const section = String((input && input.section) || "");
    if (day !== runtime.today()) {
      return { ok: false, reason: "frozen-day" };
    }
    const plans = await runtime.taskListPlans({ surface: "daily", section, day });
    if (plans.state !== "success") {
      return { ok: false, reason: (plans.error && plans.error.message) || plans.state };
    }
    return { ok: true, plans: plans.plans || [] };
  }
  if (surface === "tasks") {
    if (!containerPath) return { ok: false, reason: "no-container" };
    const plans = await runtime.taskListPlans({
      surface: "tasks",
      containerPath,
      day: runtime.today(),
    });
    if (plans.state !== "success") {
      return { ok: false, reason: (plans.error && plans.error.message) || plans.state };
    }
    return { ok: true, plans: plans.plans || [] };
  }
  if (surface === "record") {
    if (!containerPath) return { ok: false, reason: "no-container" };
    const plans = await runtime.taskListPlans({ surface: "record", containerPath });
    if (plans.state !== "success") {
      return { ok: false, reason: (plans.error && plans.error.message) || plans.state };
    }
    return { ok: true, plans: plans.plans || [] };
  }
  if (surface === "review") {
    // One named review section. Clear/Review describe today; the runtime
    // resolves the clock on every query, so this never trusts a page-baked
    // day. Plan/Reflect use the selected written week carried in `input`.
    const section = String((input && input.section) || "");
    const weekStart = input && input.weekStart ? String(input.weekStart) : null;
    const plans = await runtime.taskListPlans({
      surface: "review",
      section,
      weekStart,
      day: runtime.today(),
    });
    if (plans.state !== "success") {
      return { ok: false, reason: (plans.error && plans.error.message) || plans.state };
    }
    return { ok: true, plans: plans.plans || [] };
  }
  return { ok: false, reason: "unknown-surface" };
}

/**
 * Open the native TaskNotes task menu for this row, resolving the current
 * path from the immutable id first. Recurring rows pass the displayed
 * occurrence so the native date-sensitive actions target the same occurrence.
 * @param {Record<string, any>} row
 * @param {HTMLElement} element
 */
async function openNativeMenu(row, element) {
  const plugin = app.plugins.plugins["tasknotes"];
  const api = plugin && plugin.api;
  if (!api || !api.ui || !api.ui.taskMenu || typeof api.ui.taskMenu.showAtElement !== "function") {
    notify("Native task menu is unavailable.");
    return;
  }
  const located = await runtime.resolveTaskPath(row.id);
  if (located.state !== "success") {
    notify(
      "Task is no longer uniquely available (" +
        located.state +
        (located.error && located.error.message ? ": " + located.error.message : "") +
        ")."
    );
    return;
  }
  const options = {
    taskPath: located.path,
    element,
    onUpdate: () => runtime.refreshTaskViews(),
  };
  if (row.recurring && row.occurrence && row.occurrence.date) {
    const parsed = window.moment(row.occurrence.date, "YYYY-MM-DD");
    if (parsed.isValid()) options.targetDate = parsed.toDate();
    options.promoteOccurrenceControls = true;
  }
  api.ui.taskMenu.showAtElement(options);
}

/**
 * @param {Record<string, any>} row
 * @param {HTMLElement} listElement
 */
function renderRecurringRow(row, listElement) {
  const rowElement = listElement.createDiv({ cls: "demo-task-row demo-task-row--recurring" });
  rowElement.dataset.taskId = row.id;
  rowElement.dataset.status = row.status || "";
  rowElement.dataset.recurring = "true";

  // Status is shown as a label only: a recurring parent must never expose a
  // generic status-cycle completion that would terminate the series.
  rowElement.createSpan({ cls: "demo-task-status", text: row.statusLabel });

  const title = rowElement.createEl("a", {
    cls: "internal-link demo-task-title",
    text: row.title || displayName(row.path),
    href: row.path,
  });
  title.dataset.href = row.path;
  title.addEventListener("click", async (event) => {
    event.preventDefault();
    // Navigate to the current path resolved from the immutable id; a missing
    // or duplicated identity refuses instead of opening a stale path.
    const located = await runtime.resolveTaskPath(row.id);
    if (located.state !== "success") {
      notify(
        "Task is no longer uniquely available (" +
          located.state +
          (located.error && located.error.message ? ": " + located.error.message : "") +
          ")."
      );
      return;
    }
    app.workspace.openLinkText(located.path, "", false);
  });

  const meta = rowElement.createDiv({ cls: "demo-task-meta" });
  if (row.scheduled) {
    meta.createSpan({
      cls: "demo-task-date",
      text: "Scheduled " + (runtime.dates.formatDay(row.scheduled, false) || row.scheduled),
    });
  }
  if (row.due) {
    meta.createSpan({
      cls: "demo-task-date",
      text: "Deadline " + (runtime.dates.formatDay(row.due, false) || row.due),
    });
  }
  if (row.projects.length > 0) {
    meta.createSpan({ cls: "demo-task-project", text: displayName(row.projects[0]) });
  }
  const occurrence = row.occurrence || {};
  const dateLabel = occurrence.date
    ? runtime.dates.formatDay(String(occurrence.date), false) || occurrence.date
    : "unavailable";
  meta.createSpan({
    cls: "demo-task-occurrence",
    text: occurrence.date && String(row.scheduled || "").slice(0, 10) === occurrence.date
      ? "Repeats" : "Repeats \u00b7 " + dateLabel,
    attr: occurrence.date ? { title: "Outstanding occurrence " + occurrence.date } : {},
  });

  const actions = rowElement.createDiv({ cls: "demo-task-actions" });
  for (const action of row.occurrenceActions || []) {
    const label = action === "complete" ? "Complete" : "Skip";
    const button = actions.createEl("button", {
      cls: action === "complete" ? "demo-primary demo-task-action" : "demo-task-action",
      text: label,
      attr: { "aria-label": label + " occurrence " + dateLabel },
    });
    button.dataset.control = "occurrence:" + action;
    button.dataset.taskId = row.id;
    button.dataset.occurrenceDate = String(occurrence.date || "");
    button.addEventListener("click", async () => {
      rememberFocus(button, "occurrence:" + action, row.id, occurrence.date);
      const request = runtime.taskListModel
        ? runtime.taskListModel.occurrenceRequest(row, action)
        : null;
      if (!request || !request.ok) {
        notify("Occurrence action unavailable" + (request ? " (" + request.reason + ")" : "") + ".");
        return;
      }
      const key = row.id + ":occurrence:" + action + ":" + request.request.occurrenceDate;
      button.disabled = true;
      try {
        const result = await runtime.resolveOccurrence({
          operationId: operationFor(key),
          taskId: request.request.taskId,
          occurrenceDate: request.request.occurrenceDate,
          action: request.request.action,
        });
        if (result.state === "success") {
          clearOperation(key);
          notify(
            (action === "complete" ? "Completed " : "Skipped ") +
              (row.title || displayName(row.path)) +
              " for " +
              dateLabel +
              "."
          );
          return;
        }
        notify(
          "Occurrence not resolved (" +
            result.state +
            (result.error && result.error.message ? ": " + result.error.message : "") +
            "); retry is available."
        );
      } catch (error) {
        notify("Action failed: " + (error && error.message ? error.message : error));
      } finally {
        button.disabled = false;
      }
    });
  }

  const more = actions.createEl("details", { cls: "demo-task-more" });
  const moreToggle = more.createEl("summary", { text: "More", attr: { "aria-label": "More actions for " + (row.title || "task") } });
  moreToggle.dataset.control = "menu:more";
  more.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    more.open = false;
    moreToggle.focus();
  });
  if (dv.component && typeof dv.component.registerDomEvent === "function") {
    dv.component.registerDomEvent(document, "pointerdown", (event) => {
      if (more.open && !more.contains(event.target)) more.open = false;
    });
  }
  const moreActions = more.createDiv({ cls: "demo-task-more-actions" });
  const edit = moreActions.createEl("button", {
    cls: "demo-task-action demo-task-edit",
    text: "Edit",
    attr: { "aria-label": "Edit task" },
  });
  edit.dataset.control = "edit:native";
  edit.addEventListener("click", () => {
    rememberFocus(edit, "edit:native", row.id, occurrence.date);
    void openNativeMenu(row, edit);
  });

  // Distinct explicit series cancel with an inline two-step confirmation; it
  // never runs on a single accidental click, and only an active series can
  // use it (a completed or cancelled parent keeps native Edit only).
  if (row.recurring && !row.terminal) {
    const cancelKey = row.id + ":series-cancel";
    const cancel = moreActions.createEl("button", {
      cls: "demo-task-action demo-task-cancel",
      text: "Cancel series",
      attr: { "aria-label": "Cancel recurring series" },
    });
    cancel.dataset.control = "series:cancel";
    let confirming = false;
    const disarmCancel = () => {
      confirming = false;
      cancel.textContent = "Cancel series";
    };
    cancel.addEventListener("blur", disarmCancel);
    more.addEventListener("toggle", () => {
      if (!more.open) disarmCancel();
    });
    cancel.addEventListener("click", async () => {
      rememberFocus(cancel, "series:cancel", row.id, occurrence.date);
      if (!confirming) {
        confirming = true;
        cancel.textContent = "Confirm cancel";
        return;
      }
      confirming = false;
      cancel.textContent = "Cancel series";
      cancel.disabled = true;
      try {
        const result = await runtime.changeTask({
          operationId: operationFor(cancelKey),
          taskId: row.id,
          status: "cancelled",
        });
        if (result.state === "success") {
          clearOperation(cancelKey);
          notify("Series cancelled: " + (row.title || displayName(row.path)));
          return;
        }
        notify(
          "Series not cancelled (" +
            result.state +
            (result.error && result.error.message ? ": " + result.error.message : "") +
            "); retry is available."
        );
      } catch (error) {
        notify("Action failed: " + (error && error.message ? error.message : error));
      } finally {
        cancel.disabled = false;
      }
    });
  }
}

/**
 * Actionable retry for evidence-pending operations using the original
 * captured operation id, identity, and occurrence date. The runtime repairs
 * evidence without a second native toggle, even after the occurrence is no
 * longer visible in any list.
 */
async function resolvedTaskTitle(taskId) {
  if (!taskId) return null;
  try {
    const located = await runtime.resolveTaskPath(String(taskId));
    if (located.state !== "success") return null;
    const file = app.vault.getAbstractFileByPath(located.path);
    const cache = file ? app.metadataCache.getFileCache(file) : null;
    const frontmatter = (cache && cache.frontmatter) || {};
    return frontmatter.title ? String(frontmatter.title) : displayName(located.path);
  } catch (error) {
    return null;
  }
}

async function renderPendingOutcomes() {
  if (typeof runtime.pendingOutcomeOperations !== "function") return;
  // A daily page renders this view once per section (Overdue and Today); the
  // pending review belongs to the page, so only the first section carries it.
  if (surface === "daily" && String((input && input.section) || "") !== "overdue") return;
  /** @type {Record<string, any> | null} */
  let pending = null;
  try {
    pending = await runtime.pendingOutcomeOperations();
  } catch (error) {
    dv.paragraph(
      "Outcome review unavailable: " + (error && error.message ? error.message : String(error))
    );
    return;
  }
  if (!pending || pending.state !== "success" || !Array.isArray(pending.rows) || pending.rows.length === 0) {
    if (pending && pending.state !== "success") {
      dv.paragraph(
        "Outcome review unavailable: " +
          ((pending.error && pending.error.message) || pending.state)
      );
    }
    return;
  }
  const box = container.createDiv({ cls: "demo-task-pending" });
  box.createEl("p", {
    text:
      pending.rows.length === 1
        ? "1 outcome needs evidence review."
        : pending.rows.length + " outcomes need evidence review.",
  });
  for (const operation of pending.rows) {
    const rowElement = box.createDiv({ cls: "demo-task-pending-row" });
    const actionLabel =
      operation.action === "complete"
        ? "Complete"
        : operation.action === "skip"
          ? "Skip"
          : operation.action === "undo"
            ? "Undo"
            : "Outcome";
    const dateLabel = operation.occurrenceDate
      ? runtime.dates.formatDay(String(operation.occurrenceDate), false) || String(operation.occurrenceDate)
      : "date unavailable";
    const taskTitle = await resolvedTaskTitle(operation.taskId);
    rowElement.createSpan({
      cls: "demo-task-pending-label",
      text:
        actionLabel +
        " \u00b7 " +
        dateLabel +
        (taskTitle ? " \u00b7 " + taskTitle : " \u00b7 Unresolved task"),
    });
    const retry = rowElement.createEl("button", {
      cls: "demo-primary demo-task-action",
      text: "Retry",
      attr: { "aria-label": "Retry evidence for " + actionLabel + " " + dateLabel },
    });
    retry.dataset.control = "pending:retry";
    // The captured operation id stays internal data only; it is never shown.
    retry.dataset.operationId = String(operation.operationId || "");
    retry.addEventListener("click", async () => {
      // Capture focus before disabling: a real browser blurs a focused button
      // when it is disabled, so the success path cannot re-check it.
      const hadFocus = typeof document !== "undefined" && document.activeElement === retry;
      rememberFocus(
        retry,
        "pending:retry",
        operation.taskId,
        operation.occurrenceDate,
        operation.operationId
      );
      retry.disabled = true;
      try {
        /** @type {Record<string, any>} */
        let result;
        if (
          operation.kind === "resolve-occurrence" &&
          operation.taskId &&
          operation.occurrenceDate &&
          operation.action
        ) {
          result = await runtime.resolveOccurrence({
            operationId: operation.operationId,
            taskId: operation.taskId,
            occurrenceDate: operation.occurrenceDate,
            action: operation.action,
          });
        } else if (operation.kind === "change-task" && operation.taskId && operation.requestedStatus) {
          result = await runtime.changeTask({
            operationId: operation.operationId,
            taskId: operation.taskId,
            status: operation.requestedStatus,
          });
        } else {
          result = {
            state: "validation-error",
            error: { message: "Unsupported pending operation." },
          };
        }
        if (result.state === "success") {
          notify("Outcome evidence recovered.");
          // A pure evidence repair changes no generated view artifact, so no
          // repaint may follow; land keyboard focus safely before the control
          // is removed (never on another task's action). Restore only when
          // focus was actually lost: a user who intentionally focused
          // elsewhere while the repair ran keeps their focus.
          rowElement.remove();
          const focusLost =
            typeof document !== "undefined" &&
            (!document.activeElement ||
              document.activeElement === document.body ||
              !document.contains(document.activeElement));
          if (hadFocus && focusLost) focusSectionHeading();
          return;
        }
        notify(
          "Evidence still pending (" +
            result.state +
            (result.error && result.error.message ? ": " + result.error.message : "") +
            ")."
        );
      } catch (error) {
        notify("Retry failed: " + (error && error.message ? error.message : error));
      } finally {
        retry.disabled = false;
      }
    });
  }
}

if (container.dataset.demoTaskListRender !== token) return;
if (surface === "history") {
  const targetDay = String((input && input.day) || "") || day;
  await renderHistory(targetDay);
  return;
}

let loaded;
try {
  loaded = await loadPlans();
} catch (error) {
  loaded = { ok: false, reason: error && error.message ? error.message : String(error) };
}
if (container.dataset.demoTaskListRender !== token) return;
if (!loaded.ok) {
  if (loaded.reason === "frozen-day") {
    await renderHistory(day);
    return;
  }
  dv.paragraph(
    loaded.reason === "no-container" ? "Task list unavailable." : "Task list unavailable: " + loaded.reason
  );
  await renderPendingOutcomes();
  return;
}

// The native run files are hash-keyed by their exact admitted identity; a
// render can safely ensure a just-changed run exists before embedding it. A
// thrown or failed write is a visible unavailable state, never a blank list.
let ensured;
try {
  ensured = await runtime.ensureTaskSegments(loaded.plans);
} catch (error) {
  ensured = {
    state: "dependency-unavailable",
    error: { message: error && error.message ? error.message : String(error) },
  };
}
if (container.dataset.demoTaskListRender !== token) return;
if (ensured.state !== "success") {
  dv.paragraph(
    "Task list unavailable: " +
      ((ensured.error && ensured.error.message) || ensured.state || "run files")
  );
  await renderPendingOutcomes();
  return;
}

await renderPendingOutcomes();
if (container.dataset.demoTaskListRender !== token) return;

const emptySelection = loaded.plans.every((plan) =>
  !(plan.errors || []).length && (plan.runs || []).every((run) =>
    run.kind === "native" ? !(run.paths || []).length : !(run.rows || []).length
  )
);
container.dataset.demoEmptySection = String(emptySelection && !focusStore.pending && container.children.length === 0 && surface === "daily" && input.section === "overdue");
if (emptySelection) dv.paragraph("No tasks.");

try {
  for (const plan of loaded.plans) {
  if (plan.groupLabel) {
    const label = String(plan.groupLabel).replace(/^\[\[/, "").replace(/\]\]$/, "");
    const heading = container.createEl("h3", { cls: "demo-task-project-heading" });
    if (label === "No project") {
      heading.setText(label);
    } else {
      const [path, alias] = label.split("|");
      const link = heading.createEl("a", {
        text: alias || displayName(path),
        cls: "internal-link",
        href: path,
      });
      link.dataset.href = path;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        app.workspace.openLinkText(path, containerPath || "", event.ctrlKey || event.metaKey);
      });
    }
  }
  const planErrors = Array.isArray(plan.errors) ? plan.errors : [];
  if (planErrors.length > 0) {
    const notice = container.createDiv({ cls: "demo-integrity" });
    notice.createEl("p", {
      text:
        planErrors.length === 1
          ? "1 record in this list needs review."
          : planErrors.length + " records in this list need review.",
    });
    const list = notice.createEl("ul");
    for (const error of planErrors.slice(0, 8)) {
      list.createEl("li", {
        text:
          (error.path ? error.path + " \u2014 " : "") +
          (error.message || error.reason || error.code || "Review"),
      });
    }
  }
  for (const run of plan.runs || []) {
    if (run.kind === "native") {
      if (!run.basePath || (Array.isArray(run.paths) && run.paths.length === 0)) continue;
      // Public markdown embed rendering: Obsidian/Dataview own the Base embed
      // lifecycle inside this Dataview container.
      dv.paragraph("![[" + run.basePath + "]]");
      continue;
    }
    const list = container.createDiv({ cls: "demo-task-list demo-task-list--recurring" });
    for (const row of run.rows || []) renderRecurringRow(row, list);
  }
  }
} catch (error) {
  dv.paragraph(
    "Task list unavailable: " + (error && error.message ? error.message : String(error))
  );
}

// Restore focus only when the redraw itself lost it, searching the pending
// page/leaf for the exact task identity across sections (Monday moving from
// Overdue to Today keeps the same task). Another task's action is never
// focused, and the descriptor survives renders where the row is absent until
// it expires.
const pendingFocus = focusStore.pending;
if (
  pendingFocus &&
  pendingFocus.containerPath === containerPath &&
  typeof document !== "undefined"
) {
  const leaf = leafElementFor(container);
  const sameLeaf = !pendingFocus.leaf || !leaf || pendingFocus.leaf === leaf;
  if (sameLeaf) {
    if (Date.now() - pendingFocus.at > FOCUS_EXPIRY_MS) {
      focusStore.pending = null;
    } else {
      const focusLost =
        !document.activeElement ||
        document.activeElement === document.body ||
        !document.contains(document.activeElement);
      if (focusLost && pendingFocus.control === "pending:retry") {
        // A pending evidence retry is identified by its original journal
        // operation, never by the task: a redraw must not turn the user's
        // Enter into a different task action (Complete/Skip).
        const scopeCandidates = [pendingFocus.leaf, leaf, container];
        const scope = scopeCandidates.find(
          (candidate) => candidate && typeof candidate.querySelector === "function"
        );
        const retryMatches =
          scope && pendingFocus.operationId
            ? Array.from(
                scope.querySelectorAll(
                  '[data-control="pending:retry"][data-operation-id="' +
                    pendingFocus.operationId +
                    '"]'
                )
              )
            : [];
        const retryTarget =
          /** @type {HTMLElement | null} */ (
            retryMatches.find((candidate) => isVisibleNode(candidate)) || null
          );
        if (retryTarget && !retryTarget.disabled) {
          focusStore.restoring = true;
          try {
            retryTarget.focus();
          } finally {
            focusStore.restoring = false;
          }
        } else if (!retryTarget) {
          // The Daily page renders the pending review in its Overdue section
          // only; the Today render must not land focus first. On every other
          // surface the repair is complete: land on the section heading or the
          // task-list region, never on another task's action.
          const dailyToday = surface === "daily" && String((input && input.section) || "") !== "overdue";
          if (!dailyToday) focusSectionHeading();
        }
      } else if (focusLost && pendingFocus.taskId) {
        // Prefer the pending descriptor's own leaf so a row that re-rendered
        // in the other daily section is still found.
        const scopeCandidates = [pendingFocus.leaf, leaf, container];
        const scope = scopeCandidates.find(
          (candidate) => candidate && typeof candidate.querySelector === "function"
        );
        const rowMatches = scope
          ? Array.from(
              scope.querySelectorAll(
                '.demo-task-row--recurring[data-task-id="' + pendingFocus.taskId + '"]'
              )
            )
          : [];
        const row =
          /** @type {HTMLElement | null} */ (
            rowMatches.find((candidate) => isVisibleNode(candidate)) || null
          );
        if (row) {
          let target = row.querySelector('[data-control="' + pendingFocus.control + '"]');
          if (!target) target = row.querySelector('[data-control="occurrence:complete"]');
          if (!target) target = row.querySelector('[data-control="edit:native"]');
          if (!target) target = row.querySelector("button");
          if (target && !target.disabled) {
            const menu = target.closest ? target.closest("details") : null;
            if (menu) menu.open = true;
            focusStore.restoring = true;
            try {
              target.focus();
            } finally {
              focusStore.restoring = false;
            }
            // Stay armed for later delayed re-renders that lose focus again
            // (same task identity, original absolute expiry). Real navigation
            // and expiry still end it; the focused control is preferred next
            // time, so a resolved occurrence tracks its new outstanding row.
            if (target.dataset && target.dataset.control) {
              pendingFocus.control = target.dataset.control;
            }
            if (target.dataset && target.dataset.occurrenceDate) {
              pendingFocus.occurrenceDate = target.dataset.occurrenceDate;
            }
          }
        } else if (!(await taskInOtherSection())) {
          // The task left this section. On a daily page it may still render in
          // the other section (a resolved occurrence moving Overdue -> Today),
          // and that section restores the same task; otherwise focus must not
          // drop to BODY.
          focusSectionHeading();
        }
      }
    }
  }
}
