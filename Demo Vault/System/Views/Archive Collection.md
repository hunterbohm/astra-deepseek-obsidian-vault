```dataviewjs
(async () => {
  const app = window.app;
  // Idempotent render guard: Dataview does not await this async renderer, so an
  // overlapping re-render could append a second copy of the controls. Clear
  // this block's own container and only let the newest render build. The stored
  // Type filter lives in the runtime and survives reactive Dataview rerenders;
  // it resets only when the page is opened through the native leaf.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoArchiveCollectionRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoArchiveCollectionRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Archive unavailable.");
    return;
  }
  const browser = await runtime.getArchiveBrowser(containerPath);
  if (container.dataset.demoArchiveCollectionRender !== token) return;
  if (browser.state !== "success") {
    dv.paragraph("Archive unavailable.");
    return;
  }
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");
  const linkTarget = (value) =>
    String(value == null ? "" : value)
      .replace(/^\[\[|\]\]$/g, "")
      .split("|")[0]
      .split("#")[0]
      .trim();

  // Keyboard focus continuity across a filter redraw, reusing the accepted
  // collection pattern: remember the activated control, scoped to this page and
  // leaf, and restore it only when the redraw itself lost focus.
  const FOCUS_SLOT = "archiveCollectionFocus";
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
      const viewInstance = leaf && leaf.view;
      if (!found && viewInstance && viewInstance.containerEl && viewInstance.containerEl.contains(element)) {
        found = viewInstance.containerEl;
      }
    });
    return found;
  };

  const controls = container.createDiv({ cls: "demo-archive-controls" });
  const filterRows = controls.createDiv({ cls: "demo-archive-filters" });
  const activeSlot = controls.createDiv({ cls: "demo-archive-active" });
  const resultsBox = container.createDiv({ cls: "demo-archive-results" });
  const integrityBox = container.createDiv({ cls: "demo-archive-integrity" });

  const remember = (element, key) => {
    if (document.activeElement === element) {
      focusStore.pending = {
        containerPath,
        key,
        actions: controls,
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
        if (!pending || !pending.actions) return;
        const target = event.target;
        if (target && pending.actions.contains(target)) {
          const descriptor = target.dataset ? target.dataset.control : null;
          if (descriptor) {
            pending.key = descriptor;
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

  // The runtime owns the filter state; a stale query must not repaint over a
  // newer selection.
  let filterSeq = 0;
  const applyFilters = async (next) => {
    const seq = ++filterSeq;
    const applied = await runtime.setArchiveFilters(containerPath, next);
    if (seq !== filterSeq) return;
    if (container.dataset.demoArchiveCollectionRender !== token) return;
    if (applied.state !== "success") {
      runtime.notify("Filters could not be applied.");
      return;
    }
    paint(applied);
    restoreFocus();
  };

  const filterButton = (parent, label, active, key, next) => {
    const button = parent.createEl("button", {
      text: label,
      cls: active ? "demo-filter demo-filter-active" : "demo-filter",
    });
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.dataset.control = key;
    button.addEventListener("click", async () => {
      remember(button, key);
      try {
        await applyFilters(next);
      } catch (error) {
        runtime.notify("Action failed: " + (error && error.message ? error.message : error));
      }
    });
    return button;
  };

  const appendLink = (parent, value) => {
    const target = linkTarget(value);
    if (!target) return;
    const link = parent.createEl("a", {
      text: displayName(target),
      cls: "internal-link",
      href: target,
    });
    link.dataset.href = target;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(target, "", false);
    });
  };

  function paint(state) {
    const filters = state.filters || { type: null };
    filterRows.empty();
    activeSlot.empty();
    resultsBox.empty();
    integrityBox.empty();

    const typeRow = filterRows.createDiv({ cls: "demo-filter-row" });
    typeRow.createEl("span", { text: "Type", cls: "demo-filter-label" });
    filterButton(typeRow, "All", filters.type === null, "filter:all", { type: null });
    for (const facet of state.facets.types) {
      filterButton(
        typeRow,
        facet.label + " (" + facet.count + ")",
        filters.type === facet.value,
        "filter:" + facet.value,
        { type: filters.type === facet.value ? null : facet.value }
      );
    }

    if (state.activeFilters.length > 0) {
      activeSlot.createSpan({
        text: "Filters: " + state.activeFilters.map((entry) => entry.label).join(", "),
      });
      const reset = activeSlot.createEl("button", { text: "Reset", cls: "demo-filter-reset" });
      reset.dataset.control = "filter:reset";
      reset.addEventListener("click", () => applyFilters({ type: null }));
    }

    const errors = state.integrity && state.integrity.errors ? state.integrity.errors : [];
    if (errors.length > 0) {
      integrityBox.createEl("p", {
        text:
          errors.length === 1
            ? "1 archived record needs review."
            : errors.length + " archived records need review.",
      });
      const reviewList = integrityBox.createEl("ul");
      for (const error of errors) {
        reviewList.createEl("li", {
          text: error && error.message ? String(error.message) : "Record needs review.",
        });
      }
    }

    if (state.rows.length === 0) {
      resultsBox.createEl("p", { text: "Archive is empty." });
      return;
    }
    const list = resultsBox.createEl("ul", { cls: "demo-archive-list" });
    for (const row of state.rows) {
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
      const meta = [row.typeLabel, row.detail, "Archived"];
      if (row.topics && row.topics.length > 0) meta.push(row.topics.join(", "));
      item.createSpan({ text: " \u00b7 " + meta.filter(Boolean).join(" \u00b7 ") });
      const associations = []
        .concat(row.areas || [], row.projects || [], row.clients || [], row.contacts || []);
      if (associations.length > 0) {
        const associationBox = item.createDiv({ cls: "demo-archive-associations" });
        associations.forEach((value, index) => {
          if (index > 0) associationBox.createSpan({ text: ", " });
          appendLink(associationBox, value);
        });
      }
    }
  }

  function restoreFocus() {
    const pending = focusStore.pending;
    if (!pending || pending.containerPath !== containerPath) return;
    const sameLeaf = !!pending.leaf && pending.leaf === leafElementFor(dv.container);
    if (!sameLeaf) return;
    const focusLost =
      !document.activeElement ||
      document.activeElement === document.body ||
      !document.contains(document.activeElement);
    const fresh = Date.now() - pending.at < 15000;
    focusStore.pending = null;
    if (!focusLost || !fresh) return;
    let target = controls.querySelector('[data-control="' + pending.key + '"]');
    if (!target || target.disabled) target = controls.querySelector("button:not([disabled])");
    if (target && !target.disabled) target.focus();
  }

  paint(browser);
  restoreFocus();
})();
```
