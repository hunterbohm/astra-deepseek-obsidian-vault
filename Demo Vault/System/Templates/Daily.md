<%*
const meta = await tp.user.demo.periodMeta(tp);
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
# <% meta.title %>

![[System/Views/Daily Capture.md]]

## Overdue

```dataviewjs
await dv.view("System/Views/task-list", { surface: "daily", section: "overdue" });
```

## Today

```dataviewjs
await dv.view("System/Views/task-list", { surface: "daily", section: "today" });
```

## Meetings

![[System/Views/Daily Meetings.md]]

## Journal

![[System/Views/Daily Journal.md]]

## scratch

## Created Today

![[System/Views/Created Today.md]]

<%*
tR += await tp.user.demo.marker(tp, "daily");
%>
