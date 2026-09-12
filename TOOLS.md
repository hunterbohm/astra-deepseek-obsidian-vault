# Tools and versions

## Open the vault

Obsidian desktop: https://obsidian.md/download

These versions are included with their configuration:

| Plugin | Version | Project |
|---|---|---|
| TaskNotes | 4.12.5 | https://github.com/callumalpass/tasknotes |
| QuickAdd | 2.25.0 | https://github.com/chhoumann/quickadd |
| Templater | 2.25.0 | https://github.com/SilentVoid13/Templater |
| Periodic Notes | 0.0.17 | https://github.com/liamcain/obsidian-periodic-notes |
| Dataview | 0.5.68 | https://github.com/blacksmithgu/obsidian-dataview |

Minimal theme: https://github.com/kepano/obsidian-minimal

## Repeat the build process

- T3 Code, the interface used for the Codex session: https://t3.codes
- Codex documentation: https://developers.openai.com/codex/
- Matt Pocock's skills and installation instructions: https://github.com/mattpocock/skills
- Pi coding agent: https://pi.dev
- Herdr setup: https://herdr.dev/docs/quick-start/
- Herdr skill for agents: https://herdr.dev/docs/agent-skill/
- OpenCode Go, the provider route used by the workers: https://opencode.ai/docs/go/

The build used grill-with-docs, to-spec and to-tickets. Check the current skill catalog and installation instructions in the linked repository. Prompts in this kit also describe the intended work if a skill name is unavailable in your setup.

Install the tools using their documentation, connect your own accounts, and select a currently available model. The recorded worker route was `opencode-go/deepseek-flash`, identified as DeepSeek V4.1 Flash. This repository contains no account credentials or provider configuration. Setting a model alias does not grant model access.

Before asking an agent to build your vault, verify it can launch one small Pi task in Herdr and report the actual provider/model. Keep the vault open in Obsidian while you review each section.

Optional background reference: Steph Ango's vault approach, https://stephango.com/vault . This is a separate reference, not the downloadable build.
