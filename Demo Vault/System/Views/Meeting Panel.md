```dataviewjs
(async () => {
  const app = window.app;
  // Idempotent render guard: Dataview does not await this async renderer, so
  // an overlapping re-render could append the summary/controls twice. Clear
  // this block's own container and only let the newest render build.
  const container = dv.container;
  const token = String(Date.now()) + ":" + Math.random();
  container.dataset.demoMeetingRender = token;
  container.empty();
  const runtime = await window.demoVault.ensureRuntime(app);
  if (container.dataset.demoMeetingRender !== token) return;
  const containerPath = runtime.containingPath(container);
  if (!containerPath) {
    dv.paragraph("Meeting unavailable.");
    return;
  }
  const result = await runtime.query("meeting", { containerPath });
  if (container.dataset.demoMeetingRender !== token) return;
  if (result.state !== "success") {
    dv.paragraph("Meeting unavailable.");
    return;
  }
  const meeting = result.meeting;
  const displayName = (path) => String(path).split("/").pop().replace(/\.md$/, "");

  // The stored start keeps the event's own offset, so it is displayed in the
  // meeting's local clock, not the device clock.
  const formatStartsAt = (value) => {
    const raw = String(value == null ? "" : value);
    if (!raw) return "Not recorded.";
    const moment = window.moment;
    if (moment && typeof moment.parseZone === "function") {
      const parsed = moment.parseZone(raw);
      if (parsed.isValid()) return parsed.format("ddd, MMM D, YYYY \u00b7 HH:mm");
    }
    const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(raw);
    return parts ? parts[1] + " " + parts[2] : raw;
  };

  const addInternalLink = (parent, linkPath, label) => {
    const link = parent.createEl("a", { text: label, cls: "internal-link", href: linkPath });
    link.dataset.href = linkPath;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      app.workspace.openLinkText(linkPath, "", false);
    });
    return link;
  };

  const controls = dv.container.createDiv({ cls: "demo-record-controls" });
  const summary = controls.createDiv({ cls: "demo-record-summary" });
  const summaryField = (label) => {
    const row = summary.createDiv({ cls: "demo-record-field" });
    row.createEl("span", { text: label, cls: "demo-record-label" });
    return row.createEl("span", { cls: "demo-record-value" });
  };
  summaryField("Date and time").textContent = formatStartsAt(meeting.starts_at);

  const participants = Array.isArray(meeting.participants) ? meeting.participants : [];
  if (participants.length > 0) {
    const participantsValue = summaryField("Participants");
    participants.forEach((link, index) => {
      if (index > 0) participantsValue.createSpan({ text: ", " });
      addInternalLink(participantsValue, link, displayName(link));
    });
  }

  const projects = Array.isArray(meeting.projects) ? meeting.projects : [];
  if (projects.length > 0) addInternalLink(summaryField("Project"), projects[0], displayName(projects[0]));
  if (meeting.client) addInternalLink(summaryField("Client"), meeting.client, displayName(meeting.client));

  const actions = controls.createDiv({ cls: "demo-record-actions" });
  const newFollowUp = actions.createEl("button", { text: "New Follow-up", cls: "demo-primary" });
  newFollowUp.dataset.control = "new:follow-up";
  newFollowUp.addEventListener("click", () => {
    window.demoVault.setCaptureContext({ sourcePath: containerPath, sourceId: meeting.id });
    const available = app.commands.executeCommandById(
      "quickadd:choice:9b3c7e15-4a62-4d18-8f70-5c2e1b9d6a04"
    );
    if (!available) {
      window.demoVault.consumeCaptureContext();
      runtime.notify("Follow-up capture is unavailable.");
    }
  });
})();
```
