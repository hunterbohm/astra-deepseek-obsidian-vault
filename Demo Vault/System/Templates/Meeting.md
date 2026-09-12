<%*
const meta = await tp.user.demo.captureMeta(tp, "meeting");
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
![[System/Views/Meeting Panel.md]]

## Agenda

## Notes

## Decisions

## Follow-ups

<%*
tR += await tp.user.demo.sharedTaskListBlock(tp);
%>

<%*
tR += await tp.user.demo.marker(tp, "meeting");
%>
