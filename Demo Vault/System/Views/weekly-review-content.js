// Weekly Review content sections (dataview custom view, loaded with dv.view).
//
// One top-level block per review section, composed into the review page's
// generated region. The task-list sections render through the one shared
// task-list view; the sections here are the Note Inbox (with the three approved
// note-processing actions), the projects/areas/clients review, the selected
// week's completed work, and its journal fragments. A missing dependency is
// always an explicit unavailable state, never an empty list.
const app = window.app;
const container = dv.container;
// Dataview does not await this async renderer: clear this block's own
// container and let only the newest build.
const token = String(Date.now()) + ":" + Math.random();
container.dataset.demoReviewContentRender = token;
container.empty();
const runtime = await window.demoVault.ensureRuntime(app);
if (container.dataset.demoReviewContentRender !== token) return;

const section = String((input && input.section) || "");
const weekStart = String((input && input.weekStart) || runtime.dates.weekStart(runtime.today()));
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
const formatDay = (value) =>
  value ? runtime.dates.formatDay(String(value).slice(0, 10), false) || String(value) : null;

/** Inline message that never replaces an available section with a blank list. */
function unavailable(message) {
  dv.paragraph(message);
}

// --- Note Inbox: the three approved note-processing actions -----------------

/** @type {Promise<Record<string, any>> | null} */
let contextPromise = null;
const loadContext = () => {
  if (!contextPromise) contextPromise = runtime.query("context-options", { unscoped: true });
  return contextPromise;
};

/**
 * @param {HTMLElement} parent
 * @param {string} label
 * @param {Array<{ link: string, title: unknown }>} entries
 */
function contextSelect(parent, label, entries) {
  const select = parent.createEl("select", { cls: "demo-filter-select" });
  select.setAttribute("aria-label", label);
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
  return select;
}

