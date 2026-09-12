```dataviewjs
(async () => {
  const app = window.app;
  // Idempotent render guard for the shared directory view.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoClientsRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoClientsRender !== token) return;
  const result = await runtime.query("clients");
  if (container.dataset.demoClientsRender !== token) return;

  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");
  const addInternalLink = (parent, linkPath, label) => {
    const link = parent.createEl("a", { text: label, cls: "internal-link", href: linkPath });
    link.dataset.href = linkPath;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(linkPath, "", false);
    });
    return link;
  };
  const containerPath = runtime.containingPath(container);
  const openCapture = (choiceId, label) => {
    let sourceId = null;
    if (containerPath) {
      const file = app.vault.getAbstractFileByPath(containerPath);
      const cache = file ? app.metadataCache.getFileCache(file) : null;
      const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
      sourceId = frontmatter.id ? String(frontmatter.id) : null;
    }
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId });
    const available = app.commands.executeCommandById("quickadd:choice:" + choiceId);
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify(label + " capture is unavailable.");
    }
  };

  const controls = container.createDiv({ cls: "demo-clients-controls" });
  const newClient = controls.createEl("button", { text: "New Client", cls: "demo-primary" });
  newClient.dataset.control = "new:client";
  newClient.addEventListener("click", () =>
    openCapture("78f8ccc0-3bac-40b0-b880-0fa5f3ccf00e", "Client")
  );
  const newContact = controls.createEl("button", { text: "New Contact" });
  newContact.dataset.control = "new:contact";
  newContact.addEventListener("click", () =>
    openCapture("8f9fc4dd-fa51-440e-ae5c-d6210f819172", "Contact")
  );

  if (result.state !== "success") {
    dv.paragraph("Clients unavailable.");
    return;
  }
  // Integrity findings are review state, never a silently shorter list (C9).
  const errors =
    result.integrity && Array.isArray(result.integrity.errors) ? result.integrity.errors : [];
  if (errors.length > 0) {
    const review = container.createDiv({ cls: "demo-clients-review" });
    review.createEl("p", {
      text:
        errors.length === 1
          ? "1 client record needs review."
          : errors.length + " client records need review.",
    });
    const reviewList = review.createEl("ul");
    for (const error of errors) {
      const item = reviewList.createEl("li");
      item.createSpan({
        text: error && error.message ? String(error.message) : "Client record needs review.",
      });
    }
  }
  if (result.rows.length === 0) {
    dv.paragraph("No clients.");
    return;
  }
  const list = container.createEl("ul", { cls: "demo-clients-list" });
  for (const row of result.rows) {
    const item = list.createEl("li");
    addInternalLink(item, row.path, row.title ? String(row.title) : displayName(row.path));
    if (row.website) item.createSpan({ text: " \u00b7 " + String(row.website) });
  }
})();
```
