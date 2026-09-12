<%*
const meta = await tp.user.demo.periodMeta(tp);
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
# <% meta.title %>

![[System/Views/Weekly Nav.md]]

[[Weekly Review]]

## Wins

## Lessons / adjustments

## Next week's priorities

<%*
tR += await tp.user.demo.marker(tp, "weekly");
%>
