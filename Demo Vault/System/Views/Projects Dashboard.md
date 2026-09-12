```dataviewjs
(async () => {
  const app = window.app;
  // Idempotent render guard: Dataview does not await this async renderer, so
  // an overlapping re-render only lets the newest build stand.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoProjectsRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoProjectsRender !== token) return;
  const pagePath = runtime.containingPath(container);
  if (!pagePath) {
    dv.paragraph("Projects unavailable.");
    return;
  }

  // Keyboard focus continuity across re-renders: remember the control that
  // held focus when activated and restore it after the rebuilt layout. Focus
  // that moved outside this dashboard is never stolen back.
  const FOCUS_SLOT = "projectsDashboardFocus";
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
  const addInternalLink = (parent, linkPath, label) => {
    const link = parent.createEl("a", { text: label, cls: "internal-link", href: linkPath });
    link.dataset.href = linkPath;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(linkPath, "", false);
    });
    return link;
  };

  if (
    dv.component &&
    typeof dv.component.registerDomEvent === "function" &&
    focusStore.component !== dv.component
  ) {
    focusStore.component = dv.component;
    if (!focusStore.handler) {
      focusStore.handler = (event) => {
        const pending = focusStore.pending;
        if (!pending || !pending.root) return;
        const target = event.target;
        if (target && pending.root.contains(target)) {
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
    dv.component.registerDomEvent(document, "focusin", focusStore.handler, true);
    if (typeof dv.component.register === "function") {
      dv.component.register(() => {
        if (focusStore.component === dv.component) focusStore.component = null;
      });
    }
  }

  const root = container.createDiv({ cls: "demo-projects-root" });
  // Transient interaction state (sort, terminal list) lives outside this
  // renderer so a reactive Dataview rebuild cannot silently discard it. It is
  // per page and per session only: the page marker stays the single thing
  // written to disk, and context filters still reset on a native open (C5).
  const UI_SLOT = "projectsDashboardUi";
  vaultState[UI_SLOT] = vaultState[UI_SLOT] || {};
  const uiStore = vaultState[UI_SLOT];
  const uiState =
    uiStore[pagePath] ||
    (uiStore[pagePath] = {
      showTerminal: false,
      sortKey: "title",
      sortDirection: "asc",
    });
  let showTerminal = uiState.showTerminal === true;
  let sortKey = typeof uiState.sortKey === "string" ? uiState.sortKey : "title";
  let sortDirection = uiState.sortDirection === "desc" ? "desc" : "asc";
  const rememberUi = () => {
    uiState.showTerminal = showTerminal;
    uiState.sortKey = sortKey;
    uiState.sortDirection = sortDirection;
  };
  let current = null;
  // Renderer-local request generation: only requests started by this very
  // renderer can supersede each other, so a second leaf on the same page or a
  // detached older renderer can neither cancel nor overwrite this render.
  let renderSeq = 0;

  const rememberFocus = (element, kind, key) => {
    if (document.activeElement === element) {
      focusStore.pending = {
        pagePath,
        kind,
        key,
        root,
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
  const restoreFocus = () => {
    const pending = focusStore.pending;
    if (!pending || pending.pagePath !== pagePath || !pending.root) return;
    const sameLeaf = !!pending.leaf && pending.leaf === leafElementFor(root);
    const focusLost =
      !document.activeElement ||
      document.activeElement === document.body ||
      !document.contains(document.activeElement);
    const fresh = Date.now() - pending.at < 15000;
    focusStore.pending = null;
    if (!sameLeaf || !focusLost || !fresh) return;
    let target = root.querySelector(
      '[data-control="' + pending.kind + ":" + pending.key + '"]'
    );
    if (!target || target.disabled) {
      target = root.querySelector(".demo-layout-active") || root.querySelector("button:not([disabled])");
    }
    if (target && !target.disabled) target.focus();
  };

  const openCapture = (choiceId, label) => {
    const file = app.vault.getAbstractFileByPath(pagePath);
    const cache = file ? app.metadataCache.getFileCache(file) : null;
    const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
    window.demoVault.setCaptureContext({
      sourcePath: pagePath,
      sourceId: frontmatter.id ? String(frontmatter.id) : null,
    });
    const available = app.commands.executeCommandById("quickadd:choice:" + choiceId);
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify(label + " capture is unavailable.");
    }
  };

  const renderBlocked = (result) => {
    const box = root.createDiv({ cls: "demo-projects-blocked" });
    box.createEl("p", { text: result.error.message });
    const list = box.createEl("ul");
    for (const entry of result.unresolved || []) {
      const item = list.createEl("li");
      addInternalLink(item, entry.path, entry.title || displayName(entry.path));
      item.createSpan({ text: " \u00b7 " + (entry.status || "unknown") });
    }
  };

  const moveProject = async (projectId, status) => {
    const row = current && current.rows
      ? current.rows.find((entry) => entry.id === projectId)
      : null;
    if (!row || String(row.status) === String(status)) return;
    const result = await runtime.changeProject({ projectId, status });
    if (result.state === "success") {
      runtime.notify(
        "Project status: " +
          (result.project && result.project.statusLabel ? result.project.statusLabel : status)
      );
      await render();
      return;
    }
    if (
      result.state === "conflict" &&
      result.error &&
      result.error.code === "unresolved-project-tasks"
    ) {
      await render();
      renderBlocked(result);
      return;
    }
    runtime.notify("Project status not changed (" + result.state + ").");
  };

  const applyFilters = async (next) => {
    const applied = await runtime.setPortfolioFilters(pagePath, next);
    if (applied.state !== "success") {
      runtime.notify("Filters could not be applied.");
      return;
    }
    await render();
  };

  const renderReview = (errors) => {
    const box = root.createDiv({ cls: "demo-projects-review" });
    box.createEl("p", {
      text:
        errors.length === 1
          ? "1 project record needs review."
          : errors.length + " project records need review.",
    });
    const list = box.createEl("ul");
    for (const error of errors) {
      const item = list.createEl("li");
      item.createSpan({
        text: error && error.message ? String(error.message) : "Project relationship needs review.",
      });
    }
  };

  const attentionFor = (row) => {
    if (row.needsReadyAction) return { cls: "demo-attention-badge", text: "No Ready action" };
    if (Number(row.availableNextActions || 0) > 0) {
      return { cls: "demo-attention-ok", text: "Next Actions: " + row.availableNextActions };
    }
    // Precise reasons only: a future schedule is claimed only when a Ready
    // task actually carries one; inactive projects and recurring Ready work
    // state their own reason instead.
    if (Number(row.readyScheduledAhead || 0) > 0) {
      return { cls: "demo-attention-muted", text: "Ready scheduled ahead" };
    }
    if (String(row.status) !== "active") {
      return {
        cls: "demo-attention-muted",
        text: "Ready in " + String(row.statusLabel || row.status),
      };
    }
    if (Number(row.readyRecurringCount || 0) > 0) {
      return { cls: "demo-attention-muted", text: "Ready recurring" };
    }
    return {
      cls: "demo-attention-muted",
      text: "Ready: " + Number(row.readyTaskCount || 0) + " \u00b7 Next Actions: 0",
    };
  };

  const chartList = (parent, entries) => {
    const list = parent.createEl("ul", { cls: "demo-chart-list" });
    const max = entries.reduce((peak, entry) => Math.max(peak, entry.count), 0) || 1;
    for (const entry of entries) {
      const item = list.createEl("li", {
        cls: entry.isToday ? "demo-chart-row demo-chart-today" : "demo-chart-row",
      });
      item.createSpan({ cls: "demo-chart-label", text: entry.label });
      const track = item.createDiv({ cls: "demo-chart-track" });
      const bar = track.createDiv({ cls: "demo-chart-bar" });
      bar.style.width = Math.round((entry.count / max) * 100) + "%";
      item.createSpan({ cls: "demo-chart-value", text: String(entry.count) });
    }
    return list;
  };

  const buildCard = (parent, row) => {
    const card = parent.createDiv({ cls: "demo-project-card" });
    card.dataset.projectId = row.id;
    const head = card.createDiv({ cls: "demo-project-card-head" });
    addInternalLink(head, row.path, row.title ? String(row.title) : displayName(row.path));
    head.createSpan({
      cls: "demo-status demo-status-" + String(row.status || ""),
      text: String(row.statusLabel || row.status || ""),
    });
    const attention = attentionFor(row);
    card.createDiv({ cls: "demo-project-attention" }).createSpan({
      cls: attention.cls,
      text: attention.text,
    });
    if (row.integrityIssue) {
      card.createDiv({ cls: "demo-project-attention" }).createSpan({
        cls: "demo-attention-badge",
        text: "Needs review",
      });
    }
    const meta = card.createDiv({ cls: "demo-project-meta" });
    const areaField = meta.createDiv({ cls: "demo-project-field" });
    areaField.createSpan({ cls: "demo-project-label", text: "Area" });
    if (row.area) addInternalLink(areaField, row.area, row.areaTitle || displayName(row.area));
    else areaField.createSpan({ text: "\u2014" });
    if (row.client) {
      const clientField = meta.createDiv({ cls: "demo-project-field" });
      clientField.createSpan({ cls: "demo-project-label", text: "Client" });
      addInternalLink(clientField, row.client, row.clientTitle || displayName(row.client));
    }

    const details = card.createEl("details", { cls: "demo-project-details" });
    details.createEl("summary", { text: "Task counts and schedule" });
    const mix = details.createDiv({ cls: "demo-project-chart" });
    mix.createEl("p", { cls: "demo-project-chart-title", text: "Open tasks" });
    const openEntries = (row.openStatusCounts || []).filter((entry) => Number(entry.count) > 0);
    if (openEntries.length === 0) {
      mix.createEl("p", { cls: "demo-project-empty", text: "No open tasks." });
    } else {
      chartList(mix, openEntries);
    }

    const schedule = details.createDiv({ cls: "demo-project-chart" });
    schedule.createEl("p", { cls: "demo-project-chart-title", text: "Scheduled" });
    const scheduleEntries = row.schedule || [];
    if (Number(row.scheduleTotal || 0) === 0) {
      schedule.createEl("p", { cls: "demo-project-empty", text: "No scheduled work." });
    } else {
      chartList(schedule, scheduleEntries);
    }
    card.createEl("p", {
      cls: "demo-chart-text demo-sr-only",
      text: scheduleEntries.map((entry) => entry.label + ": " + entry.count).join(" \u00b7 "),
    });
    return card;
  };

  const renderCards = (parent, rows) => {
    const grid = parent.createDiv({ cls: "demo-projects-cards" });
    for (const row of rows) buildCard(grid, row);
  };

  const renderTableRow = (tr, row) => {
    const titleCell = tr.createEl("td");
    addInternalLink(titleCell, row.path, row.title ? String(row.title) : displayName(row.path));
    const statusCell = tr.createEl("td");
    statusCell.createSpan({
      cls: "demo-status demo-status-" + String(row.status || ""),
      text: String(row.statusLabel || row.status || ""),
    });
    const areaCell = tr.createEl("td");
    if (row.area) addInternalLink(areaCell, row.area, row.areaTitle || displayName(row.area));
    else areaCell.textContent = "\u2014";
    const clientCell = tr.createEl("td");
    if (row.client) addInternalLink(clientCell, row.client, row.clientTitle || displayName(row.client));
    else clientCell.textContent = "\u2014";
    const openCell = tr.createEl("td", { text: String(row.openTaskCount || 0) });
    openCell.title =
      (row.openStatusCounts || [])
        .filter((entry) => Number(entry.count) > 0)
        .map((entry) => entry.label + ": " + entry.count)
        .join(", ") || "No open tasks";
    const nextCell = tr.createEl("td", { text: String(row.availableNextActions || 0) });
    if (row.nextActionDate) {
      nextCell.createSpan({ cls: "demo-cell-note", text: " \u00b7 " + String(row.nextActionDate) });
    }
    const scheduleCell = tr.createEl("td", { text: String(row.scheduleTotal || 0) });
    scheduleCell.title = (row.schedule || [])
      .map((entry) => entry.label + ": " + entry.count)
      .join(", ");
    const attentionCell = tr.createEl("td");
    const attention = attentionFor(row);
    attentionCell.createSpan({ cls: attention.cls, text: attention.text });
    if (row.integrityIssue) {
      attentionCell.createSpan({ cls: "demo-attention-badge", text: " Needs review" });
    }
  };

  const renderTable = (parent, rows) => {
    const wrapper = parent.createDiv({ cls: "demo-projects-table-wrap" });
    const table = wrapper.createEl("table", { cls: "demo-projects-table" });
    const headRow = table.createEl("thead").createEl("tr");
    for (const column of current.tableColumns || []) {
      const th = headRow.createEl("th");
      const active = sortKey === column.key;
      th.setAttribute(
        "aria-sort",
        active ? (sortDirection === "asc" ? "ascending" : "descending") : "none"
      );
      const button = th.createEl("button", { cls: "demo-sort", text: column.label });
      button.dataset.control = "sort:" + column.key;
      if (active) {
        button.createSpan({
          cls: "demo-sort-indicator",
          text: sortDirection === "asc" ? " \u25b2" : " \u25bc",
        });
      }
      act(button, "sort", column.key, async () => {
        if (sortKey === column.key) sortDirection = sortDirection === "asc" ? "desc" : "asc";
        else {
          sortKey = column.key;
          sortDirection = "asc";
        }
        rememberUi();
        await render();
      });
    }
    const tbody = table.createEl("tbody");
    for (const row of rows) {
      const tr = tbody.createEl("tr");
      tr.dataset.projectId = row.id;
      renderTableRow(tr, row);
    }
  };

  const buildBoardCard = (parent, row) => {
    const card = parent.createDiv({ cls: "demo-project-card demo-board-card" });
    card.dataset.projectId = row.id;
    card.setAttribute("draggable", "true");
    card.addEventListener("dragstart", (event) => {
      // Keep Obsidian's internal-link/editor drag handlers from replacing
      // the project id with a note URL or treating this as an editor drag.
      event.stopPropagation();
      if (event.dataTransfer) {
        event.dataTransfer.clearData();
        event.dataTransfer.setData("application/x-demo-project", row.id);
        event.dataTransfer.setData("text/plain", row.id);
        event.dataTransfer.effectAllowed = "move";
      }
      card.classList.add("demo-dragging");
    }, true);
    card.addEventListener("dragend", () => card.classList.remove("demo-dragging"));
    const head = card.createDiv({ cls: "demo-project-card-head" });
    addInternalLink(head, row.path, row.title ? String(row.title) : displayName(row.path));
    const meta = card.createDiv({ cls: "demo-project-meta" });
    const areaField = meta.createDiv({ cls: "demo-project-field" });
    areaField.createSpan({ cls: "demo-project-label", text: "Area" });
    if (row.area) addInternalLink(areaField, row.area, row.areaTitle || displayName(row.area));
    else areaField.createSpan({ text: "\u2014" });
    if (row.needsReadyAction) {
      card.createDiv({ cls: "demo-project-attention" }).createSpan({
        cls: "demo-attention-badge",
        text: "No Ready action",
      });
    }
    if (row.integrityIssue) {
      card.createDiv({ cls: "demo-project-attention" }).createSpan({
        cls: "demo-attention-badge",
        text: "Needs review",
      });
    }
    // Keyboard/menu alternative to dragging: an explicit status menu on every
    // board card. Both routes call the shared guarded lifecycle operation.
    const moveLabel = card.createEl("label", { cls: "demo-board-move" });
    moveLabel.createSpan({ cls: "demo-project-label", text: "Status" });
    const select = moveLabel.createEl("select", { cls: "demo-board-status" });
    select.setAttribute("aria-label", "Move project to status");
    select.dataset.control = "move:" + row.id;
    for (const status of current.statuses || []) {
      const option = document.createElement("option");
      option.value = status.value;
      option.textContent = status.label;
      select.appendChild(option);
    }
    select.value = String(row.status || "active");
    select.addEventListener("change", async () => {
      rememberFocus(select, "move", row.id);
      await moveProject(row.id, select.value);
    });
    return card;
  };

  const renderBoard = (parent, rows) => {
    const board = parent.createDiv({ cls: "demo-projects-board" });
    board.setAttribute("contenteditable", "false");
    /** @type {Record<string, Array<Record<string, any>>>} */
    const byStatus = {};
    for (const row of rows) {
      const key = String(row.status || "");
      byStatus[key] = byStatus[key] || [];
      byStatus[key].push(row);
    }
    for (const column of current.boardColumns || []) {
      const col = board.createDiv({ cls: "demo-board-column" });
      col.dataset.status = column.value;
      const head = col.createDiv({ cls: "demo-board-column-head" });
      head.createEl("span", { cls: "demo-board-title", text: column.label });
      head.createEl("span", {
        cls: "demo-board-count",
        text: String((byStatus[column.value] || []).length),
      });
      col.addEventListener("dragover", (event) => {
        if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes("application/x-demo-project")) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        col.classList.add("demo-drop-target");
      });
      col.addEventListener("dragleave", () => col.classList.remove("demo-drop-target"));
      col.addEventListener("drop", async (event) => {
        const projectId = event.dataTransfer ? event.dataTransfer.getData("application/x-demo-project") : "";
        if (!projectId) return;
        event.preventDefault();
        event.stopPropagation();
        col.classList.remove("demo-drop-target");
        if (projectId) await moveProject(projectId, column.value);
      });
      const columnRows = byStatus[column.value] || [];
      for (const row of columnRows) buildBoardCard(col, row);
      if (columnRows.length === 0) col.createEl("p", { cls: "demo-board-empty", text: "None" });
    }
  };

  const renderTerminal = (rows) => {
    const section = root.createDiv({ cls: "demo-projects-terminal" });
    section.createEl("h3", { text: "Completed and Cancelled" });
    if (rows.length === 0) {
      section.createEl("p", { cls: "demo-project-empty", text: "None." });
      return;
    }
    renderCards(section, rows);
  };

  const render = async () => {
    // A renderer-local generation plus the outer token and a live container
    // guard both sides of the await: an older slower query must never
    // overwrite a newer interaction, and a detached renderer must not paint.
    const seq = (renderSeq += 1);
    const currentRenderer = () =>
      container.dataset.demoProjectsRender === token && container.isConnected === true;
    if (!currentRenderer()) return;
    const result = await runtime.query("project-portfolio", {
      containerPath: pagePath,
      sortKey,
      sortDirection,
    });
    if (seq !== renderSeq || !currentRenderer()) return;
    root.empty();
    if (result.state !== "success") {
      root.createEl("p", { text: "Projects unavailable." });
      return;
    }
    current = result;
    const working = result.working || [];
    const terminal = result.terminal || [];

    const controls = root.createDiv({ cls: "demo-projects-controls" });
    const actions = controls.createDiv({ cls: "demo-projects-actions" });
    const newProject = actions.createEl("button", { text: "New Project", cls: "demo-primary" });
    newProject.dataset.control = "new:project";
    newProject.addEventListener("click", () =>
      openCapture("88f6c639-e447-4923-b51f-a09440cf21b7", "Project")
    );

    const layouts = controls.createDiv({ cls: "demo-projects-layouts" });
    for (const layout of result.layouts || []) {
      const active = layout.id === result.layout;
      const button = layouts.createEl("button", {
        text: layout.label,
        cls: active ? "demo-layout demo-layout-active" : "demo-layout",
      });
      button.setAttribute("aria-pressed", active ? "true" : "false");
      act(button, "layout", layout.id, async () => {
        const written = await runtime.setPortfolioLayout(pagePath, layout.id);
        if (written.state !== "success") {
          runtime.notify("Layout could not be changed.");
          return;
        }
        await render();
      });
    }

    const filters = controls.createDiv({ cls: "demo-context-filters" });
    const canonical = (value) => runtime.canonicalLink(value);
    const activeArea = (result.filters && result.filters.areas ? result.filters.areas[0] : "") || "";
    const activeClient = (result.filters && result.filters.clients ? result.filters.clients[0] : "") || "";
    /** @type {HTMLSelectElement | null} */
    let areaSelect = null;
    /** @type {HTMLSelectElement | null} */
    let clientSelect = null;
    const buildSelect = (label, entries, activeValue, kind) => {
      const select = filters.createEl("select", { cls: "demo-filter-select" });
      select.setAttribute("aria-label", label);
      select.dataset.control = "filter:" + kind;
      const none = document.createElement("option");
      none.value = "";
      none.textContent = label;
      select.appendChild(none);
      for (const entry of entries) {
        const option = document.createElement("option");
        option.value = entry.link;
        option.textContent = String(entry.title);
        select.appendChild(option);
      }
      const match = entries.find((entry) => canonical(entry.link) === canonical(activeValue));
      select.value = match ? match.link : "";
      select.addEventListener("change", async () => {
        rememberFocus(select, "filter", kind);
        await applyFilters({
          areas: areaSelect && areaSelect.value ? [areaSelect.value] : [],
          clients: clientSelect && clientSelect.value ? [clientSelect.value] : [],
        });
      });
      return select;
    };
    areaSelect = buildSelect("Area", result.filterOptions.areas || [], activeArea, "areas");
    clientSelect = buildSelect("Client", result.filterOptions.clients || [], activeClient, "clients");
    const reset = filters.createEl("button", { text: "Reset", cls: "demo-reset" });
    if (!result.activeFilters || result.activeFilters.length === 0) {
      reset.setAttribute("disabled", "disabled");
    }
    act(reset, "filter", "reset", async () => applyFilters({ areas: [], clients: [] }));
    if (result.activeFilters && result.activeFilters.length > 0) {
      controls.createDiv({ cls: "demo-context-active" }).createEl("span", {
        text: "Filters: " + result.activeFilters.map((entry) => entry.label).join(" \u00b7 "),
      });
    }

    const terminalToggle = controls.createEl("button", {
      text:
        "Completed and Cancelled" + (terminal.length > 0 ? " (" + terminal.length + ")" : ""),
      cls: showTerminal ? "demo-terminal-toggle demo-terminal-active" : "demo-terminal-toggle",
    });
    terminalToggle.setAttribute("aria-pressed", showTerminal ? "true" : "false");
    act(terminalToggle, "terminal", "toggle", async () => {
      showTerminal = !showTerminal;
      rememberUi();
      await render();
    });

    if (result.integrity && Array.isArray(result.integrity.errors) && result.integrity.errors.length > 0) {
      renderReview(result.integrity.errors);
    }

    if (working.length === 0 && terminal.length === 0) {
      root.createEl("p", {
        text:
          result.activeFilters && result.activeFilters.length > 0
            ? "No projects match these filters."
            : "No projects.",
      });
      restoreFocus();
      return;
    }
    if (working.length === 0) {
      root.createEl("p", {
        text:
          result.activeFilters && result.activeFilters.length > 0
            ? "No projects match these filters."
            : "No working projects.",
      });
    }

    if (result.layout === "table") renderTable(root, working);
    else if (result.layout === "board") renderBoard(root, working);
    else renderCards(root, working);

    if (showTerminal) renderTerminal(terminal);
    restoreFocus();
  };

  await render();
})();
```