async function renderNoteInbox() {
  const result = await runtime.query("note-inbox");
  if (container.dataset.demoReviewContentRender !== token) return;
  if (!result || result.state !== "success") {
    unavailable(
      "Note Inbox unavailable" +
        (result && result.error && result.error.message ? ": " + result.error.message : ".")
    );
    return;
  }
  const errors = result.integrity && Array.isArray(result.integrity.errors) ? result.integrity.errors : [];
  if (errors.length > 0) {
    const box = container.createDiv({ cls: "demo-integrity" });
    box.createEl("p", { text: errors.length + " note(s) need review." });
    const list = box.createEl("ul");
    for (const error of errors) {
      list.createEl("li", {
        text:
          (error.path ? error.path + " \u2014 " : "") +
          (error.message || error.reason || error.code || "Review"),
      });
    }
  }
  if (result.rows.length === 0) {
    dv.paragraph("No notes in the Inbox.");
  }
  const list = container.createDiv({ cls: "demo-review-notes" });

  // Keep the captured request through a redraw and retry. The runtime journal
  // remains the authority; this map holds only presentation state.
  const attempts = window.demoVault.noteFilingAttempts ||= new Map();
  // Key presentation state by operation, matching the durable journal.
  for (const [key, attempt] of attempts) {
    if (key !== attempt.request.operationId) {
      attempts.delete(key);
      attempts.set(attempt.request.operationId, attempt);
    }
  }
  let pending;
  try {
    pending = typeof runtime.pendingNoteFilings === "function"
      ? await runtime.pendingNoteFilings()
      : { state: "dependency-unavailable" };
  } catch (error) {
    pending = { state: "dependency-unavailable", error: { message: error?.message || String(error) } };
  }
  if (container.dataset.demoReviewContentRender !== token) return;
  if (pending?.state !== "success") {
    unavailable("Unfinished filings could not be loaded. Reopen this page to try again.");
  } else {
    for (const item of pending.rows) {
      const existing = attempts.get(item.operationId);
      if (existing) { existing.durable = item; continue; }
      attempts.set(item.operationId, {
        row: { id: item.recordId, path: item.current.path || item.createdPath || item.targetPath,
          title: item.current.title || displayName(item.createdPath || item.targetPath || "Note") },
        request: item.request, durable: item, running: false,
        result: { state: item.state, error: item.error || { message: "Filing is unfinished." } }
      });
    }
  }
  const recovery = container.createDiv({ cls: "demo-filing-recovery" });
  const showFailure = (attempt) => {
    let box = recovery.querySelector('[data-filing-id="' + attempt.request.operationId + '"]');
    if (!box) { box = recovery.createDiv(); box.dataset.filingId = attempt.request.operationId; }
    box.empty();
    const title = attempt.row.title || displayName(attempt.row.path);
    if (attempt.durable?.current.status === "resolved") {
      addInternalLink(box, attempt.durable.current.path, title);
    } else {
      box.createEl("strong", { text: title });
    }
    const blocked = attempt.durable && (attempt.durable.current.status !== "resolved" || attempt.durable.duplicateOperations.length > 0);
    if (blocked) {
      box.createEl("p", { text: "This note has conflicting or missing filing records. Review the note before retrying.", cls: "demo-archive-error", attr: { role: "status" } });
      for (const path of attempt.durable.current.paths || []) {
        addInternalLink(box.createDiv(), path, path);
      }
      return;
    }
    const message = attempt.result?.error?.message || "The note could not be filed.";
    box.createEl("p", { text: message, cls: "demo-archive-error", attr: { role: "status" } });
    const retry = box.createEl("button", { text: "Retry", cls: "demo-primary" });
    retry.addEventListener("click", () => runAttempt(attempt));
    if (attempt.result?.suggestedPath) {
      const targetPath = attempt.result.suggestedPath;
      const resolve = box.createEl("button", { text: "File as " + displayName(targetPath) });
      resolve.addEventListener("click", () => {
        const next = { ...attempt, request: { ...attempt.request, targetPath, operationId: runtime.newOperationId() }, result: null };
        attempts.delete(attempt.request.operationId);
        attempts.set(next.request.operationId, next);
        return runAttempt(next);
      });
    }
  };
  const land = () => {
    const active = document.activeElement;
    if (active && active !== document.body && document.contains(active)) return;
    if (!document.contains(container)) return;
    container.setAttribute("tabindex", "-1");
    container.setAttribute("aria-label", "Note Inbox");
    container.focus();
  };
  const finishAttempt = (attempt) => {
    container.querySelector('[data-record-id="' + attempt.row.id + '"]')?.remove();
    recovery.querySelector('[data-filing-id="' + attempt.request.operationId + '"]')?.remove();
    land();
  };
  const runAttempt = async (attempt) => {
    if (attempt.running) return;
    attempt.running = true;
    // The stable tab survives the filed row leaving the Inbox and Dataview
    // rebuilding both blocks. Use the existing per-leaf focus coordinator.
    let leaf = null;
    app.workspace.iterateAllLeaves((entry) => {
      if (entry.view?.containerEl?.contains(container)) leaf = entry.view.containerEl;
    });
    const controls = leaf?.querySelector(".demo-tasks-controls");
    if (controls && window.demoVault.weeklyReviewFocus) {
      window.demoVault.weeklyReviewFocus.pending = {
        containerPath: runtime.containingPath(container), kind: "tab", key: "clear",
        controls, leaf, at: Date.now()
      };
    }
    try {
      const filed = await runtime.fileNote(attempt.request);
      attempt.result = filed;
      if (filed?.state === "success") {
        attempts.delete(attempt.request.operationId);
        runtime.notify((filed.actionLabel || "Filed") + ": " + (filed.title || displayName(attempt.row.path)) + ".");
        attempt.finish(attempt);
      } else {
        attempt.present(attempt);
      }
    } catch (error) {
      attempt.result = { error: { message: error?.message || String(error) } };
      attempt.present(attempt);
    } finally {
      attempt.running = false;
    }
  };
  const runFiling = async (row, request, remove) => {
    const existing = [...attempts.values()].find((attempt) => String(attempt.row.id) === String(row.id));
    if (existing && existing.result?.state !== "validation-error") {
      showFailure(existing);
      return;
    }
    if (existing) attempts.delete(existing.request.operationId);
    const attempt = { row, request: { ...request, operationId: runtime.newOperationId() }, remove, result: null, running: false, present: showFailure, finish: finishAttempt };
    attempts.set(attempt.request.operationId, attempt);
    await runAttempt(attempt);
  };
  for (const attempt of attempts.values()) {
    attempt.present = showFailure;
    attempt.finish = finishAttempt;
    if (!attempt.running && attempt.result) showFailure(attempt);
  }

  for (const row of result.rows) {
    const rowEl = list.createDiv({ cls: "demo-review-note" });
    rowEl.dataset.recordId = String(row.id || "");
    const head = rowEl.createDiv({ cls: "demo-review-note-head" });
    addInternalLink(head, row.path, row.title ? String(row.title) : displayName(row.path));
    const created = formatDay(row.dateCreated);
    if (created) head.createSpan({ cls: "demo-review-note-meta", text: " \u00b7 " + created });
    const filing = rowEl.createEl("details", { cls: "demo-note-filing" });
    filing.createEl("summary", { text: "File note" });
    const actions = filing.createDiv({ cls: "demo-review-note-actions" });
    const panel = rowEl.createDiv({ cls: "demo-review-note-panel" });

    const clearPanel = () => panel.empty();
    const closePanel = (trigger) => {
      clearPanel();
      if (trigger && document.contains(trigger)) trigger.focus();
    };

    const put = actions.createEl("button", { text: "Put with work", cls: "demo-primary" });
    put.addEventListener("click", async () => {
      clearPanel();
      const context = await loadContext();
      if (!context || context.state !== "success") {
        unavailable("Related work is unavailable.");
        return;
      }
      const areaSelect = contextSelect(panel, "Area", context.areas || []);
      const projectSelect = contextSelect(panel, "Project", context.projects || []);
      const clientSelect = contextSelect(panel, "Client", context.clients || []);
      const buttons = panel.createDiv({ cls: "demo-review-note-panel-actions" });
      const cancel = buttons.createEl("button", { text: "Cancel" });
      cancel.addEventListener("click", () => closePanel(put));
      const confirm = buttons.createEl("button", { text: "File note", cls: "demo-primary" });
      confirm.addEventListener("click", async () => {
        const associations = {};
        if (areaSelect.value) associations.areas = [areaSelect.value];
        if (projectSelect.value) associations.projects = [projectSelect.value];
        if (clientSelect.value) associations.clients = [clientSelect.value];
        if (Object.keys(associations).length === 0) {
          runtime.notify("Choose an area, project, or client to file this note with.");
          return;
        }
        confirm.disabled = true;
        try {
          await runFiling(
            row,
            { recordId: row.id, action: "put-with-work", associations },
            () => rowEl.remove()
          );
        } finally {
          confirm.disabled = false;
        }
      });
      areaSelect.focus();
    });

    const keep = actions.createEl("button", { text: "Keep as Resource" });
    keep.addEventListener("click", async () => {
      clearPanel();
      const typeOptions =
        typeof runtime.resourceTypeOptions === "function" ? runtime.resourceTypeOptions() : null;
      if (!typeOptions || typeOptions.length === 0) {
        unavailable("Resource types are unavailable.");
        return;
      }
      const typeSelect = contextSelect(panel, "Type", typeOptions.map((type) => ({
        link: type.value,
        title: type.label,
      })));
      const topicsInput = panel.createEl("input", {
        type: "text",
        cls: "demo-review-topics",
        attr: { placeholder: "Topics, comma separated", "aria-label": "Topics" },
      });
      const buttons = panel.createDiv({ cls: "demo-review-note-panel-actions" });
      const cancel = buttons.createEl("button", { text: "Cancel" });
      cancel.addEventListener("click", () => closePanel(keep));
      const confirm = buttons.createEl("button", { text: "Keep as Resource", cls: "demo-primary" });
      confirm.addEventListener("click", async () => {
        if (!typeSelect.value) {
          runtime.notify("Choose a Resource Type.");
          return;
        }
        const topics = String(topicsInput.value || "")
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean);
        confirm.disabled = true;
        try {
          await runFiling(
            row,
            {
              recordId: row.id,
              action: "keep-as-resource",
              resourceType: typeSelect.value,
              topics,
            },
            () => rowEl.remove()
          );
        } finally {
          confirm.disabled = false;
        }
      });
      typeSelect.focus();
    });

    const archive = actions.createEl("button", { text: "Archive" });
    let armed = false;
    const disarm = () => {
      armed = false;
      archive.textContent = "Archive";
    };
    archive.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        archive.textContent = "Confirm Archive";
        return;
      }
      disarm();
      archive.disabled = true;
      try {
        await runFiling(row, { recordId: row.id, action: "archive" }, () => rowEl.remove());
      } finally {
        archive.disabled = false;
      }
    });
    archive.addEventListener("blur", () => {
      if (armed) disarm();
    });
    archive.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && armed) {
        event.preventDefault();
        disarm();
      }
    });
  }
}

