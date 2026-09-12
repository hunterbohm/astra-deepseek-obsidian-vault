```dataviewjs
(async () => {
  const app = window.app;
  // Idempotent render guard: Dataview does not await this async renderer, so an
  // overlapping re-render could append a second copy of the controls. Clear
  // this block's own container and only let the newest render build. Stored
  // Type/Topic filters live in the runtime and survive reactive Dataview
  // rerenders; they reset only when the page is opened through the native leaf.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoResourcesCollectionRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoResourcesCollectionRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Resources unavailable.");
    return;
  }
  const dashboard = await runtime.getResourcesDashboard(containerPath);
  if (container.dataset.demoResourcesCollectionRender !== token) return;
  if (dashboard.state !== "success") {
    dv.paragraph("Resources unavailable.");
    return;
  }
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");

  // Keyboard focus continuity across a filter redraw, reusing the accepted
  // record/task dashboard pattern: remember the activated control, scoped to
  // this page and leaf, and restore it only when the redraw itself lost focus.
  const FOCUS_SLOT = "resourcesCollectionFocus";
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

  const controls = container.createDiv({ cls: "demo-resources-controls" });
  // Contextual creation control (C7): the same QuickAdd Resource route the
  // record panel uses, with this page as the explicit containing source.
  const actions = controls.createDiv({ cls: "demo-resources-actions" });
  const newResource = actions.createEl("button", {
    text: "New Resource",
    cls: "demo-resources-new demo-primary",
  });
  newResource.dataset.control = "new:resource";
  newResource.addEventListener("click", () => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId: null });
    const available = app.commands.executeCommandById(
      "quickadd:choice:ea2e1c3b-1301-4a9a-a640-2db09508da7d"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Resource capture is unavailable.");
    }
  });
  const filterRows = controls.createDiv({ cls: "demo-resources-filters" });
  const activeSlot = controls.createDiv({ cls: "demo-resources-active" });
  const resultsBox = container.createDiv({ cls: "demo-resources-results" });
  const integrityBox = container.createDiv({ cls: "demo-resources-integrity" });

  const remember = (element, kind, key) => {
    if (document.activeElement === element) {
      focusStore.pending = {
        containerPath,
        kind,
        key,
        controls,
        leaf: leafElementFor(element),
        at: Date.now(),
      };
    }
  };
  const act = (element, kind, key, handler) => {
    element.dataset.control = kind + ":" + key;
    element.addEventListener("click", async () => {
      remember(element, kind, key);
      try {
        await handler();
      } catch (error) {
        runtime.notify("Action failed: " + (error && error.message ? error.message : error));
      }
    });
    return element;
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
        if (!pending || !pending.controls) return;
        const target = event.target;
        if (target && pending.controls.contains(target)) {
          const descriptor = target.dataset ? target.dataset.control : null;
          if (descriptor) {
            const separator = descriptor.indexOf(":");
            pending.kind = descriptor.slice(0, separator);
            pending.key = descriptor.slice(separator + 1);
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
    const applied = await runtime.setResourcesFilters(containerPath, next);
    if (seq !== filterSeq) return;
    if (container.dataset.demoResourcesCollectionRender !== token) return;
    if (applied.state !== "success") {
      runtime.notify("Filters could not be applied.");
      return;
    }
    paint(applied);
    restoreFocus();
  };

  // Explicit resource Archive action (ticket 14): the selected row is named,
  // the user confirms, and the runtime performs and verifies the move. A
  // collision offers the distinct-name resolution rather than moving or
  // reporting success silently.
  // Focus: opening the inline panel moves focus to its primary control, and
  // Cancel returns focus to the row's Archive trigger — resolved freshly from
  // the rendered rows, so a repaint still lands on the visible node.
  const focusRowTrigger = (rowId) => {
    const target = resultsBox.querySelector('[data-control="archive:' + rowId + '"]');
    if (target && !target.disabled) {
      target.focus();
      if (document.activeElement === target) {
        focusStore.pending = null;
        return true;
      }
    }
    return false;
  };
  // A native move is followed by a delayed Dataview re-render (measured at
  // 2-4s, later after a reload) that replaces the controls this flow was using,
  // and one leaf can hold an earlier render besides the live one. So this flow
  // never hunts the leaf for a control: it arms a descriptor on the page's own
  // controls before the move, and the render-time restore below re-arms it, so
  // every later render can land focus on its own fresh control instead of the
  // document body. This landing only covers the case where no re-render
  // consumed the descriptor yet, and it acts on this render's own controls in
  // the same page and active leaf, only when focus was actually lost.
  const leafFor = (containerEl) => {
    let found = null;
    app.workspace.iterateAllLeaves((leaf) => {
      const viewInstance = leaf && leaf.view;
      if (!found && viewInstance && viewInstance.containerEl === containerEl) found = leaf;
    });
    return found;
  };
  // A control counts as shown only when it is connected, enabled and actually
  // laid out: an earlier render can stay in the DOM with a 0x0 box, and focus
  // must never move to it. Obsidian's isShown() is not sufficient alone, so
  // layout is checked directly as well.
  const shown = (element) => {
    if (!element || element.disabled || !document.contains(element)) return false;
    if (typeof element.isShown === "function" && element.isShown()) return true;
    if (element.offsetParent !== null) return true;
    const rects = element.getClientRects ? element.getClientRects() : null;
    return !!rects && rects.length > 0 && element.getBoundingClientRect().width > 0;
  };
  // This render's own leaf, on this page, and only while it is the active one:
  // neither a navigated leaf nor a background split may take focus.
  const currentPageLeaf = () => {
    const containerEl = leafElementFor(controls);
    const leaf = containerEl ? leafFor(containerEl) : null;
    const viewInstance = leaf && leaf.view;
    if (!viewInstance || !viewInstance.file) return null;
    if (viewInstance.file.path !== containerPath) return null;
    if (app.workspace.activeLeaf && app.workspace.activeLeaf !== leaf) return null;
    return leaf;
  };
  const landAfterArchive = (panel) => {
    const active = document.activeElement;
    const lostFocus =
      !active ||
      active === document.body ||
      !document.contains(active) ||
      (panel ? panel.contains(active) : false);
    if (!lostFocus) return false;
    if (!currentPageLeaf()) return false;
    const target =
      controls.querySelector('[data-control="filter:type:all"]') ||
      controls.querySelector("button:not([disabled])");
    if (!shown(target)) return false;
    target.focus();
    return document.activeElement === target;
  };
  const openRowArchive = (item, row, filters) => {
    if (item.querySelector(".demo-archive-confirm")) return;
    const box = item.createDiv({ cls: "demo-archive-confirm" });
    const label = row.title ? String(row.title) : displayName(row.path);
    box.createEl("span", { text: "Archive " + label + "?" });
    async function runArchive(targetPath) {
      // Armed before the move: a re-render can land while the move is in
      // flight, and only an already-armed descriptor survives it. It points at
      // the collection's own stable control on this page and carries one
      // absolute expiry, so no later render can extend it.
      const armedAt = Date.now();
      const armed = {
        containerPath,
        kind: "filter",
        key: "type:all",
        controls,
        leaf: leafElementFor(resultsBox),
        at: armedAt,
        windowMs: 60000,
        expiresAt: armedAt + 60000,
      };
      focusStore.pending = armed;
      const result = await runtime.archiveRecord({
        operationId: runtime.newOperationId(),
        recordId: row.id,
        targetPath: targetPath || null,
      });
      if (result.state === "success") {
        runtime.notify("Archived " + (result.title || label));
        await applyFilters(filters);
        // The archived row leaves this collection. If no re-render consumed the
        // descriptor above, land focus now; otherwise the render that replaced
        // these controls lands it from the same descriptor.
        landAfterArchive(box);
        return;
      }
      // A failed archive keeps the confirmation and its retry usable: the
      // armed descriptor is dropped so no later render pulls focus away from
      // the panel while the user is deciding.
      if (focusStore.pending === armed) focusStore.pending = null;
      box.createEl("p", {
        text:
          result.error && result.error.message
            ? String(result.error.message)
            : "Archive not completed (" + result.state + ").",
        cls: "demo-archive-error",
      });
      if (result.state === "conflict" && result.suggestedPath && !targetPath) {
        const use = box.createEl("button", {
          text: "Archive as " + displayName(result.suggestedPath),
        });
        use.dataset.control = "archive:resolve";
        use.addEventListener("click", () => {
          void runArchive(result.suggestedPath);
        });
        use.focus();
      } else {
        // No resolution to offer: keep the confirmation itself focused so a
        // retry is one keystroke away and no later render pulls focus away.
        yes.focus();
      }
    }
    const yes = box.createEl("button", { text: "Archive", cls: "demo-primary" });
    yes.dataset.control = "archive:confirm";
    yes.addEventListener("click", () => {
      void runArchive(null);
    });
    const no = box.createEl("button", { text: "Cancel" });
    no.dataset.control = "archive:cancel";
    no.addEventListener("click", () => {
      box.remove();
      focusRowTrigger(row.id);
    });
    yes.focus();
  };

  const filterSelect = (parent, label, facets, value, kind, next) => {
    const select = parent.createEl("select", { cls: "demo-resource-select" });
    select.setAttribute("aria-label", label);
    select.dataset.control = "filter:" + kind + ":all";
    select.createEl("option", { text: "All " + label.toLowerCase(), value: "" }).value = "";
    for (const facet of facets) {
      const option = select.createEl("option", { text: facet.label + " (" + facet.count + ")" });
      option.value = facet.value;
    }
    select.value = value || "";
    select.addEventListener("change", async () => {
      remember(select, "filter", kind + ":all");
      try { await applyFilters(next(select.value || null)); }
      catch (error) { runtime.notify("Filters could not be applied: " + error.message); }
    });
  };

  function paint(state) {
    const filters = state.filters || { type: null, topic: null };
    filterRows.empty();
    activeSlot.empty();
    resultsBox.empty();
    integrityBox.empty();

    filterSelect(filterRows, "Types", state.facets.types, filters.type, "type",
      (type) => ({ type, topic: filters.topic }));
    if (state.facets.topics.length > 0) {
      filterSelect(filterRows, "Topics", state.facets.topics, filters.topic, "topic",
        (topic) => ({ type: filters.type, topic }));
    }

    if (state.activeFilters.length > 0) {
      activeSlot.createSpan({
        text: "Filters: " + state.activeFilters.map((entry) => entry.label).join(", "),
      });
      const reset = activeSlot.createEl("button", { text: "Reset", cls: "demo-filter-reset" });
      act(reset, "filter", "reset", () =>
        applyFilters({ type: null, topic: null })
      );
    }

    const errors = state.integrity && state.integrity.errors ? state.integrity.errors : [];
    if (errors.length > 0) {
      integrityBox.createEl("p", {
        text:
          errors.length === 1
            ? "1 resource record needs review."
            : errors.length + " resource records need review.",
      });
      const list = integrityBox.createEl("ul");
      for (const error of errors) {
        list.createEl("li", {
          text: error && error.message ? String(error.message) : "Record needs review.",
        });
      }
    }

    if (state.rows.length === 0) {
      resultsBox.createEl("p", { text: "No resources." });
      return;
    }
    const list = resultsBox.createEl("ul", { cls: "demo-resource-list" });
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
      const meta = [row.resourceTypeLabel];
      if (row.topics.length > 0) meta.push(row.topics.join(", "));
      item.createSpan({ text: meta.filter(Boolean).join(" · ") });
      const archiveAction = item.createEl("button", { text: "Archive", cls: "demo-archive-row" });
      archiveAction.dataset.control = "archive:" + row.id;
      archiveAction.addEventListener("click", () => {
        remember(archiveAction, "archive", row.id);
        openRowArchive(item, row, state.filters);
      });
    }
  }

  // Focus continuity for this page. A descriptor is kept rather than consumed,
  // so a delayed Dataview re-render can still land focus on its own fresh
  // control instead of the document body. It keeps one absolute expiry, acts
  // only when focus was actually lost, only on this page in the active leaf,
  // and only on a control that is really shown — an earlier render left in the
  // DOM never receives focus. Any focus the user moves elsewhere clears it.
  function restoreFocus() {
    const pending = focusStore.pending;
    if (!pending || pending.containerPath !== containerPath) return;
    const pendingLeaf = leafElementFor(dv.container);
    if (!pending.leaf || pending.leaf !== pendingLeaf) return;
    const expiresAt = pending.expiresAt || pending.at + (pending.windowMs || 15000);
    if (Date.now() >= expiresAt) {
      focusStore.pending = null;
      return;
    }
    const leaf = pendingLeaf ? leafFor(pendingLeaf) : null;
    const viewInstance = leaf && leaf.view;
    if (!viewInstance || !viewInstance.file) return;
    if (viewInstance.file.path !== containerPath) return;
    if (app.workspace.activeLeaf && app.workspace.activeLeaf !== leaf) return;
    const focusLost =
      !document.activeElement ||
      document.activeElement === document.body ||
      !document.contains(document.activeElement);
    if (!focusLost) return;
    let target = controls.querySelector(
      '[data-control="' + pending.kind + ":" + pending.key + '"]'
    );
    if (!shown(target)) target = controls.querySelector("button:not([disabled])");
    if (!shown(target)) return;
    // Rebind the descriptor to this render before focusing: the focusin handler
    // compares the target against pending.controls, and this render's controls
    // are the live ones.
    pending.controls = controls;
    pending.leaf = pendingLeaf;
    target.focus();
  }

  paint(dashboard);
  restoreFocus();
})();
```
