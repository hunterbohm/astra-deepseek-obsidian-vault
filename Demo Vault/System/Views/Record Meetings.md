```dataviewjs
(async () => {
  const app = window.app;
  // Dataview does not await this async renderer, so a re-render (tab switch,
  // page write, metadata refresh) can overlap the previous run. Clear this
  // block's own container and only let the newest render append.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoMeetingsRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoMeetingsRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Meetings unavailable.");
    return;
  }
  const result = await runtime.query("record-meetings", { containerPath });
  if (container.dataset.demoMeetingsRender !== token) return;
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

  if (result.rows.length === 0) {
    if (errors.length === 0) dv.paragraph("No meetings.");
    return;
  }
  const formatStartsAt = (value) => {
    const raw = String(value == null ? "" : value);
    const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(raw);
    if (!parts) return raw;
    const moment = window.moment;
    if (moment && typeof moment.parseZone === "function") {
      const parsed = moment.parseZone(raw);
      if (parsed.isValid()) return parsed.format("MMM D, YYYY \u00b7 HH:mm");
    }
    return parts[1] + " " + parts[2];
  };
  dv.list(
    result.rows.map((row) => {
      const label =
        formatStartsAt(row.starts_at) +
        " \u00b7 " +
        (row.title ? String(row.title) : displayName(row.path));
      return dv.fileLink(row.path, false, label);
    })
  );
})();
```
