```dataviewjs
(async () => {
  const app = window.app;
  // Dataview does not await this async renderer, so a re-render (tab switch,
  // page write, metadata refresh) can overlap the previous run. Clear this
  // block's own container and only let the newest render append; stale renders
  // bail at every await so the list can never be appended twice.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoResourcesRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoResourcesRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Resources unavailable.");
    return;
  }
  const result = await runtime.query("record-resources", { containerPath });
  if (container.dataset.demoResourcesRender !== token) return;
  if (result.state !== "success") {
    dv.paragraph("Resources unavailable.");
    return;
  }
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");
  const errors = result.integrity && result.integrity.errors ? result.integrity.errors : [];

  const controls = container.createDiv({ cls: "demo-record-resources" });
  const actions = controls.createDiv({ cls: "demo-record-actions" });
  const newResource = actions.createEl("button", { text: "New Resource", cls: "demo-primary" });
  newResource.dataset.control = "new:resource";
  newResource.addEventListener("click", async () => {
    const record = await runtime.query("record", { containerPath }).catch(() => null);
    window.demoVault.setCaptureContext({
      sourcePath: containerPath,
      sourceId: record && record.record ? record.record.id : null,
    });
    const available = app.commands.executeCommandById(
      "quickadd:choice:ea2e1c3b-1301-4a9a-a640-2db09508da7d"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Resource capture is unavailable.");
    }
  });

  if (errors.length > 0) {
    const box = controls.createDiv({ cls: "demo-record-review" });
    box.createEl("p", {
      text:
        errors.length === 1
          ? "1 resource association needs review."
          : errors.length + " resource associations need review.",
    });
    const reviewList = box.createEl("ul");
    for (const error of errors) {
      const item = reviewList.createEl("li");
      item.createSpan({
        text: error && error.message ? String(error.message) : "Association needs review.",
      });
    }
  }

  if (result.rows.length === 0) {
    if (errors.length === 0) controls.createEl("p", { text: "No resources." });
    return;
  }
  const list = controls.createEl("ul", { cls: "demo-resource-list" });
  for (const row of result.rows) {
    const item = list.createEl("li");
    const link = item.createEl("a", {
      text: row.title ? String(row.title) : displayName(row.path),
      cls: "internal-link",
      href: row.path,
    });
    link.dataset.href = row.path;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(row.path, "", false);
    });
    const meta = [row.resourceTypeLabel];
    if (row.topics && row.topics.length > 0) meta.push(row.topics.join(", "));
    if (row.archived) meta.push("Archived");
    item.createSpan({ text: " \u00b7 " + meta.filter(Boolean).join(" \u00b7 ") });
  }
})();
```
