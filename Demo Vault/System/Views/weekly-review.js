// Shared Weekly Review controls (dataview custom view, loaded with dv.view).
//
// Rendered by the embedded System/Views/Weekly Review Dashboard.md page. The
// controls own: the written-week selector, the four review tabs, and the two
// checklist items for the active tab. Ticking an item persists one key on the
// selected weekly record's `review_progress`; switching the tab or week
// replaces only the review page's marked region, so every list stays a
// top-level block rendered by the one shared task-list view (ticket 13 C8).
//
// Runtime interfaces used (wired by the workflow layer):
//   runtime.getWeeklyReview(pagePath)            -> the review model
//   runtime.setWeeklyReviewView(pagePath, {tab, weekStart})
//   runtime.setReviewProgress({operationId, pagePath, weekStart, key, value})
const app = window.app;
const container = dv.container;
// Dataview does not await this async renderer, so an overlapping re-render can
// append twice. Clear this block's own container and let only the newest build.
const token = String(Date.now()) + ":" + Math.random();
container.dataset.demoReviewRender = token;
container.empty();
const runtime = await window.demoVault.ensureRuntime(app);
if (container.dataset.demoReviewRender !== token) return;

const containerPath = runtime.containingPath(container);
if (!containerPath) {
  dv.paragraph("Weekly review unavailable.");
  return;
}

/** @type {Record<string, any>} */
let model = null;
try {
  model = await runtime.getWeeklyReview(containerPath);
} catch (error) {
  model = { state: "dependency-unavailable", error: { message: error && error.message ? error.message : String(error) } };
}
if (container.dataset.demoReviewRender !== token) return;
if (!model || model.state !== "success") {
  dv.paragraph(
    "Weekly review unavailable" +
      (model && model.error && model.error.message ? ": " + model.error.message : ".")
  );
  return;
}

const today = runtime.today();
const WEEKLY_CHOICE = "quickadd:choice:5102faf2-e3f1-4bd6-a227-709eb2fa2ce7";

// Keyboard focus continuity across the region rewrite, mirroring the accepted
// record/area dashboard pattern: remember the control the user activated,
// scoped to this page and leaf, and restore it after the redraw.
const FOCUS_SLOT = "weeklyReviewFocus";
const vaultState = (window.demoVault = window.demoVault || {});
vaultState[FOCUS_SLOT] = vaultState[FOCUS_SLOT] || {
  pending: null,
  component: null,
  handler: null,
};
const focusStore = vaultState[FOCUS_SLOT];
const leafElementFor = (element) => {
  let found = null;
  app.workspace.iterateAllLeaves((leaf) => {
    const view = leaf && leaf.view;
    if (!found && view && view.containerEl && view.containerEl.contains(element)) {
      found = view.containerEl;
    }
  });
  return found;
};

const controls = container.createDiv({ cls: "demo-tasks-controls" });
const rememberFocus = (element, kind, key) => {
  if (document.activeElement === element) {
    focusStore.pending = {
      containerPath,
      kind,
      key,
      controls,
      leaf: leafElementFor(element),
      at: Date.now(),
    };
  }
};