// --- Projects, areas, and clients -------------------------------------------

async function renderContext() {
  const result = await runtime.query("context-options", { unscoped: true });
  if (container.dataset.demoReviewContentRender !== token) return;
  if (!result || result.state !== "success") {
    unavailable(
      "Projects, areas, and clients unavailable" +
        (result && result.error && result.error.message ? ": " + result.error.message : ".")
    );
    return;
  }
  const groups = [
    ["Areas", result.areas || []],
    ["Projects", result.projects || []],
    ["Clients", result.clients || []],
  ];
  const box = container.createDiv({ cls: "demo-review-context" });
  for (const [label, entries] of groups) {
    box.createEl("h3", { text: label });
    if (entries.length === 0) {
      box.createEl("p", { text: "None." });
      continue;
    }
    const list = box.createEl("ul");
    for (const entry of entries) {
      const item = list.createEl("li");
      addInternalLink(item, entry.path || entry.link, String(entry.title || displayName(entry.path || entry.link)));
      const meta = [];
      if (entry.statusLabel) meta.push(String(entry.statusLabel));
      if (Number.isFinite(entry.openTaskCount)) {
        meta.push(entry.openTaskCount + (Number(entry.openTaskCount) === 1 ? " open task" : " open tasks"));
      }
      if (meta.length > 0) item.createSpan({ text: " \u00b7 " + meta.join(" \u00b7 ") });
    }
  }
}

