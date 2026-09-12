```dataviewjs
(async () => {
  const app = window.app;
  const runtime = await window.demoVault.ensureRuntime(app);
  const containerPath = runtime.containingPath(dv.container);
  if (!containerPath) {
    dv.paragraph("Journal day unavailable.");
    return;
  }
  const file = app.vault.getAbstractFileByPath(containerPath);
  const cache = file ? app.metadataCache.getFileCache(file) : null;
  const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
  if (!frontmatter.date) {
    dv.paragraph("Journal day unavailable.");
    return;
  }
  const day = String(frontmatter.date).slice(0, 10);
  const result = await runtime.query("journal-day", { day, containerPath });
  const errors = result.integrity && result.integrity.errors ? result.integrity.errors : [];
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");
  const unique = (paths) => Array.from(new Set(paths));

  /** @type {string[]} */
  const duplicatePaths = [];
  /** @type {string[]} */
  const missingPaths = [];
  /** @type {string[]} */
  const uninitializedPaths = [];
  /** @type {string[]} */
  const otherPaths = [];
  for (const error of errors) {
    if (error.code === "duplicate-id" && Array.isArray(error.paths)) {
      duplicatePaths.push(...error.paths);
    } else if (error.code === "missing-id" && error.path) {
      missingPaths.push(error.path);
    } else if (error.code === "uninitialized-record" && error.path) {
      uninitializedPaths.push(error.path);
    } else if (error.path) {
      otherPaths.push(error.path);
    }
  }

  const sections = [
    ["Duplicate identity", unique(duplicatePaths)],
    ["Missing identity", unique(missingPaths)],
    ["Not initialized", unique(uninitializedPaths)],
    ["Integrity error", unique(otherPaths)],
  ];
  for (const [label, paths] of sections) {
    if (paths.length === 0) continue;
    dv.paragraph(label);
    dv.list(paths.map((path) => dv.fileLink(path, false, displayName(path))));
  }

  if (result.rows.length === 0) {
    if (errors.length === 0) dv.paragraph("No journal fragments for this day.");
    return;
  }
  dv.list(
    result.rows.map((row) =>
      dv.fileLink(row.path, false, row.title ? String(row.title) : displayName(row.path))
    )
  );
})();
```
