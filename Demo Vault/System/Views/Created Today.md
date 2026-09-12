```dataviewjs
(async () => {
  const app = window.app;
  const runtime = await window.demoVault.ensureRuntime(app);
  const containerPath = runtime.containingPath(dv.container);
  if (!containerPath) {
    dv.paragraph("Creation day unavailable.");
    return;
  }
  const file = app.vault.getAbstractFileByPath(containerPath);
  const cache = file ? app.metadataCache.getFileCache(file) : null;
  const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
  if (!frontmatter.date) {
    dv.paragraph("Creation day unavailable.");
    return;
  }
  const day = String(frontmatter.date).slice(0, 10);
  const result = await runtime.query("created-today", { day, containerPath });
  if (result.rows.length === 0) {
    dv.paragraph("Nothing created yet today.");
    return;
  }
  const displayName = (row) => {
    if (row.title) return String(row.title);
    return String(row.path).split("/").pop().replace(/\.md$/, "");
  };
  dv.list(result.rows.map((row) => dv.fileLink(row.path, false, displayName(row))));
  const list = dv.container.querySelector("ul");
  if (list) {
    const details = dv.container.createEl("details", { cls: "demo-created-details" });
    details.createEl("summary", { text: result.rows.length + " records" });
    details.appendChild(list);
  }
})();
```
