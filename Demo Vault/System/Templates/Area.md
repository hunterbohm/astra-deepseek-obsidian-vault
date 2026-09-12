<%*
const meta = await tp.user.demo.captureMeta(tp, "area");
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
![[System/Views/Area Dashboard.md]]

<%*
tR += await tp.user.demo.marker(tp, "area");
%>