// --- Completed work for the selected week -----------------------------------

async function renderCompleted() {
  const result = await runtime.query("review-reflect", { weekStart });
  if (container.dataset.demoReviewContentRender !== token) return;
  if (!result || result.state !== "success") {
    unavailable(
      "Completed work unavailable" +
        (result && result.error && result.error.message ? ": " + result.error.message : ".")
    );
    return;
  }
  /** @param {string} label @param {Array<Record<string, any>>} rows @param {string[]} metas */
  const group = (label, rows, line) => {
    container.createEl("h3", { text: label });
    if (!rows || rows.length === 0) {
      container.createEl("p", { text: "None." });
      return;
    }
    const list = container.createEl("ul");
    for (const row of rows) {
      const item = list.createEl("li");
      addInternalLink(
        item,
        row.path || "",
        row.title ? String(row.title) : row.taskId ? String(row.taskId) : "Task"
      );
      const parts = line(row);
      if (parts.length > 0) item.createSpan({ text: " \u00b7 " + parts.join(" \u00b7 ") });
    }
  };
  group("Completed this week", result.confirmed, (row) => {
    const parts = [];
    const completion = formatDay(row.completionDay);
    if (completion) parts.push(completion);
    if (row.currentStatusLabel) parts.push(String(row.currentStatusLabel));
    if (row.reopened) parts.push("Reopened");
    return parts;
  });
  group("Observed", result.observed, (row) => {
    const parts = [];
    const occurrence = formatDay(row.occurrenceDate);
    if (occurrence) parts.push("For " + occurrence);
    if (row.currentStatusLabel) parts.push(String(row.currentStatusLabel));
    return parts;
  });
  group("Date unavailable", result.dateUnavailable, (row) => {
    if (row.currentStatusLabel) return [String(row.currentStatusLabel)];
    return [];
  });
  group("Skipped", result.skipped, (row) => {
    const occurrence = formatDay(row.occurrenceDate);
    return occurrence ? [occurrence] : [];
  });
}

// --- Journal fragments for the selected week --------------------------------

async function renderJournal() {
  const days = [];
  for (let offset = 0; offset < 7; offset += 1) {
    days.push(runtime.dates.addDays(weekStart, offset));
  }
  const box = container.createDiv({ cls: "demo-review-journal" });
  let total = 0;
  for (const journalDay of days) {
    const result = await runtime.query("journal-day", { day: journalDay });
    if (container.dataset.demoReviewContentRender !== token) return;
    if (!result || result.state !== "success") {
      unavailable(
        "Journal unavailable" +
          (result && result.error && result.error.message ? ": " + result.error.message : ".")
      );
      return;
    }
    if (result.rows.length === 0) continue;
    total += result.rows.length;
    box.createEl("h3", { text: runtime.dates.formatDay(journalDay, true) || journalDay });
    const list = box.createEl("ul");
    for (const row of result.rows) {
      const item = list.createEl("li");
      addInternalLink(item, row.path, row.title ? String(row.title) : displayName(row.path));
    }
  }
  if (total === 0) dv.paragraph("No journal fragments this week.");
}

if (section === "note-inbox") {
  await renderNoteInbox();
} else if (section === "projects-areas-clients") {
  await renderContext();
} else if (section === "completed") {
  await renderCompleted();
} else if (section === "journal") {
  await renderJournal();
} else {
  unavailable("Weekly review section unavailable.");
}
