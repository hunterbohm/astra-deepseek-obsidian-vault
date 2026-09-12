```dataviewjs
(async () => {
  const app = window.app;
  // Idempotent render guard: Dataview does not await this async renderer, so
  // an overlapping re-render could append the summary/controls twice. Clear
  // this block's own container and only let the newest render build.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoRecordRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoRecordRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Page unavailable.");
    return;
  }
  const recordResult = await runtime.query("record", { containerPath });
  if (container.dataset.demoRecordRender !== token) return;
  if (recordResult.state !== "success") {
    dv.paragraph("Page unavailable.");
    return;
  }
  const record = recordResult.record;
  const view = await runtime.getRecordView(containerPath);
  if (container.dataset.demoRecordRender !== token) return;
  if (view.state !== "success") {
    dv.paragraph("Page views are unavailable.");
    return;
  }
  // Explicit Archive action (ticket 14): only a project or client page offers
  // it, and the runtime reports the record's own archive state plus the
  // filename-preserving destination the confirmation names.
  let archiveState = null;
  if (record.type === "project" || record.type === "client") {
    const archiveResult = await runtime.getRecordArchiveState(containerPath);
    if (container.dataset.demoRecordRender !== token) return;
    archiveState =
      archiveResult.state === "success"
        ? archiveResult
        : { state: archiveResult.state, archivable: false, error: archiveResult.error || null };
  }
  // Client pages show their people above the tabs; contact pages show the
  // company they belong to. Both are derived from the record relationships.
  // A failed query is an explicit unavailable state, never an empty list.
  let relatedContacts = [];
  /** @type {string | null} */
  let contactsUnavailable = null;
  let contactIntegrity = [];
  if (record.type === "client") {
    const contactsResult = await runtime.query("record-contacts", { containerPath });
    if (container.dataset.demoRecordRender !== token) return;
    if (contactsResult.state === "success") {
      relatedContacts = Array.isArray(contactsResult.rows) ? contactsResult.rows : [];
      contactIntegrity =
        contactsResult.integrity && Array.isArray(contactsResult.integrity.errors)
          ? contactsResult.integrity.errors
          : [];
    } else {
      contactsUnavailable =
        contactsResult.error && contactsResult.error.message
          ? String(contactsResult.error.message)
          : "Contacts unavailable.";
    }
  }
  // The client Projects tab renders through this shared view (no native task
  // Base), so it resolves the company's projects by identity. A failed query
  // stays visibly unavailable instead of reading as no projects.
  let recordProjects = [];
  /** @type {string | null} */
  let projectsUnavailable = null;
  let projectIntegrity = [];
  if (record.type === "client" && view.activeTab === "projects") {
    const projectsResult = await runtime.query("record-projects", { containerPath });
    if (container.dataset.demoRecordRender !== token) return;
    if (projectsResult.state === "success") {
      recordProjects = Array.isArray(projectsResult.rows) ? projectsResult.rows : [];
      projectIntegrity =
        projectsResult.integrity && Array.isArray(projectsResult.integrity.errors)
          ? projectsResult.integrity.errors
          : [];
    } else {
      projectsUnavailable =
        projectsResult.error && projectsResult.error.message
          ? String(projectsResult.error.message)
          : "Projects unavailable.";
    }
  }

  // Keyboard focus continuity across the generated-region rewrite and status
  // re-render: remember the control that held focus when it was activated,
  // scoped to this record's page and leaf, and restore it after the redraw.
  const FOCUS_SLOT = "recordDashboardFocus";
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
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");

  const controls = dv.container.createDiv({ cls: "demo-record-controls" });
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

  // Record summary above the tabs. Functional fields only: projects show
  // outcome/criteria/area/client/status, clients show website/contacts,
  // contacts show company/role/email/phone.
  const addInternalLink = (parent, linkPath, label) => {
    const link = parent.createEl("a", { text: label, cls: "internal-link", href: linkPath });
    link.dataset.href = linkPath;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(linkPath, "", false);
    });
    return link;
  };
  const summary = controls.createDiv({ cls: "demo-record-summary" });
  const summaryField = (label, wide = false) => {
    const row = summary.createDiv({ cls: "demo-record-field" + (wide ? " demo-record-field-wide" : "") });
    row.dataset.field = label;
    row.createEl("span", { text: label, cls: "demo-record-label" });
    return row.createEl("span", { cls: "demo-record-value" });
  };
  if (record.type === "project") {
    const outcomeValue = summaryField("Outcome", true);
    outcomeValue.textContent = record.outcome || "Not recorded.";
    const criteriaValue = summaryField("Completion criteria", true);
    criteriaValue.textContent = record.completion_criteria || "Not recorded.";
    const areaValue = summaryField("Area");
    if (record.area) addInternalLink(areaValue, record.area, displayName(record.area));
    else areaValue.textContent = "Not recorded.";
    if (record.client) addInternalLink(summaryField("Client"), record.client, displayName(record.client));

    const STATUS_OPTIONS = [
      ["planned", "Planned"],
      ["active", "Active"],
      ["on-hold", "On Hold"],
      ["someday", "Someday/Maybe"],
      ["completed", "Completed"],
      ["cancelled", "Cancelled"],
    ];
    const statusValue = summaryField("Status");
    const select = statusValue.createEl("select", { cls: "demo-record-status" });
    select.setAttribute("aria-label", "Project status");
    for (const [value, label] of STATUS_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
    }
    select.value = String(record.status || "active");
    select.dataset.control = "status:status";
    select.addEventListener("change", async () => {
      rememberFocus(select, "status", "status");
      const previous = String(record.status || "active");
      try {
        const result = await runtime.changeProject({
          projectId: record.id,
          status: select.value,
        });
        if (result.state === "success") {
          runtime.notify(
            "Project status: " + (result.project && result.project.statusLabel ? result.project.statusLabel : select.value)
          );
          return;
        }
        select.value = previous;
        if (
          result.state === "conflict" &&
          result.error &&
          result.error.code === "unresolved-project-tasks"
        ) {
          const box = dv.container.createDiv({ cls: "demo-record-blocked" });
          box.createEl("p", { text: result.error.message });
          const list = box.createEl("ul");
          for (const entry of result.unresolved || []) {
            const item = list.createEl("li");
            addInternalLink(item, entry.path, entry.title || displayName(entry.path));
            item.createSpan({ text: " \u00b7 " + (entry.status || "unknown") });
          }
          return;
        }
        runtime.notify("Project status not changed (" + result.state + ").");
      } catch (error) {
        select.value = previous;
        runtime.notify("Action failed: " + (error && error.message ? error.message : error));
      }
    });
  } else if (record.type === "client") {
    if (record.website) {
      const websiteValue = summaryField("Website");
      const link = websiteValue.createEl("a", { text: record.website, cls: "external-link", href: record.website });
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener");
    }
    const contactsValue = summaryField("Primary contacts");
    if (contactsUnavailable) {
      contactsValue.textContent = "Contacts unavailable.";
    } else if (relatedContacts.length === 0) {
      contactsValue.textContent = "None recorded.";
    } else {
      relatedContacts.forEach((contact, index) => {
        if (index > 0) contactsValue.createSpan({ text: ", " });
        addInternalLink(
          contactsValue,
          contact.path,
          contact.title ? String(contact.title) : displayName(contact.path)
        );
      });
    }
  } else if (record.type === "contact") {
    const companyValue = summaryField("Company");
    if (record.company) addInternalLink(companyValue, record.company, displayName(record.company));
    else companyValue.textContent = "Personal";
    if (record.role) summaryField("Role").textContent = record.role;
    if (record.email) summaryField("Email").textContent = record.email;
    if (record.phone) summaryField("Phone").textContent = record.phone;
  }

  // Tabs: one static embed per tab in the page's marked region. Client
  // projects render through this view, so that tab's region carries no embed.
  const TAB_LABELS = {
    tasks: "Tasks",
    notes: "Notes",
    projects: "Projects",
    resources: "Resources",
    meetings: "Meetings",
  };
  if (view.tabs.length > 1) {
    const tabs = controls.createDiv({ cls: "demo-record-tabs" });
    tabs.setAttribute("role", "tablist");
    const tabButtons = [];
    for (const tabId of view.tabs) {
      const label = TAB_LABELS[tabId] || tabId;
      const button = tabs.createEl("button", {
        text: label,
        cls: tabId === view.activeTab ? "demo-tab demo-tab-active" : "demo-tab",
      });
      button.setAttribute("aria-pressed", tabId === view.activeTab ? "true" : "false");
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", tabId === view.activeTab ? "true" : "false");
      button.tabIndex = tabId === view.activeTab ? 0 : -1;
      tabButtons.push(button);
      act(button, "tab", tabId, async () => {
        const written = await runtime.setRecordTab(containerPath, tabId);
        if (written.state !== "success") runtime.notify("Record view could not be changed.");
      });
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
  }

  // Integrity findings stay separate from legitimate empty results (C9).
  const renderReview = (parent, errors, label) => {
    if (!Array.isArray(errors) || errors.length === 0) return;
    const box = parent.createDiv({ cls: "demo-record-review" });
    box.createEl("p", {
      text:
        errors.length === 1
          ? "1 " + label + " needs review."
          : errors.length + " " + label + " need review.",
    });
    const reviewList = box.createEl("ul");
    for (const error of errors) {
      const item = reviewList.createEl("li");
      item.createSpan({
        text: error && error.message ? String(error.message) : "Relationship needs review.",
      });
    }
  };

  // Contextual creation: every capture carries this record's explicit context.
  const quickAddChoice = (choiceId) =>
    app.commands.executeCommandById("quickadd:choice:" + choiceId);
  const openCapture = async (choiceId, label) => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId: record.id });
    const available = quickAddChoice(choiceId);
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
  const add = actions.createEl("select", { cls: "demo-add-select" });
  add.setAttribute("aria-label", "Create in " + (record.title || "this page"));
  add.createEl("option", { text: "Add…", value: "" });
  const captureOptions = new Map();
  const addCapture = (key, label, choiceId) => {
    add.createEl("option", { text: label, value: key });
    captureOptions.set(key, { label, choiceId });
  };
  if (record.type === "client") {
    addCapture("project", "New project", "88f6c639-e447-4923-b51f-a09440cf21b7");
    addCapture("contact", "New contact", "8f9fc4dd-fa51-440e-ae5c-d6210f819172");
  }
  if (record.type === "project" || record.type === "client") {
    addCapture("note", "Inbox note", "59d8ad11-4ae2-490f-a27e-60f75758724c");
    addCapture("journal", "Journal fragment", "f44464ec-a879-403e-beb2-d91dfea6b7cd");
  }
  if (["project", "client", "contact"].includes(record.type)) {
    addCapture("meeting", "New meeting", "4e6d2b81-7c3a-4f09-8b15-2d9c6a0e7f43");
  }
  add.addEventListener("change", () => {
    const choice = captureOptions.get(add.value);
    add.value = "";
    if (choice) openCapture(choice.choiceId, choice.label);
  });
  if (captureOptions.size === 0) add.remove();
  // The selected record is confirmed explicitly before any move. A collision
  // reports the observed conflict and offers the distinct-name resolution; it
  // never moves silently and never reports success it did not verify.
  // Focus: the inline panel is not a modal, so opening it moves focus to the
  // primary control, and Cancel returns focus to the Archive trigger that
  // opened it — the fresh visible node when the dashboard re-rendered.
  const focusArchiveTrigger = () => {
    const target = controls.querySelector('[data-control="archive:action"]');
    if (target && !target.disabled) {
      target.focus();
      if (document.activeElement === target) {
        focusStore.pending = null;
        return true;
      }
    }
    return false;
  };
  function showArchiveConfirm() {
    if (!archiveState || !archiveState.archivable || archiveState.archived) return;
    if (controls.querySelector(".demo-archive-confirm")) return;
    const panelLeaf = leafElementFor(controls);
    const box = controls.createDiv({ cls: "demo-archive-confirm" });
    const label = archiveState.title || displayName(archiveState.path);
    box.createEl("p", { text: "Archive " + label + "?" });
    box.createEl("p", {
      text: "Moves to " + String(archiveState.targetPath || ""),
      cls: "demo-archive-target",
    });
    const row = box.createDiv({ cls: "demo-archive-actions" });
    async function runArchive(targetPath, panel) {
      const result = await runtime.archiveRecord({
        operationId: runtime.newOperationId(),
        recordId: archiveState.recordId,
        targetPath: targetPath || null,
      });
      if (result.state === "success") {
        runtime.notify("Archived " + (result.title || label));
        panel.empty();
        const badge = panel.createEl("span", { text: "Archived", cls: "demo-archive-badge" });
        badge.dataset.control = "archive:archived";
        badge.setAttribute("tabindex", "-1");
        badge.focus();
        // The move re-renders this record page at its archived path, which
        // replaces this panel and the badge above with it. Key the restore to
        // the actual new path, for the same leaf and the same record, so the
        // redraw can land focus on the fresh visible badge. The record
        // dashboard restores it only when focus was lost, so a user who moves
        // on first keeps the focus they chose.
        focusStore.pending = {
          containerPath: String(result.path || containerPath),
          kind: "archive",
          key: "archived",
          controls,
          leaf: panelLeaf,
          at: Date.now(),
        };
        return;
      }
      const message =
        result.error && result.error.message
          ? String(result.error.message)
          : "Archive not completed (" + result.state + ").";
      panel.createEl("p", { text: message, cls: "demo-archive-error" });
      if (result.state === "conflict" && result.suggestedPath && !targetPath) {
        const use = panel.createEl("button", {
          text: "Archive as " + displayName(result.suggestedPath),
        });
        use.dataset.control = "archive:resolve";
        use.addEventListener("click", () => {
          rememberFocus(use, "archive", "resolve");
          void runArchive(result.suggestedPath, panel);
        });
        use.focus();
      }
    }
    const confirm = row.createEl("button", { text: "Archive", cls: "demo-primary" });
    confirm.dataset.control = "archive:confirm";
    confirm.addEventListener("click", () => {
      rememberFocus(confirm, "archive", "confirm");
      void runArchive(null, box);
    });
    const cancel = row.createEl("button", { text: "Cancel" });
    cancel.dataset.control = "archive:cancel";
    cancel.addEventListener("click", () => {
      box.remove();
      // The trigger descriptor stays recorded, so a re-render can still land
      // on the fresh control if the node itself is gone.
      focusArchiveTrigger();
    });
    confirm.focus();
  }
  if (archiveState && archiveState.archivable) {
    if (archiveState.archived) {
      const badge = actions.createEl("span", { text: "Archived", cls: "demo-archive-badge" });
      badge.dataset.control = "archive:archived";
      // Focusable only as a programmatic target, so the restore after an
      // archive can land on the visible result; it adds no tab stop.
      badge.setAttribute("tabindex", "-1");
    } else {
      const archiveButton = actions.createEl("button", { text: "Archive" });
      archiveButton.dataset.control = "archive:action";
      archiveButton.addEventListener("click", () => {
        rememberFocus(archiveButton, "archive", "action");
        showArchiveConfirm();
      });
    }
  }

  // Client Projects tab: shared query membership (one native task view per
  // record still backs the Tasks tab).
  if (record.type === "client" && view.activeTab === "projects") {
    renderReview(dv.container, projectIntegrity, "project relationship");
    const projectsBox = dv.container.createDiv({ cls: "demo-record-projects" });
    if (projectsUnavailable) {
      projectsBox.createEl("p", { text: "Projects unavailable." });
    } else if (recordProjects.length === 0) {
      projectsBox.createEl("p", { text: "No projects." });
    } else {
      const list = projectsBox.createEl("ul");
      for (const project of recordProjects) {
        const item = list.createEl("li");
        addInternalLink(item, project.path, project.title ? String(project.title) : displayName(project.path));
        item.createSpan({ text: " \u00b7 " + String(project.statusLabel || project.status || "") });
      }
    }
  }
  renderReview(dv.container, contactIntegrity, "contact relationship");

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
