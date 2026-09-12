<%*
const meta = await tp.user.demo.captureMeta(tp, "project");
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
![[System/Views/Record Dashboard.md]]

<%*
tR += await tp.user.demo.sharedTaskListBlock(tp);
%>

<%*
tR += await tp.user.demo.marker(tp, "project");
%>
