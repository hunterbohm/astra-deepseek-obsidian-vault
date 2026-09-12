<%*
const meta = await tp.user.demo.captureMeta(tp, "journal");
tR += "---\n" + meta.frontmatterYaml + (meta.frontmatterYaml.endsWith("\n") ? "" : "\n") + "---\n";
%>
<%*
tR += await tp.user.demo.marker(tp, "journal");
%>
