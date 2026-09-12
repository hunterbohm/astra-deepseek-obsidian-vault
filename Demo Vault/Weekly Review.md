---
cssclasses:
  - demo-tasks
---

# Weekly Review

![[System/Views/Weekly Review Dashboard.md]]


## Task Inbox

```dataviewjs
await dv.view("System/Views/task-list", { surface: "review", section: "task-inbox", weekStart: "2026-09-06", view: "inbox", filter: "none", sort: "default" });
```

## Note Inbox

```dataviewjs
await dv.view("System/Views/weekly-review-content", { surface: "review-content", section: "note-inbox", weekStart: "2026-09-06" });
```

