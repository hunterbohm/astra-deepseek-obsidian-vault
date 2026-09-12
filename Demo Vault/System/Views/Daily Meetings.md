```dataviewjs
(async () => {
  dv.container.dataset.demoEmptySection = "false";
  const app = window.app;
  const runtime = await window.demoVault.ensureRuntime(app);
  const containerPath = runtime.containingPath(dv.container);
  if (!containerPath) {
    dv.paragraph("Meetings unavailable.");
    return;
  }
  const file = app.vault.getAbstractFileByPath(containerPath);
  const cache = file ? app.metadataCache.getFileCache(file) : null;
  const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
  if (!frontmatter.date) {
    dv.paragraph("Meetings unavailable.");
    return;
  }
  const day = String(frontmatter.date).slice(0, 10);
  const result = await runtime.query("meetings-day", { day, containerPath });
  if (result.state !== "success") {
    dv.paragraph("Meetings unavailable.");
    return;
  }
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
    if (error.code === "duplicate-record-identity" && Array.isArray(error.paths)) {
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

  dv.container.dataset.demoEmptySection = String(result.rows.length === 0 && errors.length === 0);
  if (result.rows.length === 0) {
    if (errors.length === 0) dv.paragraph("No meetings for this day.");
    return;
  }
  const formatTime = (value) => {
    const parts = /T(\d{2}:\d{2})/.exec(String(value == null ? "" : value));
    return parts ? parts[1] : "";
  };
  dv.list(
    result.rows.map((row) => {
      const time = formatTime(row.starts_at);
      const label = time
        ? time + " \u00b7 " + (row.title ? String(row.title) : displayName(row.path))
        : row.title
          ? String(row.title)
          : displayName(row.path);
      return dv.fileLink(row.path, false, label);
    })
  );
})();
```
