<%*
const meta = await tp.user.demo.captureMeta(tp, "client");
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
![[System/Views/Record Dashboard.md]]

<%*
tR += await tp.user.demo.marker(tp, "client");
%>
