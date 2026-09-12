```dataviewjs
(async () => {
  const app = window.app;
  // Dataview does not await this async renderer, so a re-render (tab switch,
  // page write, metadata refresh) can overlap the previous run. Clear this
  // block's own container and only let the newest render build.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoAreaRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoAreaRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Area unavailable.");
    return;
  }
  const dashboard = await runtime.getAreaDashboard(containerPath);
  if (container.dataset.demoAreaRender !== token) return;
  if (dashboard.state !== "success") {
    dv.paragraph("Area unavailable.");
    return;
  }
  const record = dashboard.record;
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

  // Keyboard focus continuity across the generated-region rewrite, mirroring
  // the accepted record/tasks dashboard pattern: remember the control the user
  // activated, scoped to this page and leaf, and restore it after the redraw.
  const FOCUS_SLOT = "areaDashboardFocus";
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
  const controls = container.createDiv({ cls: "demo-record-controls" });
  const rememberFocus = (element, kind, key) => {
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
      rememberFocus(element, kind, key);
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

  // Contextual creation (C3/C6): both actions carry this area's path and
  // record ID, so the shared QuickAdd capture prefills the area and stores the
  // source page as the new record's origin.
  const openCapture = (choiceId, label) => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId: record.id });
    const available = app.commands.executeCommandById("quickadd:choice:" + choiceId);
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify(label + " capture is unavailable.");
    }
  };
  const actions = controls.createDiv({ cls: "demo-record-actions" });
  const newTask = actions.createEl("button", { text: "New Task", cls: "demo-primary" });
  newTask.dataset.control = "new:task";
  newTask.addEventListener("click", () =>
    openCapture("e5f2406e-1b2c-4520-962a-d51c7300d747", "Task")
  );
  const newProject = actions.createEl("button", { text: "New Project" });
  newProject.dataset.control = "new:project";
  newProject.addEventListener("click", () =>
    openCapture("88f6c639-e447-4923-b51f-a09440cf21b7", "Project")
  );

  const writeTab = async (tabId) => {
    const written = await runtime.setRecordTab(containerPath, tabId);
    if (written.state !== "success") runtime.notify("Area view could not be changed.");
  };
  // One tab row, keyboard-operable as a roving tablist: Left/Right and
  // Home/End move focus without activating, Enter/Space activates. Tab ids
  // come from the runtime; the labels are this view's own text.
  const TAB_LABELS = { overview: "Overview", projects: "Projects", tasks: "Tasks", resources: "Resources" };
  const tabs = controls.createDiv({ cls: "demo-record-tabs" });
  tabs.setAttribute("role", "tablist");
  const tabButtons = [];
  for (const tabId of dashboard.tabs) {
    const active = tabId === dashboard.activeTab;
    const button = tabs.createEl("button", {
      text: TAB_LABELS[tabId] || tabId,
      cls: active ? "demo-tab demo-tab-active" : "demo-tab",
    });
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", active ? "true" : "false");
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.tabIndex = active ? 0 : -1;
    tabButtons.push(button);
    act(button, "tab", tabId, () => writeTab(tabId));
    button.dataset.tabId = tabId;
  }
  tabButtons.forEach((button, index) => {
    button.addEventListener("keydown", (event) => {
      let next = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        next = (index + 1) % tabButtons.length;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        next = (index - 1 + tabButtons.length) % tabButtons.length;
      } else if (event.key === "Home") {
        next = 0;
      } else if (event.key === "End") {
        next = tabButtons.length - 1;
      }
      if (next === null) return;
      event.preventDefault();
      tabButtons.forEach((entry, entryIndex) => {
        entry.tabIndex = entryIndex === next ? 0 : -1;
      });
      tabButtons[next].focus();
    });
  });

  const renderReview = (parent, errors, label) => {
    if (!Array.isArray(errors) || errors.length === 0) return;
    const box = parent.createDiv({ cls: "demo-record-review" });
    box.createEl("p", {
      text:
        errors.length === 1
          ? "1 " + label + " needs review."
          : errors.length + " " + label + " need review.",
    });
    const list = box.createEl("ul");
    for (const error of errors) {
      const item = list.createEl("li");
      item.createSpan({
        text: error && error.message ? String(error.message) : "Relationship needs review.",
      });
    }
  };

  // Overview: at-a-glance counts from the shared read models, plus the client
  // directory (which the Clients page carries above the tabs).
  if (dashboard.activeTab === "overview") {
    const summary = controls.createDiv({ cls: "demo-record-summary demo-area-summary" });
    const field = (label, value) => {
      const row = summary.createDiv({ cls: "demo-record-field" });
      row.createEl("span", { text: label, cls: "demo-record-label" });
      row.createEl("span", { text: value, cls: "demo-record-value" });
      return row;
    };
    const tasks = dashboard.summary.tasks;
    field("Open tasks", String(tasks.open));
    field(
      "Needs attention",
      tasks.overdue + " overdue \u00b7 " + tasks.today + " today"
    );
    const projects = dashboard.summary.projects;
    field("Projects", String(projects.total));
    field(
      "Project status",
      projects.byStatus.length > 0
        ? projects.byStatus.map((entry) => entry.label + " " + entry.count).join(" \u00b7 ")
        : "None"
    );
  }

  // Projects: one shared record set with the area's status/client filters.
  /** @type {HTMLElement | null} */
  let projectsSlot = null;
  /** @type {HTMLSelectElement | null} */
  let statusSelect = null;
  let clientSelect = null;
  const renderProjects = (state) => {
    if (!projectsSlot) return;
    projectsSlot.empty();
    if (!state.projects || state.projects.length === 0) {
      projectsSlot.createEl("p", {
        text:
          state.activeFilters && state.activeFilters.length > 0
            ? "No projects match these filters."
            : "No projects.",
      });
      return;
    }
    const list = projectsSlot.createEl("ul");
    for (const project of state.projects) {
      const item = list.createEl("li");
      addInternalLink(item, project.path, project.title ? String(project.title) : displayName(project.path));
      const meta = [];
      if (project.statusLabel) meta.push(String(project.statusLabel));
      if (project.clientTitle) meta.push(String(project.clientTitle));
      meta.push(
        String(project.openTaskCount || 0) +
          (Number(project.openTaskCount || 0) === 1 ? " open task" : " open tasks")
      );
      if (project.needsReadyAction) meta.push("No Ready action");
      item.createSpan({ text: " \u00b7 " + meta.join(" \u00b7 ") });
    }
  };
  if (dashboard.activeTab === "overview" && dashboard.projects && dashboard.projects.length > 0) {
    projectsSlot = controls.createDiv({ cls: "demo-record-projects demo-area-projects" });
    renderProjects(dashboard);
  }
  if (dashboard.activeTab === "projects") {
    // C7 order: visible filters first, then the filtered content they control.
    const filterBar = controls.createDiv({ cls: "demo-context-filters" });
    const summarySlot = filterBar.createDiv({ cls: "demo-context-summary" });
    let filterSeq = 0;
    const renderFilterSummary = (state) => {
      summarySlot.empty();
      const active = state && state.activeFilters ? state.activeFilters : [];
      if (active.length === 0) return;
      summarySlot.createEl("span", {
        cls: "demo-context-active",
        text: "Filters: " + active.map((entry) => entry.label).join(" \u00b7 "),
      });
    };
    const applyFilters = async (options = {}) => {
      const seq = ++filterSeq;
      const next = options.reset
        ? {}
        : {
            status: statusSelect && statusSelect.value ? statusSelect.value : null,
            clients: clientSelect && clientSelect.value ? [clientSelect.value] : [],
          };
      const applied = await runtime.setAreaFilters(containerPath, next);
      if (seq !== filterSeq) return;
      if (applied.state !== "success") {
        runtime.notify("Filters could not be applied.");
        return;
      }
      renderProjects(applied);
      renderFilterSummary(applied);
    };
    const buildSelect = (label, entries, activeValue, key) => {
      const select = filterBar.createEl("select", { cls: "demo-filter-select" });
      select.setAttribute("aria-label", label);
      select.dataset.control = "filter:" + key;
      for (const entry of entries) {
        const option = document.createElement("option");
        option.value = entry.value;
        option.textContent = String(entry.label);
        select.appendChild(option);
      }
      select.value = activeValue == null ? "" : String(activeValue);
      select.addEventListener("change", () => {
        rememberFocus(select, "filter", key);
        void applyFilters();
      });
      return select;
    };
    statusSelect = buildSelect(
      "Status",
      dashboard.statusOptions || [],
      dashboard.filters.status,
      "status"
    );
    clientSelect = buildSelect(
      "Client",
      [{ value: "", label: "Client" }].concat(
        (dashboard.clientOptions || []).map((entry) => ({ value: entry.link, label: entry.title }))
      ),
      dashboard.filters.clients && dashboard.filters.clients.length > 0
        ? dashboard.filters.clients[0]
        : "",
      "clients"
    );
    const reset = filterBar.createEl("button", { text: "Reset", cls: "demo-reset" });
    reset.dataset.control = "filter:reset";
    reset.addEventListener("click", () => {
      rememberFocus(reset, "filter", "reset");
      if (statusSelect) statusSelect.value = "";
      if (clientSelect) clientSelect.value = "";
      void applyFilters({ reset: true });
    });
    projectsSlot = controls.createDiv({ cls: "demo-record-projects demo-area-projects" });
    renderFilterSummary(dashboard);
    renderProjects(dashboard);
  }
  renderReview(container, dashboard.integrity && dashboard.integrity.errors, "relationship");

  // Restore focus only when the redraw itself lost it, in this page's own
  // leaf, for the control the user last reached.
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
          target = controls.querySelector(".demo-tab-active") || controls.querySelector("button:not([disabled])");
        }
        if (target && !target.disabled) target.focus();
      }
    }
  }
})();
```
