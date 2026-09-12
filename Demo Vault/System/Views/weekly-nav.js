// Shared weekly-period navigation (dataview custom view, loaded with dv.view).
// Rendered by System/Views/Daily Capture.md for every daily note (including
// notes created before this ticket) and by System/Views/Weekly Nav.md for
// weekly notes. Creation-capable controls invoke the shared QuickAdd Weekly
// flow with explicit target context; existing periods use the shared opener.
const app = window.app;
const runtime = await window.demoVault.ensureRuntime(app);
const WEEKLY_CHOICE = "quickadd:choice:5102faf2-e3f1-4bd6-a227-709eb2fa2ce7";

const containerPath = runtime.containingPath(dv.container);
let frontmatter = {};
let anchorDay = null;
let hasReviewLink = false;
if (containerPath) {
  const file = app.vault.getAbstractFileByPath(containerPath);
  const cache = file ? app.metadataCache.getFileCache(file) : null;
  frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
  hasReviewLink = (cache?.links || []).some((link) => String(link.link).replace(/\.md$/, "") === "Weekly Review");
  if (frontmatter.week_start) anchorDay = String(frontmatter.week_start).slice(0, 10);
  else if (frontmatter.date) anchorDay = String(frontmatter.date).slice(0, 10);
}
const sourceId = frontmatter.id ? String(frontmatter.id) : null;
const isWeeklyContainer = frontmatter.type === "weekly" || !!frontmatter.week_start;
const isDailyContainer =
  !isWeeklyContainer && (frontmatter.type === "daily" || !!frontmatter.date);

const today = runtime.today();
const currentWeek = runtime.dates.weekStart(today);
const anchorWeek = anchorDay ? runtime.dates.weekStart(anchorDay) : currentWeek;
const navBase = anchorWeek || currentWeek;

let queryResult = null;
let queryError = null;
try {
  queryResult = await runtime.query("weekly-periods", { day: today });
  if (!queryResult || queryResult.state !== "success") {
    queryError =
      (queryResult && queryResult.error && queryResult.error.message) ||
      "the selector data is unavailable";
  }
} catch (error) {
  queryError = error && error.message ? error.message : String(error);
}
const rows = queryError ? [] : queryResult.rows;
const weekExists = (week) => rows.some((row) => row.week_start === week);

const notifyUnavailable = (day) => {
  runtime.notify("No weekly note exists for " + runtime.dates.formatWeekRange(day) + ".");
};
const openExisting = async (day) => {
  const opened = await runtime.openPeriod("weekly", day);
  if (opened.state === "non-current-period-unavailable") notifyUnavailable(day);
  else if (opened.state !== "success") {
    runtime.notify(
      "Weekly note is not ready (" +
        opened.state +
        "): " +
        runtime.dates.formatWeekRange(day) +
        "."
    );
  }
  return opened;
};
const navigateExisting = async (day) => {
  if (!weekExists(runtime.dates.weekStart(day))) {
    notifyUnavailable(day);
    return { state: "non-current-period-unavailable" };
  }
  return openExisting(day);
};
const openOrCreate = (day) => {
  window.demoVault.setCaptureContext({
    sourcePath: containerPath,
    sourceId,
    periodKind: "weekly",
    periodDay: day,
  });
  const available = app.commands.executeCommandById(WEEKLY_CHOICE);
  if (!available) {
    window.demoVault.consumeCaptureContext();
    runtime.notify("The weekly note workflow is unavailable.");
  }
};
const click = (button, handler) => {
  button.addEventListener("click", async () => {
    try {
      await handler();
    } catch (error) {
      runtime.notify("Action failed: " + (error && error.message ? error.message : error));
    }
  });
  return button;
};

// Malformed or uninitialized weekly files are surfaced with a repair path
// instead of disappearing from the selector.
const errors = !queryError && queryResult.integrity ? queryResult.integrity.errors : [];
if (queryError || errors.length) {
  const box = dv.container.createDiv({ cls: "demo-week-error" });
  if (queryError) {
    box.createEl("div", { text: "Weekly notes unavailable: " + queryError });
  } else {
    box.createEl("div", { text: errors.length + " weekly file(s) need repair" });
    for (const error of errors) {
      const row = box.createDiv({ cls: "demo-week-error-row" });
      row.createEl("span", {
        text:
          (error.path || "unknown path") +
          " — " +
          (error.message || error.reason || error.code || "unknown issue"),
      });
      if (error.path) {
        const openButton = row.createEl("button", { text: "Open" });
        openButton.addEventListener("click", async () => {
          try {
            const file = app.vault.getAbstractFileByPath(error.path);
            if (!file) {
              runtime.notify("File not found: " + error.path);
              return;
            }
            await app.workspace.getLeaf(false).openFile(file);
          } catch (openError) {
            runtime.notify(
              "Open failed: " + (openError && openError.message ? openError.message : openError)
            );
          }
        });
      }
    }
  }
}

const bar = dv.container.createDiv({ cls: "demo-week-controls" + (isWeeklyContainer ? " demo-review-week-actions" : "") });
const prevWeek = runtime.dates.addDays(navBase, -7);
const nextWeek = runtime.dates.addDays(navBase, 7);

const matchingWeek = isDailyContainer && anchorWeek && anchorWeek !== currentWeek;
if (matchingWeek) {
  click(
    bar.createEl("button", {
      text: "Open week: " + runtime.dates.formatWeekRange(anchorDay),
      cls: "demo-primary",
    }),
    async () => {
      await navigateExisting(anchorDay);
    }
  );
}
click(
  bar.createEl("button", {
    text: "This Week",
    cls: matchingWeek ? "" : "demo-primary",
    attr: { "data-control": "week:current" },
  }),
  async () => {
    openOrCreate(today);
  }
);
if (isWeeklyContainer) {
  click(bar.createEl("button", { text: "←", attr: { "aria-label": "Previous week", title: "Previous week", "data-control": "week:previous" } }), async () => {
    await navigateExisting(prevWeek);
  });
  click(bar.createEl("button", { text: "→", attr: { "aria-label": "Next week", title: "Next week", "data-control": "week:next" } }), async () => {
    await navigateExisting(nextWeek);
  });
}
// The guided review is the weekly period's companion page; it is reached from
// every weekly note without depending on the selected week being written.
if (!hasReviewLink) click(bar.createEl("button", { text: "Weekly Review" }), async () => {
  const file = app.vault.getAbstractFileByPath("Weekly Review.md");
  if (!file) {
    runtime.notify("Weekly review is unavailable.");
    return;
  }
  app.workspace.openLinkText("Weekly Review.md", "", false);
});

const select = bar.createEl("select", { cls: "demo-week-select" });
select.dataset.control = "week:select";
select.setAttribute("aria-label", "Weekly note");
const addOption = (value, label) => {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.appendChild(option);
};
addOption("current", runtime.dates.formatWeekRange(today));
for (const row of rows) {
  if (row.week_start === currentWeek) continue;
  addOption(row.week_start, row.title || runtime.dates.formatWeekRange(row.week_start));
}
const listedValue =
  !anchorWeek || anchorWeek === currentWeek || !weekExists(anchorWeek) ? "current" : anchorWeek;
select.value = listedValue;
select.addEventListener("change", async () => {
  const value = select.value;
  const day = value === "current" ? today : value;
  if (value === "current" && !weekExists(currentWeek)) {
    openOrCreate(day);
    select.value = listedValue;
    return;
  }
  const opened = await openExisting(day);
  if (opened.state !== "success") select.value = listedValue;
});
