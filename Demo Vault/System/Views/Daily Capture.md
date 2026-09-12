```dataviewjs
(async () => {
  const app = window.app;
  const runtime = await window.demoVault.ensureRuntime(app);
  const containerPath = runtime.containingPath(dv.container);
  let day = null;
  let sourceId = null;
  if (containerPath) {
    const file = app.vault.getAbstractFileByPath(containerPath);
    const cache = file ? app.metadataCache.getFileCache(file) : null;
    const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
    if (frontmatter.date) day = String(frontmatter.date).slice(0, 10);
    if (frontmatter.id) sourceId = String(frontmatter.id);
    if (!day) day = containerPath.split("/").pop().replace(/\.md$/, "");
  }

  const bar = dv.container.createDiv({ cls: "demo-daily-controls" });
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

  click(bar.createEl("button", { text: "New Task", cls: "demo-primary" }), async () => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId });
    const available = app.commands.executeCommandById(
      "quickadd:choice:e5f2406e-1b2c-4520-962a-d51c7300d747"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Task capture is unavailable.");
    }
  });

  click(bar.createEl("button", { text: "Inbox note" }), async () => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId });
    const available = app.commands.executeCommandById(
      "quickadd:choice:59d8ad11-4ae2-490f-a27e-60f75758724c"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Note capture is unavailable.");
    }
  });

  click(bar.createEl("button", { text: "Journal" }), async () => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId });
    const available = app.commands.executeCommandById(
      "quickadd:choice:f44464ec-a879-403e-beb2-d91dfea6b7cd"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Journal capture is unavailable.");
    }
  });

  if (day) {
    const navigation = bar.createDiv({ cls: "demo-daily-navigation" });
    const prev = runtime.dates.addDays(day, -1);
    const next = runtime.dates.addDays(day, 1);
    click(navigation.createEl("button", { text: "← " + runtime.dates.formatDay(prev, false), attr: { "aria-label": "Open daily note " + prev } }), async () => {
      const result = await runtime.openPeriod("daily", prev);
      if (result.state !== "success") runtime.notify("No daily note exists for " + prev + ".");
    });
    click(navigation.createEl("button", { text: runtime.dates.formatDay(next, false) + " →", attr: { "aria-label": "Open daily note " + next } }), async () => {
      const result = await runtime.openPeriod("daily", next);
      if (result.state !== "success") runtime.notify("No daily note exists for " + next + ".");
    });
    if (day === runtime.today()) {
      await window.demoVault.renderIntegrity(dv, runtime);
    }
  }

  // Inactive projects keep their dated alerts; show the project's actual
  // status beside today's scheduled/deadline rows (contract C5).
  if (day === runtime.today()) {
    const alerts = await runtime.query("project-alerts", { day });
    if (alerts.state === "success" && alerts.rows.length > 0) {
      const box = dv.container.createDiv({ cls: "demo-project-alerts" });
      box.createEl("p", { text: "Project alerts" });
      const list = box.createEl("ul");
      for (const row of alerts.rows) {
        const item = list.createEl("li");
        const taskLabel = row.title ? String(row.title) : String(row.path).split("/").pop();
        const taskLink = item.createEl("a", {
          text: taskLabel,
          cls: "internal-link",
          href: row.path,
        });
        taskLink.dataset.href = row.path;
        taskLink.addEventListener("click", (event) => {
          event.preventDefault();
          app.workspace.openLinkText(row.path, "", false);
        });
        item.createSpan({
          text:
            " \u00b7 " +
            String(row.projectStatusLabel || "project") +
            (row.attentionDate ? " \u00b7 " + String(row.attentionDate) : ""),
        });
        if (row.projects && row.projects.length > 0) {
          const projectLink = String(row.projects[0]);
          const normalized = projectLink.replace(/^\[\[|\]\]$/g, "").split("|")[0];
          item.createSpan({ text: " \u00b7 " });
          const anchor = item.createEl("a", {
            text: normalized.split("/").pop(),
            cls: "internal-link",
            href: normalized,
          });
          anchor.dataset.href = normalized;
          anchor.addEventListener("click", (event) => {
            event.preventDefault();
            app.workspace.openLinkText(normalized, "", false);
          });
        }
      }
    }
  }

  // Weekly navigation lives in the shared view so every daily note, including
  // ones created before the weekly slice, gets it without body changes.
  await dv.view("System/Views/weekly-nav");
  const weekControls = dv.container.querySelector(".demo-week-controls");
  const navigation = bar.querySelector(".demo-daily-navigation");
  if (weekControls && navigation) navigation.appendChild(weekControls);
})();
```
