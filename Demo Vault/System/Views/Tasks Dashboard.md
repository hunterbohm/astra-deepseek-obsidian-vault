```dataviewjs
(async () => {
  const app = window.app;
  const runtime = await window.demoVault.ensureRuntime(app);
  const containerPath = runtime.containingPath(dv.container);
  if (!containerPath) {
    dv.paragraph("Task views are unavailable.");
    return;
  }
  const dashboard = await runtime.getTaskDashboard(containerPath);
  if (dashboard.state !== "success") {
    dv.paragraph("Task views are unavailable.");
    return;
  }

  // Keyboard focus continuity across the generated-region rewrite: remember
  // the control that held focus when it was activated, scoped to this
  // dashboard's page and leaf, and restore it after the redraw. Focus that
  // moved outside the dashboard controls is never stolen back.
  const FOCUS_SLOT = "tasksDashboardFocus";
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
      const view = leaf && leaf.view;
      if (!found && view && view.containerEl && view.containerEl.contains(element)) {
        found = view.containerEl;
      }
    });
    return found;
  };
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");

  const controls = dv.container.createDiv({ cls: "demo-tasks-controls" });

  const act = (button, handler, kind, key) => {
    if (kind) button.dataset.control = kind + ":" + key;
    button.addEventListener("click", async () => {
      // Only a control the user actually focused activates continuity; a
      // programmatic click without focus must not start a restore.
      if (kind && document.activeElement === button) {
        focusStore.pending = {
          containerPath,
          kind,
          key,
          controls,
          leaf: leafElementFor(button),
          at: Date.now(),
        };
      }
      try {
        await handler();
      } catch (error) {
        runtime.notify("Action failed: " + (error && error.message ? error.message : error));
      }
    });
    return button;
  };

  // The focus listener belongs to whichever Dataview component currently
  // renders this block: it is (re)installed when the owning component changes
  // and ownership is released on unload, so a re-render always gets a live
  // cancellation handler instead of a stale flag.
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
          // Focus left this dashboard's controls (editor, another pane):
          // cancel the restore so focus is never stolen back.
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

  const actions = controls.createDiv({ cls: "demo-tasks-actions" });
  const newTaskButton = actions.createEl("button", { text: "New Task", cls: "demo-primary" });
  // Descriptor only: activating New Task does not write the region, so it never
  // starts a focus restore, but focus moved to it still lands back here.
  newTaskButton.dataset.control = "new:new";
  act(newTaskButton, async () => {
    const file = app.vault.getAbstractFileByPath(containerPath);
    const cache = file ? app.metadataCache.getFileCache(file) : null;
    const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
    window.demoVault.setCaptureContext({
      sourcePath: containerPath,
      sourceId: frontmatter.id ? String(frontmatter.id) : null,
    });
    const available = app.commands.executeCommandById(
      "quickadd:choice:e5f2406e-1b2c-4520-962a-d51c7300d747"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Task capture is unavailable.");
    }
  });

  const write = async (selection) => {
    const written = await runtime.setTaskDashboard(containerPath, selection);
    if (written.state !== "success") {
      runtime.notify("Task view could not be changed.");
    }
  };

  const tabs = controls.createDiv({ cls: "demo-tasks-tabs" });
  tabs.setAttribute("role", "tablist");
  const tabButtons = [];
  for (const tab of dashboard.tabs) {
    const button = tabs.createEl("button", {
      text: tab.label,
      cls: tab.active ? "demo-tab demo-tab-active" : "demo-tab",
    });
    button.setAttribute("aria-pressed", tab.active ? "true" : "false");
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", tab.active ? "true" : "false");
    button.tabIndex = tab.active ? 0 : -1;
    tabButtons.push(button);
    act(
      button,
      () => write(tab.dashboardSelection || runtime.taskTabSelection(tab.id)),
      "tab",
      tab.id
    );
  }

  tabButtons.forEach((button, index) => {
    button.addEventListener("keydown", (event) => {
      let next = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % tabButtons.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + tabButtons.length) % tabButtons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabButtons.length - 1;
      if (next === null) return;
      event.preventDefault();
      tabButtons.forEach((entry, i) => { entry.tabIndex = i === next ? 0 : -1; });
      tabButtons[next].focus();
    });
  });

  if (dashboard.activeTab === "archived") {
    const filters = controls.createDiv({ cls: "demo-tasks-filters" });
    for (const filter of dashboard.archived.filters) {
      const chip = filters.createEl("button", {
        text: filter.label,
        cls: filter.active ? "demo-chip demo-chip-active" : "demo-chip",
      });
      chip.setAttribute("aria-pressed", filter.active ? "true" : "false");
      act(
        chip,
        async () => {
          const next = runtime.toggleTaskArchivedFilter(
            filter.id,
            dashboard.archived.activeFilterIds
          );
          await write(runtime.dashboardArchivedSelection(next));
        },
        "chip",
        filter.id
      );
    }
    const reset = filters.createEl("button", { text: "Reset", cls: "demo-reset" });
    if (!dashboard.archived.resetAvailable) reset.setAttribute("disabled", "disabled");
    act(
      reset,
      () => write(runtime.dashboardArchivedSelection(["completed", "cancelled"])),
      "reset",
      "reset"
    );
  }

  // Context filters (Area/Project): they alter only this dashboard's generated
  // views, reset when the dashboard is opened through the native leaf, and are
  // always visible while active. A real select change rewrites an often
  // identical page region, which produces no Dataview redraw, so the visible
  // filter state is updated in place from the authoritative runtime state with
  // a staleness guard for overlapping changes.
  const contextOptions = await runtime.query("context-options");
  if (contextOptions.state === "success") {
    const filterBar = controls.createDiv({ cls: "demo-context-filters" });
    const activeLinks = dashboard.filters || {};
    // Stored filters are normalized (no brackets); option values are wikilinks.
    // Compare canonically so an active filter is shown and retained when the
    // other select changes. The runtime owns the canonical rule.
    const canonicalLink = (value) => runtime.canonicalLink(value);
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
    const summarySlot = filterBar.createDiv({ cls: "demo-context-summary" });
    let filterSeq = 0;
    const titleFor = (filter) => {
      const pool =
        filter.kind === "areas"
          ? contextOptions.areas
          : filter.kind === "clients"
            ? contextOptions.clients || []
            : contextOptions.projects;
      const match = pool.find(
        (entry) => canonicalLink(entry.link) === canonicalLink(filter.value)
      );
      return match && match.title ? String(match.title) : displayName(filter.value);
    };
    /** @type {HTMLSelectElement | null} */
    let areaFilter = null;
    /** @type {HTMLSelectElement | null} */
    let projectFilter = null;
    /** @type {HTMLSelectElement | null} */
    let clientFilter = null;
    const renderSummary = (state) => {
      summarySlot.empty();
      const active = state && state.activeFilters ? state.activeFilters : [];
      if (active.length === 0) return;
      summarySlot.createEl("span", {
        cls: "demo-context-active",
        text: "Filters: " + active.map(titleFor).join(" \u00b7 "),
      });
      const clear = summarySlot.createEl("button", { text: "Reset filters", cls: "demo-reset" });
      clear.dataset.control = "filter:reset";
      clear.addEventListener("click", () => {
        const hadFocus = document.activeElement === clear;
        remember(clear, "filter", "reset");
        void applyFilters({ reset: true }).then(() => {
          if (hadFocus && !document.contains(clear) && areaFilter) areaFilter.focus();
        });
      });
    };
    const syncSelects = (filters) => {
      const areaActive = (filters.areas || [])[0] || "";
      const areaEntry = contextOptions.areas.find(
        (entry) => canonicalLink(entry.link) === canonicalLink(areaActive)
      );
      if (areaFilter) areaFilter.value = areaEntry ? areaEntry.link : "";
      const projectActive = (filters.projects || [])[0] || "";
      const projectEntry = contextOptions.projects.find(
        (entry) => canonicalLink(entry.link) === canonicalLink(projectActive)
      );
      if (projectFilter) projectFilter.value = projectEntry ? projectEntry.link : "";
      const clientActive = (filters.clients || [])[0] || "";
      const clientEntry = (contextOptions.clients || []).find(
        (entry) => canonicalLink(entry.link) === canonicalLink(clientActive)
      );
      if (clientFilter) clientFilter.value = clientEntry ? clientEntry.link : "";
    };
    const applyFilters = async (options = {}) => {
      const seq = ++filterSeq;
      const next = options.reset
        ? {}
        : {
            areas: areaFilter && areaFilter.value ? [areaFilter.value] : [],
            projects: projectFilter && projectFilter.value ? [projectFilter.value] : [],
            clients: clientFilter && clientFilter.value ? [clientFilter.value] : [],
          };
      const applied = await runtime.setTaskDashboardFilters(containerPath, next);
      if (seq !== filterSeq) return; // a newer selection owns the control state
      if (applied.state !== "success") {
        runtime.notify("Filters could not be applied.");
        return;
      }
      const state = await runtime.getTaskDashboard(containerPath);
      if (seq !== filterSeq) return;
      if (state.state !== "success") return;
      syncSelects(state.filters || {});
      renderSummary(state);
    };
    const buildSelect = (ariaLabel, entries, active, kind) => {
      const select = filterBar.createEl("select", { cls: "demo-filter-select" });
      select.setAttribute("aria-label", ariaLabel);
      select.dataset.control = "filter:" + kind;
      const none = document.createElement("option");
      none.value = "";
      none.textContent = ariaLabel;
      select.appendChild(none);
      for (const entry of entries) {
        const option = document.createElement("option");
        option.value = entry.link;
        option.textContent = String(entry.title);
        select.appendChild(option);
      }
      const activeMatch = entries.find(
        (entry) => canonicalLink(entry.link) === canonicalLink(active)
      );
      select.value = activeMatch ? activeMatch.link : "";
      select.addEventListener("change", async () => {
        remember(select, "filter", kind);
        await applyFilters();
      });
      return select;
    };
    const activeArea = (activeLinks.areas || [])[0] || "";
    const activeProject = (activeLinks.projects || [])[0] || "";
    const activeClient = (activeLinks.clients || [])[0] || "";
    areaFilter = buildSelect("Area", contextOptions.areas, activeArea, "areas");
    projectFilter = buildSelect("Project", contextOptions.projects, activeProject, "projects");
    clientFilter = buildSelect(
      "Client",
      contextOptions.clients || [],
      activeClient,
      "clients"
    );
    renderSummary({ activeFilters: dashboard.activeFilters || [] });
  }

  // Restore focus only when the redraw itself lost it, in this dashboard's
  // own leaf, for the control the user last reached. A render in another leaf
  // of the same page leaves the request intact for the owning leaf.
  const pending = focusStore.pending;
  if (pending && pending.containerPath === containerPath) {
    const sameLeaf = !!pending.leaf && pending.leaf === leafElementFor(dv.container);
    if (sameLeaf) {
      const focusLost =
        !document.activeElement ||
        document.activeElement === document.body ||
        !document.contains(document.activeElement);
      const fresh = Date.now() - pending.at < 15000;
      focusStore.pending = null;
      if (focusLost && fresh) {
        let target = controls.querySelector(
          '[data-control="' + pending.kind + ":" + pending.key + '"]'
        );
        if (!target || target.disabled) {
          target =
            controls.querySelector(".demo-tab-active") ||
            controls.querySelector("button:not([disabled])");
        }
        if (target && !target.disabled) target.focus();
      }
    }
  }
})();
```