if (
  dv.component &&
  typeof dv.component.registerDomEvent === "function" &&
  focusStore.component !== dv.component
) {
  const owner = dv.component;
  focusStore.component = owner;
  if (!focusStore.handler) {
    focusStore.handler = (event) => {
      const pending = focusStore.pending;
      if (!pending || !pending.controls) return;
      const target = event.target;
      if (target && pending.controls.contains(target)) {
        const descriptor = target.dataset ? target.dataset.control : null;
        if (descriptor) {
          const separator = descriptor.indexOf(":");
          pending.kind = descriptor.slice(0, separator);
          pending.key = descriptor.slice(separator + 1);
          pending.leaf = leafElementFor(target);
          pending.at = Date.now();
        }
      } else {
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

const rangeLabel = (day) => runtime.dates.formatWeekRange(day);
const writeView = async (tab, weekStart) => {
  const written = await runtime.setWeeklyReviewView(containerPath, {
    tab,
    weekStart,
  });
  if (!written || written.state !== "success") {
    runtime.notify(
      "Review view could not be changed" +
        (written && written.error && written.error.message ? ": " + written.error.message : ".")
    );
    return false;
  }
  return true;
};

const openOrCreateWeekly = (day) => {
  window.demoVault.setCaptureContext({
    sourcePath: containerPath,
    sourceId: null,
    periodKind: "weekly",
    periodDay: day,
  });
  const available = app.commands.executeCommandById(WEEKLY_CHOICE);
  if (!available) {
    window.demoVault.consumeCaptureContext();
    runtime.notify("The weekly note workflow is unavailable.");
  }
};
const openExistingWeekly = async (day) => {
  const opened = await runtime.openPeriod("weekly", day);
  if (opened && opened.state === "success") return;
  runtime.notify(
    "Weekly note is not ready: " + rangeLabel(day) + " (" + ((opened && opened.state) || "unknown") + ")."
  );
};

const actions = controls.createDiv({ cls: "demo-tasks-actions demo-review-week-actions" });
const weekExists = (week) =>
  (model.weeks || []).some((row) => row.week_start === week);
const currentWeekStart = runtime.dates.weekStart(today);

const thisWeek = actions.createEl("button", {
  text: "This Week",
  cls: model.selectedWeekStart === currentWeekStart ? "" : "demo-primary",
});
thisWeek.dataset.control = "week:current";
thisWeek.addEventListener("click", async () => {
  rememberFocus(thisWeek, "week", "current");
  if (!weekExists(currentWeekStart)) {
    openOrCreateWeekly(today);
    return;
  }
  await writeView(model.tab, currentWeekStart);
});

const navigateWeek = async (day, button) => {
  rememberFocus(button, "week", button.dataset.control.split(":")[1]);
  const week = runtime.dates.weekStart(day);
  if (!weekExists(week)) {
    runtime.notify("No weekly note exists for " + rangeLabel(day) + ".");
    return;
  }
  await writeView(model.tab, week);
};
const previous = actions.createEl("button", { text: "\u2190", attr: { "aria-label": "Previous week", title: "Previous week" } });
previous.dataset.control = "week:previous";
previous.addEventListener("click", () =>
  navigateWeek(runtime.dates.addDays(model.selectedWeekStart, -7), previous)
);
const next = actions.createEl("button", { text: "\u2192", attr: { "aria-label": "Next week", title: "Next week" } });
next.dataset.control = "week:next";
next.addEventListener("click", () =>
  navigateWeek(runtime.dates.addDays(model.selectedWeekStart, 7), next)
);

if (model.selectedWeekPath) {
  const openNote = actions.createEl("button", {
    text: "Open weekly note",
    cls: "demo-primary",
  });
  openNote.dataset.control = "week:open";
  openNote.addEventListener("click", () => {
    rememberFocus(openNote, "week", "open");
    app.workspace.openLinkText(model.selectedWeekPath, "", false);
  });
} else {
  const createNote = actions.createEl("button", {
    text: "Create weekly note",
    cls: "demo-primary",
  });
  createNote.dataset.control = "week:create";
  createNote.addEventListener("click", () => {
    rememberFocus(createNote, "week", "create");
    openOrCreateWeekly(model.selectedWeekStart);
  });
}

const select = actions.createEl("select", { cls: "demo-week-select" });
select.dataset.control = "week:select";
select.setAttribute("aria-label", "Written week");
const addOption = (value, label) => {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.appendChild(option);
};
addOption(
  "current",
  rangeLabel(currentWeekStart) + (weekExists(currentWeekStart) ? "" : " (not written)")
);
for (const row of model.weeks || []) {
  if (row.week_start === currentWeekStart) continue;
  addOption(row.week_start, row.label || rangeLabel(row.week_start));
}
select.value =
  model.selectedWeekStart === currentWeekStart ? "current" : model.selectedWeekStart;
select.addEventListener("change", async () => {
  const value = select.value;
  const weekStart = value === "current" ? currentWeekStart : value;
  if (value === "current" && !weekExists(currentWeekStart)) {
    openOrCreateWeekly(today);
    select.value = model.selectedWeekStart === currentWeekStart ? "current" : model.selectedWeekStart;
    return;
  }
  rememberFocus(select, "week", "select");
  const written = await writeView(model.tab, weekStart);
  if (!written) select.value = model.selectedWeekStart === currentWeekStart ? "current" : model.selectedWeekStart;
});

// Tabs: one roving tablist, keyboard-operable with Left/Right, Home/End and
// Enter/Space. Tab ids come from the runtime; labels are this view's own text.
const tabs = controls.createDiv({ cls: "demo-tasks-tabs demo-review-tabs" });
tabs.setAttribute("role", "tablist");
/** @type {HTMLButtonElement[]} */
const tabButtons = [];
for (const tab of model.tabs) {
  const button = tabs.createEl("button", {
    text: tab.label,
    cls: tab.active ? "demo-tab demo-tab-active" : "demo-tab",
  });
  button.setAttribute("role", "tab");
  button.setAttribute("aria-selected", tab.active ? "true" : "false");
  button.dataset.control = "tab:" + tab.id;
  button.tabIndex = tab.active ? 0 : -1;
  button.addEventListener("click", async () => {
    rememberFocus(button, "tab", tab.id);
    if (tab.id === model.tab) return;
    await writeView(tab.id, model.selectedWeekStart);
  });
  tabButtons.push(button);
}
const rangeText = model.tab === "plan"
  ? rangeLabel(model.ranges.followingWeekStart)
  : model.tab === "reflect"
    ? rangeLabel(model.selectedWeekStart)
    : "Current: " + runtime.dates.formatDay(today, false);
tabs.createSpan({ cls: "demo-review-range", text: rangeText, attr: { "aria-label": "Work dates" } });

tabButtons.forEach((button, index) => {
  button.addEventListener("keydown", (event) => {
    let next = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (index + 1) % tabButtons.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (index - 1 + tabButtons.length) % tabButtons.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = tabButtons.length - 1;
    }
    if (next === null) return;
    event.preventDefault();
    tabButtons.forEach((entry, entryIndex) => {
      entry.tabIndex = entryIndex === next ? 0 : -1;
    });
    tabButtons[next].focus();
  });
});

// Checklist: the active tab's two stable keys for the selected written week.
// A tick writes only that key on that week; missing keys are initialized
// unchecked by the runtime without overwriting existing progress or writing.
const checklist = controls.createDiv({ cls: "demo-review-checklist" });
const activeTabItem = (model.tabs || []).find((tab) => tab.id === model.tab);
const activeItems = (activeTabItem && activeTabItem.items) || [];
for (const item of activeItems) {
  const label = checklist.createEl("label", { cls: "demo-review-check" });
  const box = label.createEl("input", { type: "checkbox" });
  box.checked = item.checked === true;
  box.dataset.control = "check:" + item.key;
  box.addEventListener("change", async () => {
    const requested = box.checked;
    rememberFocus(box, "check", item.key);
    const written = await runtime.setReviewProgress({
      operationId: runtime.newOperationId(),
      pagePath: containerPath,
      weekStart: model.selectedWeekStart,
      key: item.key,
      value: requested,
    });
    if (written && written.state === "success") {
      item.checked = written.checked === true;
      box.checked = item.checked;
      return;
    }
    box.checked = !requested;
    runtime.notify(
      "Checklist item not saved" +
        (written && written.error && written.error.message ? ": " + written.error.message : ".")
    );
  });
  label.createSpan({ text: item.label });
}

// Restore focus only when the redraw itself lost it, in this page's own leaf.
const pending = focusStore.pending;
if (pending && pending.containerPath === containerPath) {
  const sameLeaf = !!pending.leaf && pending.leaf === leafElementFor(dv.container);
  if (sameLeaf) {
    const focusLost =
      !document.activeElement ||
      document.activeElement === document.body ||
      !document.contains(document.activeElement);
    const fresh = Date.now() - pending.at < 15000;
    focusStore.pending = null;
    if (focusLost && fresh) {
      let target = controls.querySelector(
        '[data-control="' + pending.kind + ":" + pending.key + '"]'
      );
      if (!target || target.disabled) {
        target =
          controls.querySelector(".demo-tab-active") ||
          controls.querySelector("button:not([disabled])");
      }
      if (target && !target.disabled) target.focus();
    }
  }
}
