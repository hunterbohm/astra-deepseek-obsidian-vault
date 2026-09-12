<%*
const meta = await tp.user.demo.captureMeta(tp, "contact");
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
![[System/Views/Record Dashboard.md]]

<%*
tR += await tp.user.demo.sharedTaskListBlock(tp);
%>

## Notes

<%*
tR += await tp.user.demo.marker(tp, "contact");
%>
