// Shared current-day entry (dataview custom view, loaded with dv.view).
// Rendered by System/Views/Daily Entry.md, the stable Daily entry the saved recording layout and
// the Daily bookmark point at: a dated daily path would name yesterday after a
// restore. It resolves the current day through the shared period operation and
// shows today's note in this entry's own leaf, so no other tab is replaced, a
// historical Daily note opened directly stays exactly what it is, and an older
// note is never rewritten or re-rendered.
const ENTRY_PATH = "System/Views/Daily Entry.md";

const app = window.app;
const panel = dv.container.createDiv({ cls: "demo-today-entry" });
const vaultState = window.demoVault;
const unavailable = () => panel.createEl("p", { text: "Today's note is unavailable." });
let navigated = false;
try {
  if (!app || !vaultState || typeof vaultState.ensureRuntime !== "function") {
    unavailable();
    return;
  }
  const runtime = await vaultState.ensureRuntime(app);
  const containerPath = runtime.containingPath(dv.container);
  const day = runtime.today();

  /** The leaf this entry renders in; another page's leaf is never touched. */
  let leaf = null;
  if (dv.container && app.workspace && typeof app.workspace.iterateAllLeaves === "function") {
    app.workspace.iterateAllLeaves((candidate) => {
      const view = candidate && candidate.view;
      if (!leaf && view && view.containerEl && view.containerEl.contains(dv.container)) {
        leaf = candidate;
      }
    });
  }

  // An embed of this entry on another page only reports the current day:
  // resolving there would move that page's own record out of its leaf.
  if (containerPath !== ENTRY_PATH || !leaf) {
    panel.createEl("p", { text: day });
    return;
  }

  // Creating the current day runs the designated Periodic Notes command, which
  // navigates whichever leaf is active. A background entry waits instead, so a
  // stale or unrelated tab is never replaced by this render.
  const isActive = app.workspace.activeLeaf === leaf;
  if (!app.vault.getAbstractFileByPath(runtime.dailyPath(day)) && !isActive) {
    panel.createEl("p", { text: day });
    return;
  }

  // The shared period operation owns creation, readiness, identity, and the
  // single template render; this entry only decides which leaf shows the result.
  const resolved = await runtime.openPeriod("daily", day, { open: false });
  if (resolved.state !== "success") {
    panel.createEl("p", { text: "Today's note is unavailable (" + resolved.state + ")." });
    return;
  }
  const file = app.vault.getAbstractFileByPath(resolved.path);
  if (file && typeof leaf.openFile === "function") {
    await leaf.openFile(file);
    navigated = true;
  }
  // Evidence channel shared with the runtime's own startup log: what the entry
  // resolved, which note it showed, and whether this render navigated.
  vaultState.log = vaultState.log || [];
  vaultState.log.push({
    at: Date.now(),
    event: "today-entry-resolved",
    day,
    path: resolved.path,
    existing: resolved.existing === true,
    navigated,
  });
} catch (error) {
  // A failed setup, resolution, or navigation leaves a readable entry page
  // instead of an empty block; nothing else is mutated on this path.
  unavailable();
}
